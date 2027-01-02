import { computeReadableGraphLayout } from '../shared/mindmapLayout.js';
import { parseQuickInput } from '../shared/quickParser.js';

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);

const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

const SERVER_INFO = {
  name: 'aoi-minato',
  version: '1.0.0',
};

const SERVER_INSTRUCTIONS = [
  'Aoi Minato personal workspace (Mindmap graph, Docs, Daily Expenses).',
  'At the start of a new conversation about the user, their learning, notes, or spending, call get_workspace_overview once to load their personal "AI Context" doc and compact workspace summary.',
  'Mindmap node progress levels: 0=Chưa học, 1=Đã hiểu, 2=Làm được, 3=Đã vững.',
  'Use patch_mindmap for incremental edits instead of rewriting whole graphs.',
  'Use upload_media to save crisp SVG diagrams (preferred for algorithms/charts) or PNG/WebP illustrations and attach their returned mediaId to Mindmap nodes/questions via addNoteImages when visuals make explanations clearer.',
  'DESTRUCTIVE SAFETY RULE: Never call delete_mindmap, delete_doc, or delete_expense without FIRST explicitly asking the user for confirmation (showing the exact name/title or date+amount+note) and receiving their clear approval. Hidden/private Docs are permanently blocked from AI deletion on the server.',
].join(' ');

const CONTEXT_RESOURCE_URI = 'am://context';
const CONTEXT_DOC_TITLE = 'ai context';

const GRAPH_PALETTE_HEX = [
  '#2563eb',
  '#0f766e',
  '#7c3aed',
  '#be185d',
  '#c2410c',
  '#b45309',
  '#15803d',
  '#475569',
];

const PROGRESS_LABELS = ['Chưa học', 'Đã hiểu', 'Làm được', 'Đã vững'];

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatInlineMarkdown(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return out;
}

// Chuyển Markdown gọn (từ AI) sang HTML tương thích với trình soạn thảo DocsView
export function markdownToDocHtml(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return '<p><br></p>';
  // Nếu đã là HTML hợp lệ do người gọi tự truyền -> giữ nguyên (vẫn qua stripUnsafeHtmlServer ở sanitizeDoc)
  if (/^<(h[1-3]|p|ul|ol|blockquote|pre|div)\b/i.test(text)) {
    return text;
  }

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inUl = false;
  let inOl = false;
  let inCheck = false;
  let inCode = false;
  let codeBuf = [];

  const closeLists = () => {
    if (inUl) {
      html.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      html.push('</ol>');
      inOl = false;
    }
    if (inCheck) {
      html.push('</ul>');
      inCheck = false;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      closeLists();
      if (inCode) {
        html.push(`<pre>${escapeHtml(codeBuf.join('\n'))}</pre>`);
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    if (!trimmed) {
      closeLists();
      continue;
    }

    if (trimmed.startsWith('# ')) {
      closeLists();
      html.push(`<h1>${formatInlineMarkdown(trimmed.slice(2).trim())}</h1>`);
      continue;
    }
    if (trimmed.startsWith('## ') || trimmed.startsWith('### ')) {
      closeLists();
      const content = trimmed.replace(/^#{2,3}\s+/, '');
      html.push(`<h2>${formatInlineMarkdown(content)}</h2>`);
      continue;
    }
    if (trimmed.startsWith('> ')) {
      closeLists();
      html.push(`<blockquote>${formatInlineMarkdown(trimmed.slice(2).trim())}</blockquote>`);
      continue;
    }

    const checkMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (checkMatch) {
      if (inUl || inOl) closeLists();
      if (!inCheck) {
        html.push('<ul class="doc-checklist">');
        inCheck = true;
      }
      const checked = checkMatch[1].toLowerCase() === 'x';
      html.push(
        `<li class="doc-check-item${checked ? ' is-checked' : ''}">${formatInlineMarkdown(checkMatch[2])}</li>`,
      );
      continue;
    }

    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (inOl || inCheck) closeLists();
      if (!inUl) {
        html.push('<ul>');
        inUl = true;
      }
      html.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (inUl || inCheck) closeLists();
      if (!inOl) {
        html.push('<ol>');
        inOl = true;
      }
      html.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
      continue;
    }

    closeLists();
    html.push(`<p>${formatInlineMarkdown(trimmed)}</p>`);
  }

  if (inCode && codeBuf.length > 0) {
    html.push(`<pre>${escapeHtml(codeBuf.join('\n'))}</pre>`);
  }
  closeLists();

  return html.length > 0 ? html.join('') : '<p><br></p>';
}

// Biến cú pháp [[Tên nút]] hoặc [[Tên nút|Nhãn hiển thị]] trong HTML ghi chú Mindmap thành liên kết nhảy thẳng tới nút
function linkifyMindmapRefs(rawHtml, resolveNodeId) {
  const html = String(rawHtml || '');
  if (!html.includes('[[')) return html;
  return html.replace(/\[\[([^[\]|]+?)(?:\|([^[\]]+?))?\]\]/g, (full, rawTarget, rawAlias) => {
    const target = String(rawTarget || '').trim();
    if (!target) return full;
    const label = String(rawAlias || target).trim() || target;
    const resolvedId = typeof resolveNodeId === 'function' ? resolveNodeId(target) : '';
    const href = resolvedId
      ? `#node:${encodeURIComponent(resolvedId)}`
      : `#node-title:${encodeURIComponent(target)}`;
    return `<a href="${href}" class="mm-node-ref">${label}</a>`;
  });
}

// Chuyển HTML tài liệu sang văn bản gọn nhẹ giúp AI đọc tiết kiệm token
function htmlToReadableText(rawHtml) {
  return String(rawHtml || '')
    .replace(/<a[^>]*class="[^"]*mm-node-ref[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, '[[$1]]')
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<li[^>]*class="[^"]*is-checked[^"]*"[^>]*>([\s\S]*?)<\/li>/gi, '- [x] $1\n')
    .replace(/<li[^>]*class="[^"]*doc-check-item[^"]*"[^>]*>([\s\S]*?)<\/li>/gi, '- [ ] $1\n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, '\n> $1\n')
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, '\n```\n$1\n```\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Tính tọa độ rải vòng tròn gọn cho nút mới khi AI không truyền x, y
function pickNextNodePosition(existingNodes, indexHint = 0) {
  if (existingNodes.length === 0) return { x: 0, y: 0 };
  const idx = existingNodes.length + indexHint;
  const ring = Math.floor((idx - 1) / 6) + 1;
  const posInRing = (idx - 1) % 6;
  const angle = (posInRing / 6) * Math.PI * 2 + ring * 0.45;
  const radius = ring * 195;
  return {
    x: Math.round(Math.cos(angle) * radius),
    y: Math.round(Math.sin(angle) * radius),
  };
}

// Áp dụng cập nhật tăng dần (patch) lên 1 sơ đồ Mindmap — dùng chung cho MCP & REST PATCH /api/mindmaps/:id
export function applyMindmapPatch(currentMap, patch, sanitizeMindmap) {
  const nodesById = new Map((currentMap.nodes || []).map((n) => [n.id, { ...n }]));
  const edgesById = new Map((currentMap.edges || []).map((e) => [e.id, { ...e }]));
  const labelColorMap = new Map();

  for (const n of nodesById.values()) {
    if (n.label && n.color && !labelColorMap.has(n.label.toLowerCase())) {
      labelColorMap.set(n.label.toLowerCase(), n.color);
    }
  }

  // 1. Xóa các nút theo yêu cầu (và tự xóa cạnh liên quan)
  const deleteNodeIds = Array.isArray(patch?.deleteNodeIds)
    ? patch.deleteNodeIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  const deletedNodeSet = new Set(deleteNodeIds);
  for (const id of deletedNodeSet) {
    nodesById.delete(id);
  }
  if (deletedNodeSet.size > 0) {
    for (const [edgeId, edge] of edgesById.entries()) {
      if (deletedNodeSet.has(edge.source) || deletedNodeSet.has(edge.target)) {
        edgesById.delete(edgeId);
      }
    }
  }

  // 2. Thêm hoặc cập nhật từng trường của nút (giữ nguyên x, y, imageId, noteImages nếu không truyền)
  const upsertNodes = Array.isArray(patch?.upsertNodes) ? patch.upsertNodes : [];
  let addedCount = 0;

  for (const rawNode of upsertNodes) {
    if (!rawNode || typeof rawNode !== 'object') continue;
    const explicitId = String(rawNode.id || '').trim();
    const existing = explicitId ? nodesById.get(explicitId) : null;

    if (existing) {
      const updated = { ...existing };
      if (rawNode.title !== undefined) updated.title = String(rawNode.title);
      if (rawNode.label !== undefined) updated.label = String(rawNode.label).trim();
      if (rawNode.color !== undefined) updated.color = String(rawNode.color).trim();
      if (rawNode.progress !== undefined) updated.progress = Number(rawNode.progress);
      if (rawNode.note !== undefined) {
        const rawNoteStr = String(rawNode.note || '').trim();
        updated.note = rawNoteStr ? markdownToDocHtml(rawNoteStr) : '';
      }
      if (Number.isFinite(Number(rawNode.x))) updated.x = Number(rawNode.x);
      if (Number.isFinite(Number(rawNode.y))) updated.y = Number(rawNode.y);
      if (rawNode.pinned !== undefined) updated.pinned = Boolean(rawNode.pinned);
      if (Array.isArray(rawNode.noteImages)) {
        updated.noteImages = rawNode.noteImages;
      } else if (Array.isArray(rawNode.addNoteImages)) {
        updated.noteImages = [
          ...(Array.isArray(existing.noteImages) ? existing.noteImages : []),
          ...rawNode.addNoteImages,
        ];
      }
      nodesById.set(updated.id, updated);
    } else {
      const newId = explicitId || `node_${crypto.randomUUID().slice(0, 8)}`;
      const cleanLabel = String(rawNode.label || '').trim();
      let color = String(rawNode.color || '').trim();
      if (!/^#[0-9a-f]{6}$/i.test(color)) {
        if (cleanLabel && labelColorMap.has(cleanLabel.toLowerCase())) {
          color = labelColorMap.get(cleanLabel.toLowerCase());
        } else {
          color = GRAPH_PALETTE_HEX[nodesById.size % GRAPH_PALETTE_HEX.length];
        }
      }
      if (cleanLabel && !labelColorMap.has(cleanLabel.toLowerCase())) {
        labelColorMap.set(cleanLabel.toLowerCase(), color);
      }

      const fallbackPos = pickNextNodePosition(Array.from(nodesById.values()), addedCount);
      addedCount += 1;

      const initNoteImages = Array.isArray(rawNode.noteImages)
        ? rawNode.noteImages
        : Array.isArray(rawNode.addNoteImages)
          ? rawNode.addNoteImages
          : [];

      nodesById.set(newId, {
        id: newId,
        title: String(rawNode.title || 'Nút mới'),
        label: cleanLabel,
        color,
        progress: Number.isFinite(Number(rawNode.progress)) ? Number(rawNode.progress) : 0,
        note: String(rawNode.note || '').trim() ? markdownToDocHtml(rawNode.note) : '',
        imageId: '',
        noteImages: initNoteImages,
        x: Number.isFinite(Number(rawNode.x)) ? Number(rawNode.x) : fallbackPos.x,
        y: Number.isFinite(Number(rawNode.y)) ? Number(rawNode.y) : fallbackPos.y,
        pinned: Boolean(rawNode.pinned),
      });
    }
  }

  // Hỗ trợ tra nút theo ID hoặc theo tiêu đề (giúp AI nối cạnh mượt khi vừa tạo nút)
  const titleToNodeId = new Map();
  for (const n of nodesById.values()) {
    const key = String(n.title || '').trim().toLowerCase();
    if (key && !titleToNodeId.has(key)) titleToNodeId.set(key, n.id);
  }
  const resolveNodeId = (ref) => {
    const clean = String(ref || '').trim();
    if (!clean) return '';
    if (nodesById.has(clean)) return clean;
    return titleToNodeId.get(clean.toLowerCase()) || '';
  };

  // Chuyển toàn bộ [[Tên nút]] trong ghi chú các nút thành liên kết nhảy thẳng tới nút sau khi đã có đủ danh sách nút
  for (const [nid, node] of nodesById.entries()) {
    if (node.note && node.note.includes('[[')) {
      nodesById.set(nid, { ...node, note: linkifyMindmapRefs(node.note, resolveNodeId) });
    }
  }

  // 3. Xóa các cạnh theo ID
  const deleteEdgeIds = Array.isArray(patch?.deleteEdgeIds)
    ? patch.deleteEdgeIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  for (const id of deleteEdgeIds) {
    edgesById.delete(id);
  }

  // 4. Thêm hoặc cập nhật các cạnh quan hệ (tránh tạo trùng source + target + type)
  const upsertEdges = Array.isArray(patch?.upsertEdges) ? patch.upsertEdges : [];
  for (const rawEdge of upsertEdges) {
    if (!rawEdge || typeof rawEdge !== 'object') continue;
    const explicitId = String(rawEdge.id || '').trim();
    const existing = explicitId ? edgesById.get(explicitId) : null;

    if (existing) {
      const nextSource = rawEdge.source !== undefined ? resolveNodeId(rawEdge.source) : existing.source;
      const nextTarget = rawEdge.target !== undefined ? resolveNodeId(rawEdge.target) : existing.target;
      if (!nextSource || !nextTarget) continue;
      edgesById.set(existing.id, {
        ...existing,
        source: nextSource,
        target: nextTarget,
        type: rawEdge.type !== undefined ? String(rawEdge.type).trim() : existing.type,
        note: rawEdge.note !== undefined ? String(rawEdge.note) : existing.note || '',
      });
    } else {
      const source = resolveNodeId(rawEdge.source);
      const target = resolveNodeId(rawEdge.target);
      if (!source || !target) continue;
      const type = String(rawEdge.type || '').trim();
      const note = String(rawEdge.note || '');

      const dup = Array.from(edgesById.values()).find(
        (e) => e.source === source && e.target === target && e.type.toLowerCase() === type.toLowerCase(),
      );
      if (dup) {
        if (rawEdge.note !== undefined) {
          edgesById.set(dup.id, { ...dup, note });
        }
        continue;
      }

      const newEdgeId = explicitId || `edge_${crypto.randomUUID().slice(0, 8)}`;
      edgesById.set(newEdgeId, { id: newEdgeId, source, target, type, note });
    }
  }

  // 5. Quản lý danh sách Câu hỏi lọc/gom nút (tự xóa nodeId đã bị xóa)
  const questionsById = new Map(
    (currentMap.questions || []).map((q) => [
      q.id,
      {
        ...q,
        nodeIds: (Array.isArray(q.nodeIds) ? q.nodeIds : []).filter((nid) => nodesById.has(nid)),
      },
    ]),
  );

  const deleteQuestionIds = Array.isArray(patch?.deleteQuestionIds)
    ? patch.deleteQuestionIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  for (const qid of deleteQuestionIds) {
    questionsById.delete(qid);
  }

  const upsertQuestions = Array.isArray(patch?.upsertQuestions) ? patch.upsertQuestions : [];
  for (const rawQ of upsertQuestions) {
    if (!rawQ || typeof rawQ !== 'object') continue;
    const explicitId = String(rawQ.id || '').trim();
    const existing = explicitId ? questionsById.get(explicitId) : null;
    const resolveLinked = (rawIds) =>
      Array.from(new Set((Array.isArray(rawIds) ? rawIds : []).map(resolveNodeId).filter(Boolean)));

    if (existing) {
      const nextText =
        rawQ.text !== undefined && String(rawQ.text).trim()
          ? String(rawQ.text).trim()
          : existing.text;
      const nextNodeIds =
        rawQ.nodeIds !== undefined ? resolveLinked(rawQ.nodeIds) : existing.nodeIds;
      let nextNote = existing.note || '';
      if (rawQ.note !== undefined) {
        const rawNoteStr = String(rawQ.note || '').trim();
        nextNote = rawNoteStr
          ? linkifyMindmapRefs(markdownToDocHtml(rawNoteStr), resolveNodeId)
          : '';
      } else if (nextNote.includes('[[')) {
        nextNote = linkifyMindmapRefs(nextNote, resolveNodeId);
      }
      const nextX = rawQ.x !== undefined
        ? (rawQ.x !== null && Number.isFinite(Number(rawQ.x)) ? Number(rawQ.x) : null)
        : (existing.x ?? null);
      const nextY = rawQ.y !== undefined
        ? (rawQ.y !== null && Number.isFinite(Number(rawQ.y)) ? Number(rawQ.y) : null)
        : (existing.y ?? null);
      let nextNoteImages = Array.isArray(existing.noteImages) ? existing.noteImages : [];
      if (Array.isArray(rawQ.noteImages)) {
        nextNoteImages = rawQ.noteImages;
      } else if (Array.isArray(rawQ.addNoteImages)) {
        nextNoteImages = [...nextNoteImages, ...rawQ.addNoteImages];
      }
      questionsById.set(existing.id, {
        id: existing.id,
        text: nextText,
        nodeIds: nextNodeIds,
        note: nextNote,
        noteImages: nextNoteImages,
        x: nextX,
        y: nextY,
      });
    } else {
      const text = String(rawQ.text || '').trim();
      if (!text) continue;
      const newQId = explicitId || `q_${crypto.randomUUID().slice(0, 8)}`;
      const rawNoteStr = String(rawQ.note || '').trim();
      const initQImages = Array.isArray(rawQ.noteImages)
        ? rawQ.noteImages
        : Array.isArray(rawQ.addNoteImages)
          ? rawQ.addNoteImages
          : [];
      questionsById.set(newQId, {
        id: newQId,
        text,
        nodeIds: resolveLinked(rawQ.nodeIds),
        note: rawNoteStr
          ? linkifyMindmapRefs(markdownToDocHtml(rawNoteStr), resolveNodeId)
          : '',
        noteImages: initQImages,
        x: rawQ.x !== null && rawQ.x !== undefined && Number.isFinite(Number(rawQ.x)) ? Number(rawQ.x) : null,
        y: rawQ.y !== null && rawQ.y !== undefined && Number.isFinite(Number(rawQ.y)) ? Number(rawQ.y) : null,
      });
    }
  }

  const nextName =
    patch?.name !== undefined && String(patch.name).trim()
      ? String(patch.name).trim()
      : currentMap.name;
  const nextFolderId =
    patch?.folderId !== undefined
      ? String(patch.folderId || '').trim()
      : currentMap.folderId || '';

  return sanitizeMindmap({
    id: currentMap.id,
    name: nextName,
    folderId: nextFolderId,
    nodes: Array.from(nodesById.values()),
    edges: Array.from(edgesById.values()),
    questions: Array.from(questionsById.values()),
    createdAt: currentMap.createdAt,
    updatedAt: Date.now(),
  });
}

// Gắn cờ chuẩn MCP 2025-03-26 (annotations) để client phân biệt đọc / ghi / xóa nguy hiểm
const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};

const DESTRUCTIVE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

// Định nghĩa 15 công cụ tinh gọn phủ trọn Ngữ cảnh cá nhân, Mindmap, Tài liệu và Chi tiêu (tiết kiệm token)
const MCP_TOOLS = [
  {
    name: 'get_workspace_overview',
    description:
      'Load compact personal context in 1 call (~300-500 tokens): the user\'s "AI Context" Doc (if created), Mindmaps with 4-level progress counts, 5 recent Docs, and current month spending total. Call first in a new conversation.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_mindmaps',
    description:
      'List Mindmap subject folders and Mindmap graphs with compact stats (id, name, folder, nodeCount, edgeCount, masteredCount). Optionally filter by folder name or ID.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        folder: {
          type: 'string',
          description: 'Optional folder name or ID to filter by (use "none" for uncategorized maps)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_mindmap',
    description:
      'Get compact graph details of one Mindmap (nodes with title/label/progress/note and directed edges). Omits layout coordinates and binary image data to save tokens.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Mindmap ID from list_mindmaps' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_mindmap',
    description:
      'Create a new Neo4j-style Mindmap graph, optionally with initial nodes and directed edges. Coordinates are auto-arranged.',
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Topic/title of the mindmap' },
        folder: {
          type: 'string',
          description: 'Optional subject folder name (reuses existing folder or creates a new one)',
        },
        nodes: {
          type: 'array',
          description: 'Optional initial nodes',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Optional short ID (e.g. "n1") for referencing in edges' },
              title: { type: 'string' },
              label: { type: 'string', description: 'Category/tag label (optional)' },
              color: { type: 'string', description: 'Optional hex border color (#rrggbb)' },
              progress: {
                type: 'integer',
                minimum: 0,
                maximum: 3,
                description: '0=Chưa học, 1=Đã hiểu, 2=Làm được, 3=Đã vững',
              },
              note: { type: 'string', description: 'Study note / explanation' },
              noteImages: {
                type: 'array',
                items: { type: 'string' },
                description: 'Optional mediaIds from upload_media to attach to this node',
              },
            },
            required: ['title'],
          },
        },
        edges: {
          type: 'array',
          description: 'Optional directed relationships between nodes',
          items: {
            type: 'object',
            properties: {
              source: { type: 'string', description: 'Source node ID or exact node title' },
              target: { type: 'string', description: 'Target node ID or exact node title' },
              type: { type: 'string', description: 'Short relationship name (e.g. DÙNG, THUỘC, GỌI)' },
              note: { type: 'string', description: 'Optional explanation of why/how these nodes relate' },
            },
            required: ['source', 'target'],
          },
        },
        questions: {
          type: 'array',
          description: 'Optional study questions grouping related nodes for focused viewing',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'The question text' },
              nodeIds: {
                type: 'array',
                items: { type: 'string' },
                description: 'Node IDs or exact node titles that answer this question',
              },
              note: {
                type: 'string',
                description: 'Synthesized explanation answering this question by connecting the linked terms (Markdown supported)',
              },
              noteImages: {
                type: 'array',
                items: { type: 'string' },
                description: 'Optional mediaIds from upload_media to attach to this Question',
              },
            },
            required: ['text'],
          },
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'patch_mindmap',
    description:
      'Incrementally edit an existing Mindmap without resending untouched nodes. Use to add/edit/delete nodes, update progress (0..3), attach visual mediaIds (addNoteImages), or add/remove relationships.',
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Target Mindmap ID' },
        name: { type: 'string', description: 'Optional new name for the mindmap' },
        folder: {
          type: 'string',
          description: 'Optional subject folder name (pass "" to move out to uncategorized root)',
        },
        upsertNodes: {
          type: 'array',
          description: 'Nodes to insert (new/omitted id) or partially update (existing id)',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              label: { type: 'string' },
              color: { type: 'string' },
              progress: { type: 'integer', minimum: 0, maximum: 3 },
              note: { type: 'string' },
              noteImages: {
                type: 'array',
                items: { type: 'string' },
                description: 'Replace node image list with these mediaIds',
              },
              addNoteImages: {
                type: 'array',
                items: { type: 'string' },
                description: 'Append mediaIds from upload_media without overwriting existing user images',
              },
            },
          },
        },
        deleteNodeIds: {
          type: 'array',
          items: { type: 'string' },
        },
        upsertEdges: {
          type: 'array',
          description: 'Directed edges to insert or update',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              source: { type: 'string', description: 'Source node ID or exact title' },
              target: { type: 'string', description: 'Target node ID or exact title' },
              type: { type: 'string' },
              note: { type: 'string', description: 'Optional explanation of the relationship' },
            },
          },
        },
        deleteEdgeIds: {
          type: 'array',
          items: { type: 'string' },
        },
        upsertQuestions: {
          type: 'array',
          description: 'Study questions to add or update (each links to node IDs or exact titles)',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              text: { type: 'string' },
              nodeIds: { type: 'array', items: { type: 'string' } },
              note: {
                type: 'string',
                description: 'Synthesized explanation answering this question (Markdown supported)',
              },
              noteImages: {
                type: 'array',
                items: { type: 'string' },
                description: 'Replace Question image list with these mediaIds',
              },
              addNoteImages: {
                type: 'array',
                items: { type: 'string' },
                description: 'Append mediaIds from upload_media without overwriting existing Question images',
              },
            },
          },
        },
        deleteQuestionIds: {
          type: 'array',
          items: { type: 'string' },
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_mindmap',
    description:
      'Permanently delete a Mindmap by ID (safely cleans up only unreferenced orphan media). DESTRUCTIVE: You MUST ask the user for explicit confirmation FIRST (stating the exact Mindmap name and node count) and only call this tool AFTER the user agrees. Server enforces exact confirmName match.',
    annotations: DESTRUCTIVE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Mindmap ID from list_mindmaps' },
        confirmName: {
          type: 'string',
          description: 'Exact name of the Mindmap (required server-side safety check after user confirmation)',
        },
      },
      required: ['id', 'confirmName'],
      additionalProperties: false,
    },
  },
  {
    name: 'upload_media',
    description:
      'Upload an explanatory visual to Aoi Minato media storage and return a mediaId to attach to Mindmap nodes or Questions via addNoteImages/noteImages. Pass raw SVG markup in `svg` (preferred for technical diagrams, graphs, timelines, algorithm steps — lightweight, razor-sharp, exact Vietnamese text) OR base64 `dataBase64` + `mimeType` for PNG/WebP/JPEG illustrations (max 650 KB). Always draw an explicit light background <rect> inside SVGs.',
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        svg: {
          type: 'string',
          description: 'Clean standalone <svg viewBox="...">...</svg> markup (auto-sanitized on server, max 120 KB)',
        },
        dataBase64: {
          type: 'string',
          description: 'Base64-encoded image bytes when uploading PNG/WebP/JPEG/GIF (omit if using svg)',
        },
        mimeType: {
          type: 'string',
          enum: ['image/svg+xml', 'image/webp', 'image/png', 'image/jpeg', 'image/gif'],
          description: 'Optional when `svg` is provided (defaults to image/svg+xml); required for binary dataBase64',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_docs',
    description:
      'List Docs that the user explicitly shared with AI (aiVisible=true). Private/hidden Docs are excluded on the server.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional search keyword' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_doc',
    description:
      'Read full readable content of one AI-visible Doc by ID. Hidden/private Docs are blocked on the server.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Doc ID from list_docs' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_doc',
    description:
      'Create a new AI-visible Doc (omit id) or update/append an existing AI-visible Doc. Cannot edit hidden Docs. Accepts Markdown.',
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Existing Doc ID to update; omit to create new' },
        title: { type: 'string', description: 'Document title' },
        content: { type: 'string', description: 'Markdown or HTML body' },
        mode: {
          type: 'string',
          enum: ['replace', 'append'],
          description: 'Default "replace". Use "append" to add content to the end of an existing Doc.',
        },
      },
      required: ['content'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_doc',
    description:
      'Permanently delete an AI-visible Doc by ID. Private/hidden Docs (aiVisible=false) are strictly blocked on the server and cannot be deleted. DESTRUCTIVE: You MUST ask the user for explicit confirmation FIRST (stating the exact Doc title) and only call this tool AFTER the user agrees. Server enforces exact confirmTitle match.',
    annotations: DESTRUCTIVE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Doc ID from list_docs' },
        confirmTitle: {
          type: 'string',
          description: 'Exact title of the Doc (use "Chưa có tiêu đề" if untitled) — required server-side safety check after user confirmation',
        },
      },
      required: ['id', 'confirmTitle'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_spending_summary',
    description:
      'Get compact daily spending totals (expense-only) for a month (YYYY-MM) or date range. Defaults to current month (Vietnam UTC+7).',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'Month in YYYY-MM format (e.g. 2026-12)' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD (overrides month)' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (overrides month)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_expenses',
    description:
      'List individual expense transactions filtered by month, date range, or note keyword (default limit 30).',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', description: 'Optional YYYY-MM filter' },
        from: { type: 'string', description: 'Optional YYYY-MM-DD start date' },
        to: { type: 'string', description: 'Optional YYYY-MM-DD end date' },
        query: { type: 'string', description: 'Optional keyword in note' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'add_expense',
    description:
      'Record a new personal expense. Provide either quick Vietnamese text (e.g. "45k phở") OR explicit amount (VND integer) + note + optional date (YYYY-MM-DD).',
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Quick phrase like "45k phở" or "hôm qua 60k xăng"' },
        amount: { type: 'integer', minimum: 1, description: 'Amount in VND (e.g. 45000)' },
        note: { type: 'string', description: 'Short description' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD (defaults to today VN)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'delete_expense',
    description:
      'Permanently delete one personal expense transaction by ID (income rows cannot be deleted via MCP). DESTRUCTIVE: You MUST ask the user for explicit confirmation FIRST (stating date, amount, and note) and only call this tool AFTER the user agrees. Server enforces exact confirmAmount match.',
    annotations: DESTRUCTIVE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Expense transaction ID from list_expenses' },
        confirmAmount: {
          type: 'integer',
          minimum: 1,
          description: 'Exact amount in VND of the expense (required server-side safety check after user confirmation)',
        },
      },
      required: ['id', 'confirmAmount'],
      additionalProperties: false,
    },
  },
];

function toolResult(data, isError = false) {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: 'text', text }],
    isError,
  };
}

function formatCompactMindmap(map, folderById = null) {
  const folderName = map.folderId && folderById ? folderById.get(map.folderId)?.name || '' : '';
  return {
    id: map.id,
    name: map.name,
    ...(folderName ? { folder: folderName, folderId: map.folderId } : {}),
    updatedAt: map.updatedAt,
    nodes: (map.nodes || []).map((n) => ({
      id: n.id,
      title: n.title,
      ...(n.label ? { label: n.label } : {}),
      color: n.color,
      progress: n.progress ?? 0,
      progressLabel: PROGRESS_LABELS[n.progress ?? 0] || 'Chưa học',
      ...(n.note ? { note: htmlToReadableText(n.note) } : {}),
      ...(n.imageId ? { hasAvatar: true } : {}),
      ...(Array.isArray(n.noteImages) && n.noteImages.length > 0
        ? { noteImages: n.noteImages }
        : {}),
    })),
    edges: (map.edges || []).map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      ...(e.type ? { type: e.type } : {}),
      ...(e.note ? { note: e.note } : {}),
    })),
    ...(Array.isArray(map.questions) && map.questions.length > 0
      ? {
          questions: map.questions.map((q) => ({
            id: q.id,
            text: q.text,
            nodeIds: q.nodeIds || [],
            ...(q.note ? { note: htmlToReadableText(q.note) } : {}),
            ...(Array.isArray(q.noteImages) && q.noteImages.length > 0
              ? { noteImages: q.noteImages }
              : {}),
          })),
        }
      : {}),
  };
}

async function loadFolderMap(db) {
  const { results } = await db
    .prepare('SELECT id, name, color FROM mindmap_folders ORDER BY name COLLATE NOCASE ASC')
    .all();
  const list = results || [];
  const byId = new Map(list.map((f) => [f.id, f]));
  return { list, byId };
}

async function resolveOrCreateFolderId(db, rawFolder) {
  if (rawFolder === undefined) return undefined;
  const clean = String(rawFolder || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!clean) return '';

  const { list } = await loadFolderMap(db);
  const byIdMatch = list.find((f) => f.id === clean);
  if (byIdMatch) return byIdMatch.id;
  const byNameMatch = list.find((f) => f.name.toLowerCase() === clean.toLowerCase());
  if (byNameMatch) return byNameMatch.id;

  const now = Date.now();
  const newId = `folder_${crypto.randomUUID().slice(0, 8)}`;
  const color = GRAPH_PALETTE_HEX[list.length % GRAPH_PALETTE_HEX.length];
  await db
    .prepare(
      'INSERT INTO mindmap_folders (id, name, color, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)',
    )
    .bind(newId, clean, color, now, now)
    .run();
  return newId;
}

async function buildWorkspaceOverview(env, deps) {
  const { parseMindmapRow, getTodayVN } = deps;
  const todayVN = getTodayVN();
  const currentMonth = todayVN.slice(0, 7);
  const from = `${currentMonth}-01`;
  const to = `${currentMonth}-31`;

  const [mapsRes, foldersRes, docsRes, txRes] = await Promise.all([
    env.DB.prepare(
      'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps ORDER BY updated_at DESC',
    ).all(),
    env.DB.prepare(
      'SELECT id, name, color FROM mindmap_folders ORDER BY name COLLATE NOCASE ASC',
    ).all(),
    env.DB.prepare(
      'SELECT id, title, content, excerpt, updated_at AS updatedAt FROM documents WHERE ai_visible = 1 ORDER BY updated_at DESC',
    ).all(),
    env.DB.prepare(
      "SELECT date, amount FROM transactions WHERE type != 'income' AND date >= ?1 AND date <= ?2",
    )
      .bind(from, to)
      .all(),
  ]);

  const allDocs = docsRes.results || [];
  const contextDocRow = allDocs.find(
    (d) => String(d.title || '').trim().toLowerCase() === CONTEXT_DOC_TITLE,
  );
  const personalContext = contextDocRow
    ? {
        docId: contextDocRow.id,
        title: contextDocRow.title,
        updatedAt: contextDocRow.updatedAt,
        content: htmlToReadableText(contextDocRow.content).slice(0, 2500),
      }
    : null;

  const recentDocs = allDocs
    .filter((d) => !contextDocRow || d.id !== contextDocRow.id)
    .slice(0, 5)
    .map((d) => ({
      id: d.id,
      title: d.title || 'Chưa có tiêu đề',
      excerpt: d.excerpt || '',
      updatedAt: d.updatedAt,
    }));

  const folderList = foldersRes.results || [];
  const folderById = new Map(folderList.map((f) => [f.id, f]));
  const mapCountByFolder = new Map();

  const parsedMaps = (mapsRes.results || []).map(parseMindmapRow);
  for (const m of parsedMaps) {
    if (m.folderId && folderById.has(m.folderId)) {
      mapCountByFolder.set(m.folderId, (mapCountByFolder.get(m.folderId) || 0) + 1);
    }
  }

  const mindmapFolders = folderList.map((f) => ({
    id: f.id,
    name: f.name,
    mapCount: mapCountByFolder.get(f.id) || 0,
  }));

  const mindmaps = parsedMaps.slice(0, 15).map((m) => {
    const counts = [0, 0, 0, 0];
    for (const n of m.nodes) {
      const lv = Math.max(0, Math.min(3, Math.round(Number(n.progress) || 0)));
      counts[lv] += 1;
    }
    const folderName = m.folderId ? folderById.get(m.folderId)?.name || '' : '';
    return {
      id: m.id,
      name: m.name,
      ...(folderName ? { folder: folderName } : {}),
      nodeCount: m.nodes.length,
      edgeCount: m.edges.length,
      progress: {
        chuaHoc: counts[0],
        daHieu: counts[1],
        lamDuoc: counts[2],
        daVung: counts[3],
      },
      updatedAt: m.updatedAt,
    };
  });

  const txRows = txRes.results || [];
  let monthTotalVND = 0;
  let todayVND = 0;
  for (const r of txRows) {
    const amt = Number(r.amount) || 0;
    monthTotalVND += amt;
    if (r.date === todayVN) todayVND += amt;
  }

  return {
    todayVN,
    personalContext,
    ...(personalContext
      ? {}
      : {
          personalContextHint:
            'Chưa có trang Tài liệu tên "AI Context" được bật quyền "AI đọc được". Người dùng có thể tự tạo trang này và bật công tắc chia sẻ cho AI trong tab Tài liệu.',
        }),
    ...(mindmapFolders.length > 0 ? { mindmapFolders } : {}),
    mindmaps,
    recentDocs,
    spendingThisMonth: {
      month: currentMonth,
      todayVND,
      totalVND: monthTotalVND,
      transactionCount: txRows.length,
    },
  };
}

// Chuẩn hóa chuỗi xác nhận (không phân biệt hoa/thường và khoảng trắng thừa)
function normalizeConfirmText(value) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// Gom toàn bộ mediaId đang được tham chiếu trong 1 sơ đồ Mindmap
function collectMindmapMediaIds(map) {
  const ids = new Set();
  if (!map || typeof map !== 'object') return ids;
  for (const n of map.nodes || []) {
    if (n?.imageId) ids.add(n.imageId);
    for (const mid of n?.noteImages || []) {
      if (mid) ids.add(mid);
    }
  }
  for (const q of map.questions || []) {
    for (const mid of q?.noteImages || []) {
      if (mid) ids.add(mid);
    }
  }
  return ids;
}

// Chỉ dọn ảnh mồ côi không còn sơ đồ nào khác tham chiếu (tránh làm hỏng ảnh dùng chung sau khi gộp)
async function cleanupOrphanMindmapMedia(env, candidateIds, remainingMaps) {
  if (!candidateIds || candidateIds.size === 0) return 0;
  const stillUsed = new Set();
  for (const m of remainingMaps || []) {
    for (const id of collectMindmapMediaIds(m)) {
      stillUsed.add(id);
    }
  }
  const orphans = Array.from(candidateIds).filter((id) => !stillUsed.has(id));
  for (const mediaId of orphans) {
    if (env.MEDIA_BUCKET) {
      await env.MEDIA_BUCKET.delete(mediaId).catch(() => {});
    }
    await env.DB.prepare('DELETE FROM media_blobs WHERE id = ?1')
      .bind(mediaId)
      .run()
      .catch(() => {});
  }
  return orphans.length;
}

async function executeMcpTool(name, args, env, deps) {
  const {
    sanitizeMindmap,
    parseMindmapRow,
    sanitizeDoc,
    sanitizeTransaction,
    insertTransactions,
    getTodayVN,
    saveMediaBlob,
  } = deps;
  const input = args && typeof args === 'object' ? args : {};

  switch (name) {
    case 'get_workspace_overview': {
      const overview = await buildWorkspaceOverview(env, deps);
      return toolResult(overview);
    }

    case 'list_mindmaps': {
      const [mapsRes, folderData] = await Promise.all([
        env.DB.prepare(
          'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps ORDER BY updated_at DESC',
        ).all(),
        loadFolderMap(env.DB),
      ]);
      const folderFilter = String(input.folder || '').trim().toLowerCase();
      const allMaps = (mapsRes.results || []).map(parseMindmapRow);
      const countByFolder = new Map();
      for (const m of allMaps) {
        if (m.folderId && folderData.byId.has(m.folderId)) {
          countByFolder.set(m.folderId, (countByFolder.get(m.folderId) || 0) + 1);
        }
      }

      const filtered = allMaps.filter((m) => {
        if (!folderFilter) return true;
        const folderObj = m.folderId ? folderData.byId.get(m.folderId) : null;
        if (folderFilter === 'none') return !folderObj;
        return (
          (folderObj && folderObj.id.toLowerCase() === folderFilter) ||
          (folderObj && folderObj.name.toLowerCase().includes(folderFilter))
        );
      });

      const summary = filtered.map((m) => {
        const masteredCount = m.nodes.filter((n) => Number(n.progress) >= 3).length;
        const folderObj = m.folderId ? folderData.byId.get(m.folderId) : null;
        return {
          id: m.id,
          name: m.name,
          ...(folderObj ? { folder: folderObj.name, folderId: folderObj.id } : {}),
          nodeCount: m.nodes.length,
          edgeCount: m.edges.length,
          masteredCount,
          updatedAt: m.updatedAt,
        };
      });
      const folders = folderData.list.map((f) => ({
        id: f.id,
        name: f.name,
        mapCount: countByFolder.get(f.id) || 0,
      }));
      return toolResult({ folders, count: summary.length, mindmaps: summary });
    }

    case 'get_mindmap': {
      const id = String(input.id || '').trim();
      if (!id) return toolResult('Thiếu id sơ đồ.', true);
      const [row, folderData] = await Promise.all([
        env.DB.prepare(
          'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps WHERE id = ?1',
        )
          .bind(id)
          .first(),
        loadFolderMap(env.DB),
      ]);
      if (!row) return toolResult(`Không tìm thấy sơ đồ id="${id}".`, true);
      return toolResult(formatCompactMindmap(parseMindmapRow(row), folderData.byId));
    }

    case 'create_mindmap': {
      const mapName = String(input.name || '').trim();
      if (!mapName) return toolResult('Thiếu tên sơ đồ (name).', true);

      const resolvedFolderId =
        input.folder !== undefined ? await resolveOrCreateFolderId(env.DB, input.folder) : '';
      const now = Date.now();
      const blank = {
        id: crypto.randomUUID(),
        name: mapName,
        folderId: resolvedFolderId || '',
        nodes: [],
        edges: [],
        createdAt: now,
        updatedAt: now,
      };
      const initialNodes =
        Array.isArray(input.nodes) && input.nodes.length > 0
          ? input.nodes
          : [{ title: mapName }];
      const created = applyMindmapPatch(
        blank,
        {
          name: mapName,
          folderId: resolvedFolderId || '',
          upsertNodes: initialNodes,
          upsertEdges: Array.isArray(input.edges) ? input.edges : [],
          upsertQuestions: Array.isArray(input.questions) ? input.questions : [],
        },
        sanitizeMindmap,
      );

      // Tự xếp tọa độ phân tầng / chữ S chống cắt chéo cho sơ đồ mới tạo (trừ khi AI tự truyền x, y)
      const hasExplicitCoords = initialNodes.some(
        (n) => n && Number.isFinite(Number(n.x)) && Number.isFinite(Number(n.y)),
      );
      if (!hasExplicitCoords && created.nodes.length > 1) {
        const layoutPositions = computeReadableGraphLayout(created.nodes, created.edges);
        created.nodes = created.nodes.map((n) => {
          const pos = layoutPositions.get(n.id);
          return pos ? { ...n, x: pos.x, y: pos.y } : n;
        });
      }

      await env.DB.prepare(`
        INSERT OR REPLACE INTO mindmaps (id, name, data, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5)
      `)
        .bind(
          created.id,
          created.name,
          JSON.stringify({
            folderId: created.folderId || '',
            nodes: created.nodes,
            edges: created.edges,
            questions: created.questions || [],
          }),
          created.createdAt,
          created.updatedAt,
        )
        .run();

      const folderData = await loadFolderMap(env.DB);
      return toolResult({
        message: `Đã tạo sơ đồ "${created.name}" (${created.nodes.length} nút, ${created.edges.length} quan hệ).`,
        mindmap: formatCompactMindmap(created, folderData.byId),
      });
    }

    case 'patch_mindmap': {
      const id = String(input.id || '').trim();
      if (!id) return toolResult('Thiếu id sơ đồ cần cập nhật.', true);

      const row = await env.DB.prepare(
        'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps WHERE id = ?1',
      )
        .bind(id)
        .first();
      if (!row) return toolResult(`Không tìm thấy sơ đồ id="${id}".`, true);

      const current = parseMindmapRow(row);
      const nextFolderId =
        input.folder !== undefined
          ? await resolveOrCreateFolderId(env.DB, input.folder)
          : undefined;
      const patchPayload =
        nextFolderId !== undefined ? { ...input, folderId: nextFolderId } : input;
      const updated = applyMindmapPatch(current, patchPayload, sanitizeMindmap);
      if (!updated) return toolResult('Dữ liệu patch không hợp lệ.', true);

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

      const folderData = await loadFolderMap(env.DB);
      return toolResult({
        message: `Đã cập nhật sơ đồ "${updated.name}" (${updated.nodes.length} nút, ${updated.edges.length} quan hệ).`,
        mindmap: formatCompactMindmap(updated, folderData.byId),
      });
    }

    case 'delete_mindmap': {
      const id = String(input.id || '').trim();
      const confirmName = String(input.confirmName || '').trim();
      if (!id) return toolResult('Thiếu id sơ đồ cần xóa.', true);
      if (!confirmName) {
        return toolResult(
          'Thiếu confirmName — hãy hỏi xác nhận người dùng trước rồi truyền đúng tên sơ đồ cần xóa.',
          true,
        );
      }

      const row = await env.DB.prepare(
        'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps WHERE id = ?1',
      )
        .bind(id)
        .first();
      if (!row) return toolResult(`Không tìm thấy sơ đồ id="${id}".`, true);

      const targetMap = parseMindmapRow(row);
      if (normalizeConfirmText(confirmName) !== normalizeConfirmText(targetMap.name)) {
        return toolResult(
          `Từ chối xóa: confirmName ("${confirmName}") không khớp tên sơ đồ "${targetMap.name}". Hãy hỏi xác nhận người dùng và truyền đúng tên sơ đồ.`,
          true,
        );
      }

      const candidateMedia = collectMindmapMediaIds(targetMap);
      await env.DB.prepare('DELETE FROM mindmaps WHERE id = ?1').bind(id).run();

      let deletedOrphanMediaCount = 0;
      if (candidateMedia.size > 0) {
        const { results: remainRows } = await env.DB.prepare(
          'SELECT id, name, data, created_at AS createdAt, updated_at AS updatedAt FROM mindmaps',
        ).all();
        const remainingMaps = (remainRows || []).map(parseMindmapRow);
        deletedOrphanMediaCount = await cleanupOrphanMindmapMedia(
          env,
          candidateMedia,
          remainingMaps,
        );
      }

      return toolResult({
        message: `Đã xóa sơ đồ "${targetMap.name}" (${targetMap.nodes.length} nút).`,
        id: targetMap.id,
        name: targetMap.name,
        nodeCount: targetMap.nodes.length,
        deletedOrphanMediaCount,
      });
    }

    case 'upload_media': {
      if (typeof saveMediaBlob !== 'function') {
        return toolResult('Máy chủ chưa sẵn sàng lưu ảnh.', true);
      }
      const saved = await saveMediaBlob(env, {
        svg: typeof input.svg === 'string' ? input.svg : '',
        dataBase64: typeof input.dataBase64 === 'string' ? input.dataBase64 : '',
        mimeType: typeof input.mimeType === 'string' ? input.mimeType : '',
      });
      if (!saved.ok) {
        return toolResult(saved.error || 'Không lưu được ảnh minh họa.', true);
      }
      return toolResult({
        message: `Đã lưu ảnh minh họa (${saved.mimeType}, ${Math.round(saved.sizeBytes / 1024 * 10) / 10} KB). Dùng mediaId này trong patch_mindmap (addNoteImages).`,
        mediaId: saved.id,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
      });
    }

    case 'list_docs': {
      const limit = Math.max(1, Math.min(50, Number(input.limit) || 25));
      const q = String(input.query || '').trim().toLowerCase();
      // Chỉ trả về những trang Tài liệu mà người dùng đã chủ động bật "AI đọc được" (ai_visible = 1)
      const { results } = await env.DB.prepare(
        'SELECT id, title, excerpt, updated_at AS updatedAt FROM documents WHERE ai_visible = 1 ORDER BY updated_at DESC',
      ).all();
      const filtered = (results || [])
        .filter((d) => {
          if (!q) return true;
          return (
            String(d.title || '').toLowerCase().includes(q) ||
            String(d.excerpt || '').toLowerCase().includes(q)
          );
        })
        .slice(0, limit);
      return toolResult({ count: filtered.length, docs: filtered });
    }

    case 'get_doc': {
      const id = String(input.id || '').trim();
      if (!id) return toolResult('Thiếu id tài liệu.', true);
      const row = await env.DB.prepare(
        'SELECT id, title, content, created_at AS createdAt, updated_at AS updatedAt FROM documents WHERE id = ?1 AND ai_visible = 1',
      )
        .bind(id)
        .first();
      if (!row) {
        return toolResult(`Không tìm thấy tài liệu hoặc tài liệu đang ẩn với AI (id="${id}").`, true);
      }
      return toolResult({
        id: row.id,
        title: row.title || 'Chưa có tiêu đề',
        updatedAt: row.updatedAt,
        content: htmlToReadableText(row.content),
      });
    }

    case 'save_doc': {
      const rawContent = String(input.content || '').trim();
      if (!rawContent) return toolResult('Thiếu nội dung tài liệu (content).', true);

      const id = String(input.id || '').trim();
      const mode = input.mode === 'append' ? 'append' : 'replace';
      const incomingHtml = markdownToDocHtml(rawContent);

      let existing = null;
      if (id) {
        existing = await env.DB.prepare(
          'SELECT id, title, content, ai_visible AS aiVisible, created_at AS createdAt FROM documents WHERE id = ?1',
        )
          .bind(id)
          .first();
        if (existing && !existing.aiVisible) {
          return toolResult('Tài liệu này đang ẩn với AI nên không thể đọc hoặc chỉnh sửa.', true);
        }
      }

      const finalHtml =
        existing && mode === 'append'
          ? `${existing.content || ''}${incomingHtml}`
          : incomingHtml;

      const doc = sanitizeDoc({
        id: existing?.id || id || crypto.randomUUID(),
        title: input.title !== undefined ? input.title : existing?.title || '',
        content: finalHtml,
        aiVisible: true,
        createdAt: existing?.createdAt || Date.now(),
        updatedAt: Date.now(),
      });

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

      return toolResult({
        message: existing ? `Đã cập nhật tài liệu "${doc.title || doc.id}".` : `Đã tạo tài liệu "${doc.title || doc.id}".`,
        id: doc.id,
        title: doc.title,
        excerpt: doc.excerpt,
        updatedAt: doc.updatedAt,
      });
    }

    case 'delete_doc': {
      const id = String(input.id || '').trim();
      const confirmTitle = String(input.confirmTitle || '').trim();
      if (!id) return toolResult('Thiếu id tài liệu cần xóa.', true);
      if (!confirmTitle) {
        return toolResult(
          'Thiếu confirmTitle — hãy hỏi xác nhận người dùng trước rồi truyền đúng tiêu đề tài liệu.',
          true,
        );
      }

      const row = await env.DB.prepare(
        'SELECT id, title, ai_visible AS aiVisible FROM documents WHERE id = ?1',
      )
        .bind(id)
        .first();
      // Chặn cứng tầng server: không tiết lộ hay cho phép xóa tài liệu đang ẩn với AI
      if (!row || !row.aiVisible) {
        return toolResult(
          `Không tìm thấy tài liệu hoặc tài liệu đang ẩn với AI nên không được phép xóa (id="${id}").`,
          true,
        );
      }

      const effectiveTitle = String(row.title || '').trim() || 'Chưa có tiêu đề';
      if (normalizeConfirmText(confirmTitle) !== normalizeConfirmText(effectiveTitle)) {
        return toolResult(
          `Từ chối xóa: confirmTitle ("${confirmTitle}") không khớp tiêu đề tài liệu "${effectiveTitle}". Hãy hỏi xác nhận người dùng và truyền đúng tiêu đề.`,
          true,
        );
      }

      await env.DB.prepare('DELETE FROM documents WHERE id = ?1 AND ai_visible = 1')
        .bind(id)
        .run();

      return toolResult({
        message: `Đã xóa tài liệu "${effectiveTitle}".`,
        id: row.id,
        title: effectiveTitle,
      });
    }

    case 'get_spending_summary': {
      const todayVN = getTodayVN();
      let from = String(input.from || '').trim();
      let to = String(input.to || '').trim();
      let periodLabel = '';

      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        const month = /^\d{4}-\d{2}$/.test(String(input.month || '').trim())
          ? String(input.month).trim()
          : todayVN.slice(0, 7);
        from = `${month}-01`;
        to = `${month}-31`;
        periodLabel = month;
      } else {
        periodLabel = `${from} → ${to}`;
      }

      const { results } = await env.DB.prepare(
        "SELECT date, amount FROM transactions WHERE type != 'income' AND date >= ?1 AND date <= ?2 ORDER BY date DESC",
      )
        .bind(from, to)
        .all();

      const rows = results || [];
      let total = 0;
      const byDay = new Map();
      for (const r of rows) {
        const amt = Number(r.amount) || 0;
        total += amt;
        const cur = byDay.get(r.date) || { date: r.date, total: 0, count: 0 };
        cur.total += amt;
        cur.count += 1;
        byDay.set(r.date, cur);
      }

      const days = Array.from(byDay.values()).sort((a, b) => b.date.localeCompare(a.date));
      const highestDay = days.reduce((best, d) => (!best || d.total > best.total ? d : best), null);
      const activeDays = days.length;

      return toolResult({
        period: periodLabel,
        totalVND: total,
        transactionCount: rows.length,
        daysWithSpending: activeDays,
        avgPerActiveDayVND: activeDays > 0 ? Math.round(total / activeDays) : 0,
        highestDay,
        dailyTotals: days,
      });
    }

    case 'list_expenses': {
      const limit = Math.max(1, Math.min(100, Number(input.limit) || 30));
      const month = String(input.month || '').trim();
      let from = String(input.from || '').trim();
      let to = String(input.to || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}$/.test(month)) {
        from = `${month}-01`;
        to = `${month}-31`;
      }

      const q = String(input.query || '').trim().toLowerCase();
      const sql =
        /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)
          ? "SELECT id, amount, date, note, created_at AS createdAt FROM transactions WHERE type != 'income' AND date >= ?1 AND date <= ?2 ORDER BY date DESC, created_at DESC"
          : "SELECT id, amount, date, note, created_at AS createdAt FROM transactions WHERE type != 'income' ORDER BY date DESC, created_at DESC";

      const stmt = env.DB.prepare(sql);
      const { results } =
        /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)
          ? await stmt.bind(from, to).all()
          : await stmt.all();

      const filtered = (results || [])
        .filter((tx) => (!q ? true : String(tx.note || '').toLowerCase().includes(q)))
        .slice(0, limit);

      return toolResult({
        count: filtered.length,
        totalVND: filtered.reduce((s, tx) => s + (Number(tx.amount) || 0), 0),
        items: filtered,
      });
    }

    case 'add_expense': {
      const todayVN = getTodayVN();
      let candidate = null;

      if (typeof input.text === 'string' && input.text.trim()) {
        const parsed = parseQuickInput(input.text.trim(), todayVN);
        if (!parsed.ok) {
          return toolResult(
            'Không tách được câu nhập nhanh. Hãy truyền trực tiếp amount (số nguyên VNĐ) và note.',
            true,
          );
        }
        candidate = {
          ...parsed.item,
          ...(input.date ? { date: input.date } : {}),
        };
      } else {
        candidate = {
          type: 'expense',
          category: 'Khác',
          amount: input.amount,
          note: input.note || '',
          date: input.date || todayVN,
        };
      }

      const clean = sanitizeTransaction({ ...candidate, type: 'expense' }, todayVN);
      if (!clean) {
        return toolResult('Số tiền chi tiêu không hợp lệ (cần số nguyên dương VNĐ).', true);
      }

      await insertTransactions(env.DB, [clean]);
      return toolResult({
        message: `Đã lưu khoản chi ${clean.amount.toLocaleString('vi-VN')} ₫${clean.note ? ` · ${clean.note}` : ''} (${clean.date}).`,
        item: clean,
      });
    }

    case 'delete_expense': {
      const id = String(input.id || '').trim();
      const rawConfirm = Number(input.confirmAmount);
      if (!id) return toolResult('Thiếu id khoản chi cần xóa.', true);
      if (!Number.isFinite(rawConfirm) || rawConfirm <= 0) {
        return toolResult(
          'Thiếu confirmAmount (số tiền VNĐ dương) — hãy hỏi xác nhận người dùng trước rồi truyền đúng số tiền khoản chi.',
          true,
        );
      }

      const row = await env.DB.prepare(
        "SELECT id, amount, date, note FROM transactions WHERE id = ?1 AND type != 'income'",
      )
        .bind(id)
        .first();
      if (!row) return toolResult(`Không tìm thấy khoản chi tiêu id="${id}".`, true);

      const expectedAmount = Math.round(Number(row.amount) || 0);
      if (Math.round(rawConfirm) !== expectedAmount) {
        return toolResult(
          `Từ chối xóa: confirmAmount (${Math.round(rawConfirm).toLocaleString('vi-VN')} ₫) không khớp số tiền khoản chi (${expectedAmount.toLocaleString('vi-VN')} ₫). Hãy xác nhận lại với người dùng.`,
          true,
        );
      }

      await env.DB.prepare("DELETE FROM transactions WHERE id = ?1 AND type != 'income'")
        .bind(id)
        .run();

      return toolResult({
        message: `Đã xóa khoản chi ${expectedAmount.toLocaleString('vi-VN')} ₫${row.note ? ` · ${row.note}` : ''} (${row.date}).`,
        id: row.id,
        amount: expectedAmount,
        date: row.date,
        note: row.note || '',
      });
    }

    default:
      return toolResult(`Không tìm thấy công cụ "${name}".`, true);
  }
}

function rpcOk(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

async function handleSingleRpc(msg, env, deps) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id, -32600, 'Invalid JSON-RPC 2.0 request.');
  }

  // Notification không có id -> không trả về body JSON-RPC
  const isNotification = msg.id === undefined;
  const { id, method, params } = msg;

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion = String(params?.protocolVersion || '').trim();
    const negotiated = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
      ? requestedVersion
      : DEFAULT_PROTOCOL_VERSION;
    return rpcOk(id, {
      protocolVersion: negotiated,
      capabilities: {
        tools: {},
        resources: {},
      },
      serverInfo: SERVER_INFO,
      instructions: SERVER_INSTRUCTIONS,
    });
  }

  if (method === 'ping') {
    return rpcOk(id, {});
  }

  if (method === 'tools/list') {
    return rpcOk(id, { tools: MCP_TOOLS });
  }

  if (method === 'resources/list') {
    return rpcOk(id, {
      resources: [
        {
          uri: CONTEXT_RESOURCE_URI,
          name: 'Aoi Minato Workspace Context',
          description:
            'Compact personal context (AI Context doc + Mindmap progress + recent Docs + current month spending).',
          mimeType: 'application/json',
        },
      ],
    });
  }

  if (method === 'resources/read') {
    const uri = String(params?.uri || '').trim();
    if (uri !== CONTEXT_RESOURCE_URI) {
      return rpcError(id, -32602, `Unknown resource URI: ${uri}`);
    }
    const overview = await buildWorkspaceOverview(env, deps);
    return rpcOk(id, {
      contents: [
        {
          uri: CONTEXT_RESOURCE_URI,
          mimeType: 'application/json',
          text: JSON.stringify(overview, null, 2),
        },
      ],
    });
  }

  if (method === 'prompts/list') {
    return rpcOk(id, { prompts: [] });
  }

  if (method === 'tools/call') {
    const toolName = String(params?.name || '').trim();
    if (!toolName) {
      return rpcError(id, -32602, 'Missing tool name.');
    }
    try {
      const result = await executeMcpTool(toolName, params?.arguments, env, deps);
      return rpcOk(id, result);
    } catch (err) {
      return rpcOk(id, toolResult(`Lỗi thực thi ${toolName}: ${err.message}`, true));
    }
  }

  if (isNotification) return null;
  return rpcError(id, -32601, `Method not found: ${method}`);
}

// Endpoint Streamable HTTP chuẩn MCP (/mcp) chạy ngay trên Cloudflare Worker
export async function handleMcpRequest(request, env, deps) {
  const method = request.method.toUpperCase();

  if (method === 'DELETE') {
    return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }

  if (method !== 'POST') {
    return Response.json(
      { ok: false, error: 'MCP endpoint chỉ nhận POST JSON-RPC 2.0.' },
      { status: 405, headers: { Allow: 'POST, DELETE', 'Cache-Control': 'no-store' } },
    );
  }

  const payload = await request.json().catch(() => null);
  if (!payload) {
    return Response.json(rpcError(null, -32700, 'Parse error: invalid JSON.'), {
      status: 400,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  if (Array.isArray(payload)) {
    const replies = [];
    for (const item of payload) {
      const res = await handleSingleRpc(item, env, deps);
      if (res !== null) replies.push(res);
    }
    if (replies.length === 0) {
      return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    }
    return Response.json(replies, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }

  const reply = await handleSingleRpc(payload, env, deps);
  if (reply === null) {
    return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }

  return Response.json(reply, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
