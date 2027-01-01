import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  parseQuickInput,
} from '../shared/quickParser.js';
import { applyMindmapPatch, handleMcpRequest } from './mcp.js';

const AI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
];

const AI_TIMEOUT_MS = 15_000;
let schemaInitialized = false;

// Lấy ngày hôm nay theo múi giờ Việt Nam (UTC+7), định dạng YYYY-MM-DD
function getTodayVN() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatVNDShort(amount) {
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`;
}

// So sánh bí mật theo thời gian hằng để tránh đoán từng ký tự
function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const bufA = enc.encode(String(a));
  const bufB = enc.encode(String(b));
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i += 1) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

function extractPin(request) {
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return (request.headers.get('X-App-Pin') || '').trim();
}

function jsonResponse(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}

function quickReply(data, status, wantPlain) {
  if (!wantPlain) return jsonResponse(data, status);
  const text = data.ok ? data.message : `Lỗi: ${data.error}`;
  return new Response(text, {
    status: data.ok ? 200 : status === 401 ? 401 : 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

// Tự động khởi tạo bảng D1 ngay lần gọi đầu tiên (không cần chạy migration thủ công)
async function ensureSchema(db) {
  if (schemaInitialized) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        amount INTEGER NOT NULL CHECK (amount > 0),
        category TEXT NOT NULL,
        date TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_transactions_date
      ON transactions(date DESC, created_at DESC)
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS account_rules (
        rule_key TEXT PRIMARY KEY,
        label TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'any' CHECK (type IN ('income', 'expense', 'any')),
        updated_at INTEGER NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        UNIQUE(type, name)
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        excerpt TEXT NOT NULL DEFAULT '',
        ai_visible INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_documents_updated
      ON documents(updated_at DESC)
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS mindmaps (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `),
    db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_mindmaps_updated
      ON mindmaps(updated_at DESC)
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS mindmap_folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#2563eb',
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS media_blobs (
        id TEXT PRIMARY KEY,
        mime_type TEXT NOT NULL,
        data TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )
    `),
  ]);

  // Tự bổ sung cột ai_visible (mặc định 0 = Ẩn với AI) cho bảng documents đã tồn tại trước đó trên D1
  try {
    const info = await db.prepare('PRAGMA table_info(documents)').all();
    const cols = Array.isArray(info?.results) ? info.results : [];
    const hasAiVisible = cols.some((c) => c?.name === 'ai_visible');
    if (cols.length > 0 && !hasAiVisible) {
      await db
        .prepare('ALTER TABLE documents ADD COLUMN ai_visible INTEGER NOT NULL DEFAULT 0')
        .run();
    }
  } catch {
    // Bỏ qua nếu môi trường mock/DB không hỗ trợ PRAGMA hoặc cột đã tồn tại
  }

  schemaInitialized = true;
}

// Phòng vệ tầng server: loại bỏ thẻ script/iframe và thuộc tính sự kiện on* khỏi HTML tài liệu
function stripUnsafeHtmlServer(rawHtml) {
  return String(rawHtml || '')
    .replace(/<(script|style|iframe|object|embed)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

function sanitizeDoc(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 80) || crypto.randomUUID();
  const title = String(raw.title || '').trim().slice(0, 200);
  const content = stripUnsafeHtmlServer(raw.content).slice(0, 200_000);
  const plainFallback = content
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const excerpt = String(raw.excerpt || plainFallback)
    .trim()
    .slice(0, 180);
  const now = Date.now();
  const createdAt = Number.isFinite(Number(raw.createdAt))
    ? Math.round(Number(raw.createdAt))
    : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt))
    ? Math.round(Number(raw.updatedAt))
    : now;
  // Mặc định ẨN với AI (Default-Deny): chỉ bật khi người dùng chủ động cho phép
  const aiVisible = Boolean(raw.aiVisible ?? raw.ai_visible);

  return { id, title, content, excerpt, aiVisible, createdAt, updatedAt };
}

const ALLOWED_MEDIA_MIMES = new Set([
  'image/webp',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/svg+xml',
]);
const MAX_MEDIA_BYTES = 650_000;
const MAX_SVG_BYTES = 120_000;

function sanitizeMediaId(raw) {
  const clean = String(raw || '').trim().slice(0, 80);
  return /^[a-z0-9_-]+$/i.test(clean) ? clean : '';
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

// Lọc bỏ mọi nguy cơ XSS/XXE trong ảnh SVG minh họa trước khi lưu D1/R2
function sanitizeSvgMarkup(rawSvg) {
  let svg = String(rawSvg || '').trim();
  if (!svg) return '';
  svg = svg
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!ENTITY[\s\S]*?>/gi, '')
    .trim();

  const startIdx = svg.search(/<svg\b/i);
  const endIdx = svg.toLowerCase().lastIndexOf('</svg>');
  if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) return '';
  svg = svg.slice(startIdx, endIdx + 6);

  // Xóa thẻ có thể chạy kịch bản hoặc nhúng ngoài
  svg = svg.replace(
    /<(script|foreignObject|iframe|object|embed|audio|video|handler|meta|link)\b[^>]*>[\s\S]*?<\/\1>/gi,
    '',
  );
  svg = svg.replace(/<(script|foreignObject|iframe|object|embed|meta|link)\b[^>]*\/?>/gi, '');

  // Xóa toàn bộ thuộc tính sự kiện on* và liên kết ngoài/javascript:
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  svg = svg.replace(
    /\s+(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*')/gi,
    '',
  );
  svg = svg.replace(/javascript\s*:/gi, '');
  svg = svg.replace(/vbscript\s*:/gi, '');

  // Bắt buộc có xmlns để trình duyệt hiển thị được SVG qua <img src="blob:...">
  if (!/<svg\b[^>]*\bxmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  // Đảm bảo SVG luôn có width/height tường minh theo viewBox (tối thiểu rộng 960px để phóng to rõ nét trong Lightbox)
  const openTagMatch = svg.match(/<svg\b[^>]*>/i);
  if (openTagMatch) {
    const openTag = openTagMatch[0];
    const hasW = /\bwidth\s*=/i.test(openTag);
    const hasH = /\bheight\s*=/i.test(openTag);
    const vbMatch = openTag.match(/\bviewBox\s*=\s*["']\s*[-.\d]+[\s,]+[-.\d]+[\s,]+([.\d]+)[\s,]+([.\d]+)\s*["']/i);
    if ((!hasW || !hasH) && vbMatch) {
      const vbW = Number(vbMatch[1]);
      const vbH = Number(vbMatch[2]);
      if (vbW > 0 && vbH > 0) {
        const scale = vbW < 960 ? 960 / vbW : 1;
        const w = Math.round(vbW * scale);
        const h = Math.round(vbH * scale);
        let patchedTag = openTag;
        if (!hasW) patchedTag = patchedTag.replace(/<svg\b/i, `<svg width="${w}"`);
        if (!hasH) patchedTag = patchedTag.replace(/<svg\b/i, `<svg height="${h}"`);
        svg = patchedTag + svg.slice(openTag.length);
      }
    }
  }

  return svg.trim();
}

// Hàm lưu media dùng chung giữa REST POST /api/media và MCP upload_media
async function saveMediaBlob(env, { id = '', mimeType = '', dataBase64 = '', svg = '' } = {}) {
  let cleanMime = String(mimeType || '').toLowerCase().trim();
  if (!cleanMime && typeof svg === 'string' && svg.trim()) {
    cleanMime = 'image/svg+xml';
  }
  if (!ALLOWED_MEDIA_MIMES.has(cleanMime)) {
    return { ok: false, status: 400, error: 'Định dạng ảnh không được hỗ trợ.' };
  }

  let bytes;
  let normalizedBase64;

  if (cleanMime === 'image/svg+xml') {
    let rawSvg = String(svg || '').trim();
    if (!rawSvg && dataBase64) {
      const cleanB64 = String(dataBase64).includes(',')
        ? String(dataBase64).split(',')[1]
        : String(dataBase64);
      const norm = cleanB64.replace(/\s+/g, '');
      if (!norm || !/^[A-Za-z0-9+/=]+$/.test(norm)) {
        return { ok: false, status: 400, error: 'Dữ liệu SVG base64 không hợp lệ.' };
      }
      try {
        rawSvg = new TextDecoder().decode(base64ToBytes(norm));
      } catch {
        return { ok: false, status: 400, error: 'Không giải mã được dữ liệu SVG.' };
      }
    }
    const cleanSvg = sanitizeSvgMarkup(rawSvg);
    if (!cleanSvg) {
      return { ok: false, status: 400, error: 'Mã SVG không hợp lệ (cần thẻ gốc <svg>...</svg>).' };
    }
    bytes = new TextEncoder().encode(cleanSvg);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_SVG_BYTES) {
      return { ok: false, status: 413, error: 'Ảnh SVG quá lớn (tối đa 120 KB).' };
    }
    normalizedBase64 = bytesToBase64(bytes);
  } else {
    const rawBase64 = String(dataBase64 || '').trim();
    const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',')[1] : rawBase64;
    if (!cleanBase64 || !/^[A-Za-z0-9+/=\s]+$/.test(cleanBase64)) {
      return { ok: false, status: 400, error: 'Dữ liệu ảnh không hợp lệ.' };
    }
    normalizedBase64 = cleanBase64.replace(/\s+/g, '');
    try {
      bytes = base64ToBytes(normalizedBase64);
    } catch {
      return { ok: false, status: 400, error: 'Không giải mã được dữ liệu ảnh.' };
    }
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_MEDIA_BYTES) {
      return { ok: false, status: 413, error: 'Ảnh sau nén quá lớn (tối đa 650 KB).' };
    }
  }

  const prefix = cleanMime === 'image/svg+xml' ? 'svg' : 'img';
  const mediaId = sanitizeMediaId(id) || `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  const now = Date.now();

  if (env.MEDIA_BUCKET) {
    await env.MEDIA_BUCKET.put(mediaId, bytes, {
      httpMetadata: { contentType: cleanMime },
    });
    return { ok: true, id: mediaId, mimeType: cleanMime, sizeBytes: bytes.byteLength, storage: 'r2' };
  }

  await env.DB.prepare(`
    INSERT OR REPLACE INTO media_blobs (id, mime_type, data, size_bytes, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5)
  `)
    .bind(mediaId, cleanMime, normalizedBase64, bytes.byteLength, now)
    .run();

  return { ok: true, id: mediaId, mimeType: cleanMime, sizeBytes: bytes.byteLength, storage: 'd1' };
}

function sanitizeMindmapFolder(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 80) || crypto.randomUUID();
  const name = String(raw.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!name) return null;
  const rawColor = String(raw.color || '').trim();
  const color = /^#[0-9a-f]{6}$/i.test(rawColor) ? rawColor : '#2563eb';
  const now = Date.now();
  const createdAt = Number.isFinite(Number(raw.createdAt))
    ? Math.round(Number(raw.createdAt))
    : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt))
    ? Math.round(Number(raw.updatedAt))
    : now;
  return { id, name, color, createdAt, updatedAt };
}

function sanitizeMindmap(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 80) || crypto.randomUUID();
  const name = String(raw.name || '').trim().slice(0, 160) || 'Sơ đồ chưa đặt tên';
  const folderId = String(raw.folderId || '').trim().slice(0, 80);

  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes.slice(0, 500) : [];
  const nodeIds = new Set();
  const nodes = [];
  for (const n of rawNodes) {
    if (!n || typeof n !== 'object') continue;
    const nodeId = String(n.id || '').trim().slice(0, 80);
    if (!nodeId || nodeIds.has(nodeId)) continue;
    nodeIds.add(nodeId);

    const rawColor = String(n.color || '').trim();
    const color = /^#[0-9a-f]{6}$/i.test(rawColor) ? rawColor : '#2563eb';
    const x = Number.isFinite(Number(n.x)) ? Math.round(Number(n.x) * 10) / 10 : 0;
    const y = Number.isFinite(Number(n.y)) ? Math.round(Number(n.y) * 10) / 10 : 0;
    const imageId = sanitizeMediaId(n.imageId);
    const noteImages = Array.isArray(n.noteImages)
      ? Array.from(new Set(n.noteImages.map(sanitizeMediaId).filter(Boolean))).slice(0, 12)
      : [];
    const rawProgress = Number(n.progress);
    const progress = Number.isFinite(rawProgress)
      ? Math.max(0, Math.min(3, Math.round(rawProgress)))
      : 0;

    nodes.push({
      id: nodeId,
      title: String(n.title || '').slice(0, 160),
      label: String(n.label || '').trim().slice(0, 48),
      color,
      progress,
      note: stripUnsafeHtmlServer(n.note).slice(0, 30_000),
      imageId,
      noteImages,
      x,
      y,
      pinned: Boolean(n.pinned),
    });
  }

  const rawEdges = Array.isArray(raw.edges) ? raw.edges.slice(0, 1500) : [];
  const edgeIds = new Set();
  const edges = [];
  for (const e of rawEdges) {
    if (!e || typeof e !== 'object') continue;
    const source = String(e.source || '').trim().slice(0, 80);
    const target = String(e.target || '').trim().slice(0, 80);
    if (!source || !target || !nodeIds.has(source) || !nodeIds.has(target)) continue;
    const edgeId = String(e.id || '').trim().slice(0, 80) || crypto.randomUUID();
    if (edgeIds.has(edgeId)) continue;
    edgeIds.add(edgeId);

    edges.push({
      id: edgeId,
      source,
      target,
      type: String(e.type || '').trim().slice(0, 64),
      note: String(e.note || '').slice(0, 4000),
    });
  }

  const rawQuestions = Array.isArray(raw.questions) ? raw.questions.slice(0, 100) : [];
  const questionIds = new Set();
  const questions = [];
  for (const q of rawQuestions) {
    if (!q || typeof q !== 'object') continue;
    const text = String(q.text || '').trim().slice(0, 240);
    if (!text) continue;
    const qId = String(q.id || '').trim().slice(0, 80) || crypto.randomUUID();
    if (questionIds.has(qId)) continue;
    questionIds.add(qId);
    const linked = Array.isArray(q.nodeIds)
      ? Array.from(
          new Set(
            q.nodeIds
              .map((nid) => String(nid || '').trim().slice(0, 80))
              .filter((nid) => nid && nodeIds.has(nid)),
          ),
        )
      : [];
    const qNote = stripUnsafeHtmlServer(q.note).slice(0, 30_000);
    const qNoteImages = Array.isArray(q.noteImages)
      ? Array.from(new Set(q.noteImages.map(sanitizeMediaId).filter(Boolean))).slice(0, 12)
      : [];
    const qx = q.x !== null && q.x !== undefined && Number.isFinite(Number(q.x))
      ? Math.round(Number(q.x) * 10) / 10
      : null;
    const qy = q.y !== null && q.y !== undefined && Number.isFinite(Number(q.y))
      ? Math.round(Number(q.y) * 10) / 10
      : null;
    questions.push({
      id: qId,
      text,
      nodeIds: linked,
      note: qNote,
      noteImages: qNoteImages,
      x: qx,
      y: qy,
    });
  }

  const now = Date.now();
  const createdAt = Number.isFinite(Number(raw.createdAt))
    ? Math.round(Number(raw.createdAt))
    : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt))
    ? Math.round(Number(raw.updatedAt))
    : now;

  return { id, name, folderId, nodes, edges, questions, createdAt, updatedAt };
}

function parseMindmapRow(row) {
  let payload = { folderId: '', nodes: [], edges: [], questions: [] };
  try {
    const parsed = JSON.parse(row.data || '{}');
    if (parsed && typeof parsed === 'object') {
      payload = {
        folderId: typeof parsed.folderId === 'string' ? parsed.folderId.trim() : '',
        nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
        edges: Array.isArray(parsed.edges) ? parsed.edges : [],
        questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      };
    }
  } catch {
    // Bỏ qua JSON lỗi, trả đồ thị rỗng
  }
  return {
    id: row.id,
    name: row.name || 'Sơ đồ chưa đặt tên',
    folderId: payload.folderId,
    nodes: payload.nodes,
    edges: payload.edges,
    questions: payload.questions,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const SYSTEM_CATEGORY_NAMES = new Set(['Khác']);

function sanitizeCategoryName(raw) {
  const cleaned = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  return cleaned || 'Khác';
}

function sanitizeCategoryRow(raw) {
  const type = raw?.type === 'income' ? 'income' : raw?.type === 'expense' ? 'expense' : '';
  const name = String(raw?.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!type || !name) return null;

  const id = String(raw?.id || '').trim().slice(0, 80) || crypto.randomUUID();
  const sortOrder = Number.isFinite(Number(raw?.sortOrder ?? raw?.sort_order))
    ? Math.round(Number(raw?.sortOrder ?? raw?.sort_order))
    : 0;
  const updatedAt = Number.isFinite(Number(raw?.updatedAt ?? raw?.updated_at))
    ? Math.round(Number(raw?.updatedAt ?? raw?.updated_at))
    : Date.now();

  return { id, name, type, sortOrder, updatedAt };
}

function sanitizeRule(raw) {
  const ruleKey = String(raw?.ruleKey || raw?.rule_key || '').trim().slice(0, 120);
  if (!ruleKey) return null;

  const type = raw?.type === 'income' || raw?.type === 'expense' ? raw.type : 'any';
  const category = sanitizeCategoryName(raw?.category);
  const label = String(raw?.label || '').trim().slice(0, 120);
  const updatedAt = Number.isFinite(Number(raw?.updatedAt))
    ? Math.round(Number(raw.updatedAt))
    : Date.now();

  return { ruleKey, label, category, type, updatedAt };
}

function sanitizeTransaction(raw, fallbackDate) {
  const type = raw?.type === 'income' ? 'income' : 'expense';
  const amount = Math.round(Number(raw?.amount));
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const category = sanitizeCategoryName(raw?.category);

  const rawDate = String(raw?.date || '').trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : fallbackDate;

  const note = String(raw?.note || '').trim().slice(0, 200);
  const id = String(raw?.id || '').trim() || crypto.randomUUID();
  const createdAt = Number.isFinite(Number(raw?.createdAt))
    ? Math.round(Number(raw.createdAt))
    : Date.now();

  return { id, type, amount, category, date, note, createdAt };
}

async function insertTransactions(db, items) {
  if (!items.length) return [];
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO transactions (id, type, amount, category, date, note, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
  `);
  await db.batch(
    items.map((item) =>
      stmt.bind(
        item.id,
        item.type,
        item.amount,
        item.category,
        item.date,
        item.note,
        item.createdAt,
      ),
    ),
  );
  return items;
}

function buildQuickSummaryMessage(items) {
  if (items.length === 1) {
    const it = items[0];
    const suffix = it.note ? ` · ${it.note}` : '';
    return `Đã lưu: ${formatVNDShort(it.amount)}${suffix}`;
  }
  const total = items.reduce((sum, it) => sum + (Number(it.amount) || 0), 0);
  return `Đã lưu ${items.length} khoản (${formatVNDShort(total)})`;
}

async function callGeminiModel({ model, apiKey, parts }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  // Tắt hoặc giảm thinking xuống tối thiểu để phản hồi nhanh ~2s
  const thinkingAttempts = [{ thinkingLevel: 'minimal' }, { thinkingLevel: 'low' }, null];

  for (const thinkingConfig of thinkingAttempts) {
    const generationConfig = {
      temperature: 0.1,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json',
      ...(thinkingConfig ? { thinkingConfig } : {}),
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig,
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });

    if (res.status === 400 && thinkingConfig) {
      // Model không hỗ trợ thinkingLevel này -> thử mức tiếp theo
      continue;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 140)}`);
    }

    const data = await res.json();
    const textOut = data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('')
      .trim();

    if (!textOut) {
      throw new Error('Phản hồi AI rỗng');
    }
    return textOut;
  }

  throw new Error('Không thể gọi model AI');
}

function parseAiJsonItems(rawJsonText, fallbackDate) {
  const cleaned = rawJsonText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();

  const parsed = JSON.parse(cleaned);
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : [parsed];

  const validItems = [];
  const baseTime = Date.now();
  rawList.forEach((entry, idx) => {
    const item = sanitizeTransaction(
      { ...entry, type: 'expense', category: 'Khác', createdAt: baseTime + idx },
      fallbackDate,
    );
    if (item) validItems.push(item);
  });
  return validItems;
}

async function extractTransactionsWithAI({
  text,
  imageBase64,
  mimeType,
  todayVN,
  apiKey,
}) {
  const prompt = [
    `Hôm nay là ${todayVN} (giờ Việt Nam).`,
    'Hãy trích xuất tất cả các khoản CHI TIÊU từ nội dung (văn bản và/hoặc ảnh hóa đơn, ảnh chuyển khoản ngân hàng). Bỏ qua các khoản thu/nhận tiền.',
    'Chỉ trả về JSON hợp lệ dạng: {"items":[{"amount":number,"date":"YYYY-MM-DD","note":string}]}',
    'Quy tắc: amount là số nguyên VNĐ (> 0); nếu không rõ ngày dùng hôm nay; note ngắn gọn rõ món/nội dung; không bịa thêm khoản không có.',
    text ? `Nội dung người dùng nhập: ${text}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const parts = [{ text: prompt }];
  if (imageBase64) {
    const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
    parts.push({
      inlineData: {
        mimeType: mimeType || 'image/jpeg',
        data: cleanBase64,
      },
    });
  }

  let lastError = null;
  for (const model of AI_MODELS) {
    try {
      const rawOut = await callGeminiModel({ model, apiKey, parts });
      const items = parseAiJsonItems(rawOut, todayVN);
      if (items.length > 0) {
        return { items, model };
      }
      lastError = new Error('AI không tìm thấy giao dịch nào hợp lệ.');
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Không thể phân tích bằng AI lúc này.');
}

async function parseQuickBody(request) {
  const contentType = (request.headers.get('Content-Type') || '').toLowerCase();

  if (contentType.includes('application/json')) {
    return await request.json();
  }

  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const text = String(form.get('text') || form.get('q') || '').trim();
    const today = form.get('today') ? String(form.get('today')) : undefined;
    return { text, today };
  }

  if (contentType.includes('application/x-www-form-urlencoded')) {
    const raw = await request.text();
    const params = new URLSearchParams(raw);
    return {
      text: params.get('text') || params.get('q') || '',
      today: params.get('today') || undefined,
    };
  }

  // Hỗ trợ gửi thẳng text thuần từ Apple Shortcuts (chọn Request Body = File)
  const rawText = await request.text();
  try {
    const maybeJson = JSON.parse(rawText);
    if (maybeJson && typeof maybeJson === 'object') return maybeJson;
  } catch {
    // Không phải JSON -> coi là văn bản thuần
  }
  return { text: rawText };
}

async function handleApiRequest(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname;
  const wantPlain = path === '/api/quick' && url.searchParams.get('plain') === '1';

  // Endpoint kiểm tra cấu hình server (không trả dữ liệu riêng tư)
  if (path === '/api/health' && method === 'GET') {
    return jsonResponse({
      ok: true,
      hasDb: Boolean(env.DB),
      hasSecret: Boolean(env.APP_SECRET),
      hasAi: Boolean(env.GEMINI_API_KEY),
    });
  }

  // Kiểm tra cấu hình hạ tầng trước
  if (!env.APP_SECRET) {
    return quickReply(
      { ok: false, error: 'Chưa cài biến bí mật APP_SECRET trong Cloudflare Workers.' },
      503,
      wantPlain,
    );
  }

  if (!env.DB) {
    return quickReply(
      { ok: false, error: 'Chưa gắn Cloudflare D1 database (binding DB) vào wrangler.jsonc.' },
      503,
      wantPlain,
    );
  }

  // Xác thực Mã PIN cá nhân cho mọi route đọc/ghi dữ liệu
  const pin = extractPin(request);
  if (!pin || !timingSafeEqual(pin, env.APP_SECRET)) {
    return quickReply({ ok: false, error: 'Sai Mã PIN đồng bộ.' }, 401, wantPlain);
  }

  await ensureSchema(env.DB);
  const todayVN = getTodayVN();

  // 1. GET /api/transactions -> Lấy toàn bộ lịch sử
  if (path === '/api/transactions' && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT id, type, amount, category, date, note, created_at AS createdAt FROM transactions ORDER BY date DESC, created_at DESC',
    ).all();
    return jsonResponse({ ok: true, transactions: results || [] });
  }

  // 2. POST /api/transactions -> Thêm 1 hoặc nhiều giao dịch (dùng cả khi đẩy dữ liệu local lên Cloud)
  if (path === '/api/transactions' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const rawItems = Array.isArray(body?.items) ? body.items : body ? [body] : [];
    const baseTime = Date.now();
    const validItems = rawItems
      .map((entry, idx) => sanitizeTransaction({ ...entry, createdAt: entry?.createdAt ?? baseTime + idx }, todayVN))
      .filter(Boolean);

    if (validItems.length === 0) {
      return jsonResponse({ ok: false, error: 'Dữ liệu giao dịch không hợp lệ.' }, 400);
    }

    await insertTransactions(env.DB, validItems);
    return jsonResponse({ ok: true, items: validItems }, 201);
  }

  // 2b. POST /api/transactions/batch-update -> Cập nhật hàng loạt danh mục/ghi chú khi áp dụng quy tắc cho GD cũ
  if (path === '/api/transactions/batch-update' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const validUpdates = rawItems
      .map((entry) => {
        const id = String(entry?.id || '').trim();
        if (!id) return null;
        return {
          id,
          category: sanitizeCategoryName(entry?.category),
          note: String(entry?.note || '').trim().slice(0, 200),
        };
      })
      .filter(Boolean);

    if (validUpdates.length === 0) {
      return jsonResponse({ ok: false, error: 'Không có giao dịch hợp lệ để cập nhật.' }, 400);
    }

    const stmt = env.DB.prepare('UPDATE transactions SET category = ?1, note = ?2 WHERE id = ?3');
    await env.DB.batch(validUpdates.map((u) => stmt.bind(u.category, u.note, u.id)));
    return jsonResponse({ ok: true, count: validUpdates.length });
  }

  // 3. PUT / DELETE /api/transactions/:id
  const txIdMatch = path.match(/^\/api\/transactions\/([^/]+)$/);
  if (txIdMatch) {
    const id = decodeURIComponent(txIdMatch[1]);

    if (method === 'PUT') {
      const body = await request.json().catch(() => null);
      const updated = sanitizeTransaction({ ...body, id }, todayVN);
      if (!updated) {
        return jsonResponse({ ok: false, error: 'Dữ liệu cập nhật không hợp lệ.' }, 400);
      }

      await env.DB.prepare(
        'UPDATE transactions SET type = ?1, amount = ?2, category = ?3, date = ?4, note = ?5, created_at = ?6 WHERE id = ?7',
      )
        .bind(
          updated.type,
          updated.amount,
          updated.category,
          updated.date,
          updated.note,
          updated.createdAt,
          id,
        )
        .run();

      return jsonResponse({ ok: true, item: updated });
    }

    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM transactions WHERE id = ?1').bind(id).run();
      return jsonResponse({ ok: true, id });
    }
  }

  // 4. POST /api/quick -> Nhập nhanh từ Apple Shortcuts hoặc Web (JS thuần -> fallback Gemini AI)
  if (path === '/api/quick' && method === 'POST') {
    const body = await parseQuickBody(request);
    const text = String(body?.text || '').trim();
    const imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType = typeof body?.mimeType === 'string' ? body.mimeType : 'image/jpeg';
    const refToday =
      typeof body?.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.today)
        ? body.today
        : todayVN;

    if (!text && !imageBase64) {
      return quickReply(
        { ok: false, error: 'Chưa có nội dung hoặc ảnh để phân tích.' },
        400,
        wantPlain,
      );
    }

    // Lớp 1: Câu đơn không có ảnh -> dùng JS thuần (0ms, 0 token)
    if (!imageBase64) {
      const localResult = parseQuickInput(text, refToday);
      if (localResult.ok) {
        const savedItem = sanitizeTransaction(localResult.item, refToday);
        await insertTransactions(env.DB, [savedItem]);
        return quickReply(
          {
            ok: true,
            mode: 'js',
            items: [savedItem],
            message: buildQuickSummaryMessage([savedItem]),
          },
          201,
          wantPlain,
        );
      }
    }

    // Lớp 2: Câu dài nhiều món, chữ viết số, hoặc ảnh hóa đơn -> gọi Gemini Flash Lite
    if (!env.GEMINI_API_KEY) {
      return quickReply(
        {
          ok: false,
          error:
            'Câu này cần AI tách (nhiều món hoặc có ảnh). Hãy thêm GEMINI_API_KEY vào Secrets trên Cloudflare.',
        },
        400,
        wantPlain,
      );
    }

    try {
      const { items, model } = await extractTransactionsWithAI({
        text,
        imageBase64,
        mimeType,
        todayVN: refToday,
        apiKey: env.GEMINI_API_KEY,
      });

      await insertTransactions(env.DB, items);
      return quickReply(
        {
          ok: true,
          mode: 'ai',
          model,
          items,
          message: buildQuickSummaryMessage(items),
        },
        201,
        wantPlain,
      );
    } catch (err) {
      return quickReply(
        { ok: false, error: `AI chưa tách được giao dịch: ${err.message}` },
        422,
        wantPlain,
      );
    }
  }

  // 5. GET / POST / DELETE /api/rules -> Sổ nhớ cá nhân theo Số TK đối ứng (dạy 1 lần, nhớ mãi mãi)
  if (path === '/api/rules' && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT rule_key AS ruleKey, label, category, type, updated_at AS updatedAt FROM account_rules ORDER BY updated_at DESC',
    ).all();
    return jsonResponse({ ok: true, rules: results || [] });
  }

  if (path === '/api/rules' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const rawList = Array.isArray(body?.rules) ? body.rules : body ? [body] : [];
    const validRules = rawList.map(sanitizeRule).filter(Boolean);
    if (validRules.length === 0) {
      return jsonResponse({ ok: false, error: 'Dữ liệu quy tắc không hợp lệ.' }, 400);
    }

    const stmt = env.DB.prepare(`
      INSERT OR REPLACE INTO account_rules (rule_key, label, category, type, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5)
    `);
    await dbBatchRules(env.DB, stmt, validRules);
    return jsonResponse({ ok: true, rules: validRules }, 201);
  }

  const ruleKeyMatch = path.match(/^\/api\/rules\/(.+)$/);
  if (ruleKeyMatch && method === 'DELETE') {
    const key = decodeURIComponent(ruleKeyMatch[1]);
    await env.DB.prepare('DELETE FROM account_rules WHERE rule_key = ?1').bind(key).run();
    return jsonResponse({ ok: true, ruleKey: key });
  }

  // 5b. GET / POST /api/categories (+ /rename, /delete) -> Quản lý CRUD danh mục Thu / Chi
  if (path === '/api/categories' && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT id, name, type, sort_order AS sortOrder, updated_at AS updatedAt FROM categories ORDER BY type ASC, sort_order ASC, name ASC',
    ).all();
    return jsonResponse({ ok: true, categories: results || [] });
  }

  if (path === '/api/categories' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const rawList = Array.isArray(body?.categories) ? body.categories : body ? [body] : [];
    const validCats = rawList.map(sanitizeCategoryRow).filter(Boolean);
    if (validCats.length === 0) {
      return jsonResponse({ ok: false, error: 'Dữ liệu danh mục không hợp lệ.' }, 400);
    }

    const stmt = env.DB.prepare(`
      INSERT INTO categories (id, name, type, sort_order, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT(type, name) DO UPDATE SET
        sort_order = excluded.sort_order,
        updated_at = excluded.updated_at
    `);
    await env.DB.batch(
      validCats.map((c) => stmt.bind(c.id, c.name, c.type, c.sortOrder, c.updatedAt)),
    );
    return jsonResponse({ ok: true, categories: validCats }, 201);
  }

  if (path === '/api/categories/rename' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const type = body?.type === 'income' ? 'income' : body?.type === 'expense' ? 'expense' : '';
    const oldName = String(body?.oldName || '').trim();
    const newName = String(body?.newName || '').trim().replace(/\s+/g, ' ').slice(0, 40);

    if (!type || !oldName || !newName) {
      return jsonResponse({ ok: false, error: 'Thiếu thông tin đổi tên danh mục.' }, 400);
    }
    if (SYSTEM_CATEGORY_NAMES.has(oldName) || SYSTEM_CATEGORY_NAMES.has(newName)) {
      return jsonResponse({ ok: false, error: 'Không thể đổi tên danh mục hệ thống.' }, 400);
    }

    const existing = await env.DB.prepare(
      'SELECT id FROM categories WHERE type = ?1 AND lower(name) = lower(?2) AND name != ?3',
    )
      .bind(type, newName, oldName)
      .first();
    if (existing) {
      return jsonResponse({ ok: false, error: 'Danh mục này đã tồn tại.' }, 409);
    }

    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        'UPDATE categories SET name = ?1, updated_at = ?2 WHERE type = ?3 AND name = ?4',
      ).bind(newName, now, type, oldName),
      env.DB.prepare(
        'UPDATE transactions SET category = ?1 WHERE type = ?2 AND category = ?3',
      ).bind(newName, type, oldName),
      env.DB.prepare(
        "UPDATE account_rules SET category = ?1, updated_at = ?2 WHERE category = ?3 AND (type = ?4 OR type = 'any')",
      ).bind(newName, now, oldName, type),
    ]);
    return jsonResponse({ ok: true, type, oldName, newName });
  }

  if (path === '/api/categories/delete' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const type = body?.type === 'income' ? 'income' : body?.type === 'expense' ? 'expense' : '';
    const name = String(body?.name || '').trim();

    if (!type || !name) {
      return jsonResponse({ ok: false, error: 'Thiếu thông tin danh mục cần xóa.' }, 400);
    }
    if (SYSTEM_CATEGORY_NAMES.has(name)) {
      return jsonResponse({ ok: false, error: 'Không thể xóa danh mục hệ thống.' }, 400);
    }

    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM categories WHERE type = ?1 AND name = ?2').bind(type, name),
      env.DB.prepare(
        "UPDATE transactions SET category = 'Khác' WHERE type = ?1 AND category = ?2",
      ).bind(type, name),
      env.DB.prepare(
        "UPDATE account_rules SET category = 'Khác', updated_at = ?1 WHERE category = ?2 AND (type = ?3 OR type = 'any')",
      ).bind(now, name, type),
    ]);
    return jsonResponse({ ok: true, type, name });
  }

  // 6. GET / POST / PUT / DELETE /api/docs -> Tài liệu cá nhân (WYSIWYG) đồng bộ Cloudflare D1
  if (path === '/api/docs' && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT id, title, content, excerpt, ai_visible AS aiVisible, created_at AS createdAt, updated_at AS updatedAt FROM documents ORDER BY updated_at DESC',
    ).all();
    const docs = (results || []).map((row) => ({
      ...row,
      aiVisible: Boolean(row.aiVisible),
    }));
    return jsonResponse({ ok: true, docs });
  }

  if (path === '/api/docs' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const rawList = Array.isArray(body?.docs) ? body.docs : body ? [body] : [];
    const validDocs = rawList.map(sanitizeDoc).filter(Boolean);
    if (validDocs.length === 0) {
      return jsonResponse({ ok: false, error: 'Dữ liệu tài liệu không hợp lệ.' }, 400);
    }

    const stmt = env.DB.prepare(`
      INSERT OR REPLACE INTO documents (id, title, content, excerpt, ai_visible, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
    `);
    await env.DB.batch(
      validDocs.map((d) =>
        stmt.bind(
          d.id,
          d.title,
          d.content,
          d.excerpt,
          d.aiVisible ? 1 : 0,
          d.createdAt,
          d.updatedAt,
        ),
      ),
    );
    return jsonResponse({ ok: true, docs: validDocs }, 201);
  }

  const docIdMatch = path.match(/^\/api\/docs\/([^/]+)$/);
  if (docIdMatch) {
    const id = decodeURIComponent(docIdMatch[1]);

    if (method === 'PUT') {
      const body = await request.json().catch(() => null);
      const doc = sanitizeDoc({ ...body, id });
      if (!doc) {
        return jsonResponse({ ok: false, error: 'Dữ liệu tài liệu không hợp lệ.' }, 400);
      }
      await env.DB.prepare(`
        INSERT OR REPLACE INTO documents (id, title, content, excerpt, ai_visible, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
      `)
        .bind(
          doc.id,
          doc.title,
          doc.content,
          doc.excerpt,
          doc.aiVisible ? 1 : 0,
          doc.createdAt,
          doc.updatedAt,
        )
        .run();
      return jsonResponse({ ok: true, doc });
    }

    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM documents WHERE id = ?1').bind(id).run();
      return jsonResponse({ ok: true, id });
    }
  }

  // 7. GET / POST / PUT / DELETE /api/mindmaps & /api/mindmap-folders -> Mindmap + Thư mục môn học đồng bộ D1
  if (path === '/api/mindmaps' && method === 'GET') {
    const [mapsRes, foldersRes] = await Promise.all([
      env.DB.prepare(
        'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps ORDER BY updated_at DESC',
      ).all(),
      env.DB.prepare(
        'SELECT id, name, color, created_at AS createdAt, updated_at AS updatedAt FROM mindmap_folders ORDER BY name COLLATE NOCASE ASC',
      ).all(),
    ]);
    return jsonResponse({
      ok: true,
      mindmaps: (mapsRes.results || []).map(parseMindmapRow),
      folders: foldersRes.results || [],
    });
  }

  if (path === '/api/mindmaps' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const rawList = Array.isArray(body?.mindmaps) ? body.mindmaps : body ? [body] : [];
    const validMaps = rawList.map(sanitizeMindmap).filter(Boolean);
    if (validMaps.length === 0) {
      return jsonResponse({ ok: false, error: 'Dữ liệu sơ đồ không hợp lệ.' }, 400);
    }

    const stmt = env.DB.prepare(`
      INSERT OR REPLACE INTO mindmaps (id, name, data, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5)
    `);
    await env.DB.batch(
      validMaps.map((m) =>
        stmt.bind(
          m.id,
          m.name,
          JSON.stringify({
            folderId: m.folderId || '',
            nodes: m.nodes,
            edges: m.edges,
            questions: m.questions || [],
          }),
          m.createdAt,
          m.updatedAt,
        ),
      ),
    );
    return jsonResponse({ ok: true, mindmaps: validMaps }, 201);
  }

  const mapIdMatch = path.match(/^\/api\/mindmaps\/([^/]+)$/);
  if (mapIdMatch) {
    const id = decodeURIComponent(mapIdMatch[1]);

    if (method === 'PUT') {
      const body = await request.json().catch(() => null);
      const map = sanitizeMindmap({ ...body, id });
      if (!map) {
        return jsonResponse({ ok: false, error: 'Dữ liệu sơ đồ không hợp lệ.' }, 400);
      }
      await env.DB.prepare(`
        INSERT OR REPLACE INTO mindmaps (id, name, data, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5)
      `)
        .bind(
          map.id,
          map.name,
          JSON.stringify({
            folderId: map.folderId || '',
            nodes: map.nodes,
            edges: map.edges,
            questions: map.questions || [],
          }),
          map.createdAt,
          map.updatedAt,
        )
        .run();
      return jsonResponse({ ok: true, mindmap: map });
    }

    if (method === 'PATCH') {
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== 'object') {
        return jsonResponse({ ok: false, error: 'Dữ liệu patch không hợp lệ.' }, 400);
      }
      const row = await env.DB.prepare(
        'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps WHERE id = ?1',
      )
        .bind(id)
        .first();
      if (!row) {
        return jsonResponse({ ok: false, error: 'Không tìm thấy sơ đồ.' }, 404);
      }
      const updated = applyMindmapPatch(parseMindmapRow(row), body, sanitizeMindmap);
      if (!updated) {
        return jsonResponse({ ok: false, error: 'Không thể áp dụng patch.' }, 400);
      }
      await env.DB.prepare(`
        INSERT OR REPLACE INTO mindmaps (id, name, data, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5)
      `)
        .bind(
          updated.id,
          updated.name,
          JSON.stringify({
            folderId: updated.folderId || '',
            nodes: updated.nodes,
            edges: updated.edges,
            questions: updated.questions || [],
          }),
          updated.createdAt,
          updated.updatedAt,
        )
        .run();
      return jsonResponse({ ok: true, mindmap: updated });
    }

    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM mindmaps WHERE id = ?1').bind(id).run();
      return jsonResponse({ ok: true, id });
    }
  }

  // 7b. Thư mục Mindmap (/api/mindmap-folders)
  if (path === '/api/mindmap-folders' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const rawList = Array.isArray(body?.folders) ? body.folders : body ? [body] : [];
    const validFolders = rawList.map(sanitizeMindmapFolder).filter(Boolean);
    if (validFolders.length === 0) {
      return jsonResponse({ ok: false, error: 'Dữ liệu thư mục không hợp lệ.' }, 400);
    }

    const stmt = env.DB.prepare(`
      INSERT OR REPLACE INTO mindmap_folders (id, name, color, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5)
    `);
    await env.DB.batch(
      validFolders.map((f) => stmt.bind(f.id, f.name, f.color, f.createdAt, f.updatedAt)),
    );
    return jsonResponse({ ok: true, folders: validFolders }, 201);
  }

  const folderIdMatch = path.match(/^\/api\/mindmap-folders\/([^/]+)$/);
  if (folderIdMatch) {
    const id = decodeURIComponent(folderIdMatch[1]);

    if (method === 'PUT') {
      const body = await request.json().catch(() => null);
      const folder = sanitizeMindmapFolder({ ...body, id });
      if (!folder) {
        return jsonResponse({ ok: false, error: 'Tên thư mục không hợp lệ.' }, 400);
      }
      await env.DB.prepare(`
        INSERT OR REPLACE INTO mindmap_folders (id, name, color, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5)
      `)
        .bind(folder.id, folder.name, folder.color, folder.createdAt, folder.updatedAt)
        .run();
      return jsonResponse({ ok: true, folder });
    }

    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM mindmap_folders WHERE id = ?1').bind(id).run();
      // Đưa các sơ đồ từng thuộc thư mục này về gốc (không xóa sơ đồ)
      const { results } = await env.DB.prepare(
        'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps',
      ).all();
      const affected = (results || [])
        .map(parseMindmapRow)
        .filter((m) => m.folderId === id);
      if (affected.length > 0) {
        const now = Date.now();
        const updStmt = env.DB.prepare(
          'UPDATE mindmaps SET data = ?1, updated_at = ?2 WHERE id = ?3',
        );
        await env.DB.batch(
          affected.map((m) =>
            updStmt.bind(
              JSON.stringify({
                folderId: '',
                nodes: m.nodes,
                edges: m.edges,
                questions: m.questions || [],
              }),
              now,
              m.id,
            ),
          ),
        );
      }
      return jsonResponse({ ok: true, id });
    }
  }

  // 8. POST / GET / DELETE /api/media -> Kho ảnh riêng cho Mindmap (tự dùng R2 nếu gắn MEDIA_BUCKET, mặc định D1)
  if (path === '/api/media' && method === 'POST') {
    const body = await request.json().catch(() => null);
    const saved = await saveMediaBlob(env, {
      id: body?.id,
      mimeType: body?.mimeType,
      dataBase64: body?.dataBase64,
      svg: body?.svg,
    });
    if (!saved.ok) {
      return jsonResponse({ ok: false, error: saved.error }, saved.status || 400);
    }
    return jsonResponse(saved, 201);
  }

  const mediaIdMatch = path.match(/^\/api\/media\/([^/]+)$/);
  if (mediaIdMatch) {
    const mediaId = sanitizeMediaId(decodeURIComponent(mediaIdMatch[1]));
    if (!mediaId) {
      return jsonResponse({ ok: false, error: 'Mã ảnh không hợp lệ.' }, 400);
    }

    if (method === 'GET') {
      const buildMediaHeaders = (ct) => ({
        'Content-Type': ct || 'image/webp',
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        ...(ct === 'image/svg+xml'
          ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }
          : {}),
      });

      // Nếu có R2 -> tìm ở R2 trước, sau đó mới fallback sang D1 để không mất ảnh cũ khi nâng cấp
      if (env.MEDIA_BUCKET) {
        const obj = await env.MEDIA_BUCKET.get(mediaId);
        if (obj) {
          return new Response(obj.body, {
            status: 200,
            headers: buildMediaHeaders(obj.httpMetadata?.contentType || 'image/webp'),
          });
        }
      }

      const row = await env.DB.prepare(
        'SELECT mime_type AS mimeType, data FROM media_blobs WHERE id = ?1',
      )
        .bind(mediaId)
        .first();
      if (!row) {
        return jsonResponse({ ok: false, error: 'Không tìm thấy ảnh.' }, 404);
      }

      const bytes = base64ToBytes(row.data);
      return new Response(bytes, {
        status: 200,
        headers: buildMediaHeaders(row.mimeType || 'image/webp'),
      });
    }

    if (method === 'DELETE') {
      if (env.MEDIA_BUCKET) {
        await env.MEDIA_BUCKET.delete(mediaId).catch(() => {});
      }
      await env.DB.prepare('DELETE FROM media_blobs WHERE id = ?1').bind(mediaId).run();
      return jsonResponse({ ok: true, id: mediaId });
    }
  }

  return jsonResponse({ ok: false, error: 'Không tìm thấy API.' }, 404);
}

async function dbBatchRules(db, stmt, rules) {
  await db.batch(
    rules.map((r) => stmt.bind(r.ruleKey, r.label, r.category, r.type, r.updatedAt)),
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Cổng MCP (Model Context Protocol - Streamable HTTP) cho AI kết nối trực tiếp
    if (url.pathname === '/mcp') {
      try {
        if (!env.APP_SECRET || !env.DB) {
          return jsonResponse(
            { ok: false, error: 'Chưa cấu hình APP_SECRET hoặc Cloudflare D1.' },
            503,
          );
        }
        const pin = extractPin(request);
        if (!pin || !timingSafeEqual(pin, env.APP_SECRET)) {
          return jsonResponse({ ok: false, error: 'Sai Mã PIN đồng bộ.' }, 401);
        }
        await ensureSchema(env.DB);
        return await handleMcpRequest(request, env, {
          sanitizeMindmap,
          parseMindmapRow,
          sanitizeDoc,
          sanitizeTransaction,
          insertTransactions,
          getTodayVN,
          saveMediaBlob,
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: `Lỗi MCP server: ${err.message}` }, 500);
      }
    }

    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApiRequest(request, env, url);
      } catch (err) {
        return jsonResponse({ ok: false, error: `Lỗi server: ${err.message}` }, 500);
      }
    }

    // Mọi đường dẫn không phải /api/ và /mcp -> phục vụ web tĩnh (React PWA)
    return env.ASSETS.fetch(request);
  },
};
