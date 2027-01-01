import { MINDMAP_FOLDERS_STORAGE_KEY, MINDMAP_STORAGE_KEY } from './constants.js';

export const NODE_RADIUS = 32;

// Bảng màu lấy cảm hứng từ Neo4j Browser (tất cả đều đạt tương phản chữ trắng > 5:1 theo WCAG AA)
export const GRAPH_PALETTE = [
  { hex: '#2563eb', name: 'Xanh dương' },
  { hex: '#0f766e', name: 'Xanh ngọc' },
  { hex: '#7c3aed', name: 'Tím' },
  { hex: '#be185d', name: 'Hồng' },
  { hex: '#c2410c', name: 'Cam' },
  { hex: '#b45309', name: 'Vàng hổ phách' },
  { hex: '#15803d', name: 'Xanh lá' },
  { hex: '#475569', name: 'Xám đá' },
];

export const DEFAULT_NODE_COLOR = GRAPH_PALETTE[0].hex;

// 4 mức tiến độ dựa trên bằng chứng hành động (tất cả đạt tương phản WCAG AA > 5:1)
export const PROGRESS_LEVELS = [
  { level: 0, label: 'Chưa học', fill: '#ffffff', dot: '#cbd5e1', hint: 'Mới ghi tên, chưa tìm hiểu' },
  { level: 1, label: 'Đã hiểu', fill: '#fde047', dot: '#eab308', hint: 'Gấp tài liệu vẫn giải thích được bằng lời mình' },
  { level: 2, label: 'Làm được', fill: '#7dd3fc', dot: '#0284c7', hint: 'Tự áp dụng được vào việc thật không cần chép mẫu' },
  { level: 3, label: 'Đã vững', fill: '#15803d', dot: '#15803d', hint: 'Biết giới hạn/nhược điểm và tự xử lý được lỗi lạ' },
];

export const MAX_PROGRESS_LEVEL = PROGRESS_LEVELS.length - 1;

export function normalizeProgress(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(MAX_PROGRESS_LEVEL, Math.round(num)));
}

export function getProgressMeta(level) {
  return PROGRESS_LEVELS[normalizeProgress(level)] || PROGRESS_LEVELS[0];
}

export function createGraphId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

export function isValidHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim());
}

// Tính màu chữ đen/trắng có độ tương phản WCAG cao nhất (dùng làm fallback bên cạnh CSS contrast-color)
export function getContrastTextHex(hex) {
  if (!isValidHexColor(hex)) return '#ffffff';
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const toLinear = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.17913 ? '#0f172a' : '#ffffff';
}

// Tạo sơ đồ mới ở dạng đồ thị (nodes + edges)
export function createGraphMap(name, { withInitialNode = true, folderId = '' } = {}) {
  const now = Date.now();
  const cleanName = String(name || '').trim() || 'Sơ đồ mới';
  const nodes = withInitialNode
    ? [
        {
          id: createGraphId('node'),
          title: cleanName,
          label: '',
          color: DEFAULT_NODE_COLOR,
          progress: 0,
          note: '',
          imageId: '',
          noteImages: [],
          x: 0,
          y: 0,
          pinned: false,
        },
      ]
    : [];

  return {
    id: createGraphId('map'),
    name: cleanName,
    folderId: String(folderId || '').trim(),
    nodes,
    edges: [],
    questions: [],
    createdAt: now,
    updatedAt: now,
  };
}

// Chuyển đổi sơ đồ cây cũ ({ id, name, root }) sang dạng đồ thị ({ id, name, nodes, edges })
function migrateTreeToGraph(rawMap) {
  const nodes = [];
  const edges = [];
  const now = Date.now();

  function visit(treeNode, depth, angleStart, angleSpan, parentId) {
    if (!treeNode || typeof treeNode !== 'object') return;
    const nodeId = String(treeNode.id || createGraphId('node'));
    const midAngle = angleStart + angleSpan / 2;
    const radius = depth === 0 ? 0 : depth * 170;

    nodes.push({
      id: nodeId,
      title: String(treeNode.title || 'Chưa đặt tên'),
      label: '',
      color: GRAPH_PALETTE[depth % GRAPH_PALETTE.length].hex,
      progress: 0,
      note: String(treeNode.note || ''),
      imageId: '',
      noteImages: [],
      x: Math.round(Math.cos(midAngle) * radius),
      y: Math.round(Math.sin(midAngle) * radius),
      pinned: false,
    });

    if (parentId) {
      edges.push({
        id: createGraphId('edge'),
        source: parentId,
        target: nodeId,
        type: '',
        note: '',
      });
    }

    const children = Array.isArray(treeNode.children) ? treeNode.children : [];
    if (children.length > 0) {
      const slice = angleSpan / children.length;
      children.forEach((child, idx) => {
        visit(child, depth + 1, angleStart + idx * slice, slice, nodeId);
      });
    }
  }

  visit(rawMap.root, 0, -Math.PI, Math.PI * 2, null);

  return {
    id: String(rawMap.id || createGraphId('map')),
    name: String(rawMap.name || rawMap.root?.title || 'Sơ đồ').trim(),
    folderId: typeof rawMap.folderId === 'string' ? rawMap.folderId.trim() : '',
    nodes,
    edges,
    questions: [],
    createdAt: Number(rawMap.createdAt) || now,
    updatedAt: Number(rawMap.updatedAt) || now,
  };
}

// Chuẩn hóa mọi bản ghi sơ đồ (cả dạng cây cũ lẫn đồ thị mới) về 1 cấu trúc thống nhất
export function normalizeMindmap(raw) {
  if (!raw || typeof raw !== 'object') return null;

  if (!Array.isArray(raw.nodes) && raw.root && typeof raw.root === 'object') {
    return migrateTreeToGraph(raw);
  }

  const now = Date.now();
  const nodeIds = new Set();
  const nodes = [];
  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];

  rawNodes.forEach((n, idx) => {
    if (!n || typeof n !== 'object') return;
    const id = String(n.id || createGraphId('node')).trim();
    if (!id || nodeIds.has(id)) return;
    nodeIds.add(id);

    // Nếu thiếu tọa độ -> rải nhẹ quanh vòng tròn để không chồng khít nhau
    const angle = (idx / Math.max(1, rawNodes.length)) * Math.PI * 2;
    const fallbackDist = idx === 0 ? 0 : 140;

    nodes.push({
      id,
      title: String(n.title ?? ''),
      label: String(n.label ?? '').trim(),
      color: isValidHexColor(n.color) ? n.color : DEFAULT_NODE_COLOR,
      progress: normalizeProgress(n.progress),
      note: String(n.note ?? ''),
      imageId: typeof n.imageId === 'string' ? n.imageId.trim() : '',
      noteImages: Array.isArray(n.noteImages)
        ? Array.from(new Set(n.noteImages.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim()))).slice(0, 12)
        : [],
      x: Number.isFinite(Number(n.x)) ? Number(n.x) : Math.round(Math.cos(angle) * fallbackDist),
      y: Number.isFinite(Number(n.y)) ? Number(n.y) : Math.round(Math.sin(angle) * fallbackDist),
      pinned: Boolean(n.pinned),
    });
  });

  const edgeIds = new Set();
  const edges = [];
  const rawEdges = Array.isArray(raw.edges) ? raw.edges : [];

  rawEdges.forEach((e) => {
    if (!e || typeof e !== 'object') return;
    const source = String(e.source || '').trim();
    const target = String(e.target || '').trim();
    if (!source || !target || !nodeIds.has(source) || !nodeIds.has(target)) return;
    const id = String(e.id || createGraphId('edge')).trim();
    if (!id || edgeIds.has(id)) return;
    edgeIds.add(id);

    edges.push({
      id,
      source,
      target,
      type: String(e.type ?? '').trim(),
      note: String(e.note ?? ''),
    });
  });

  const questionIds = new Set();
  const questions = [];
  const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
  rawQuestions.forEach((q) => {
    if (!q || typeof q !== 'object') return;
    const text = String(q.text ?? '').trim().slice(0, 240);
    if (!text) return;
    const id = String(q.id || createGraphId('q')).trim();
    if (!id || questionIds.has(id)) return;
    questionIds.add(id);
    const linked = Array.isArray(q.nodeIds)
      ? Array.from(
          new Set(
            q.nodeIds
              .map((nid) => String(nid || '').trim())
              .filter((nid) => nid && nodeIds.has(nid)),
          ),
        )
      : [];
    const qx = q.x !== null && q.x !== undefined && Number.isFinite(Number(q.x)) ? Number(q.x) : null;
    const qy = q.y !== null && q.y !== undefined && Number.isFinite(Number(q.y)) ? Number(q.y) : null;
    questions.push({
      id,
      text,
      nodeIds: linked,
      note: String(q.note ?? ''),
      x: qx,
      y: qy,
    });
  });

  return {
    id: String(raw.id || createGraphId('map')).trim(),
    name: String(raw.name || 'Sơ đồ chưa đặt tên').trim(),
    folderId: typeof raw.folderId === 'string' ? raw.folderId.trim() : '',
    nodes,
    edges,
    questions,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : now,
  };
}

export function summarizeMapProgress(map) {
  const counts = PROGRESS_LEVELS.map(() => 0);
  const nodes = Array.isArray(map?.nodes) ? map.nodes : [];
  for (const n of nodes) {
    counts[normalizeProgress(n.progress)] += 1;
  }
  return {
    total: nodes.length,
    counts,
    mastered: counts[MAX_PROGRESS_LEVEL] || 0,
  };
}

export function createMindmapFolder(name, color = DEFAULT_NODE_COLOR) {
  const now = Date.now();
  return {
    id: createGraphId('folder'),
    name: String(name || '').trim().slice(0, 80) || 'Thư mục mới',
    color: isValidHexColor(color) ? color : DEFAULT_NODE_COLOR,
    createdAt: now,
    updatedAt: now,
  };
}

export function normalizeMindmapFolder(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  const name = String(raw.name || '').trim().slice(0, 80);
  if (!id || !name) return null;
  const now = Date.now();
  return {
    id,
    name,
    color: isValidHexColor(raw.color) ? raw.color : DEFAULT_NODE_COLOR,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : now,
  };
}

export function loadStoredMindmapFolders() {
  try {
    const raw = localStorage.getItem(MINDMAP_FOLDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeMindmapFolder)
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  } catch {
    return [];
  }
}

export function saveStoredMindmapFolders(folders) {
  try {
    localStorage.setItem(MINDMAP_FOLDERS_STORAGE_KEY, JSON.stringify(folders));
  } catch {
    // Bỏ qua nếu trình duyệt chặn lưu trữ
  }
}

export function mergeMindmapFoldersByTimestamp(localFolders, cloudFolders) {
  const byId = new Map();
  for (const f of localFolders) {
    const norm = normalizeMindmapFolder(f);
    if (norm?.id) byId.set(norm.id, norm);
  }
  for (const f of cloudFolders) {
    const norm = normalizeMindmapFolder(f);
    if (!norm?.id) continue;
    const prev = byId.get(norm.id);
    if (!prev || (norm.updatedAt || 0) >= (prev.updatedAt || 0)) {
      byId.set(norm.id, norm);
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

export function countMindmapNodes(map) {
  if (!map || typeof map !== 'object') return 0;
  if (Array.isArray(map.nodes)) return map.nodes.length;
  // Tương thích tạm thời với sơ đồ cây cũ chưa kịp chuẩn hóa
  function countTree(node) {
    if (!node) return 0;
    let total = 1;
    if (Array.isArray(node.children)) {
      for (const child of node.children) total += countTree(child);
    }
    return total;
  }
  return countTree(map.root);
}

export function loadStoredMindmaps() {
  try {
    const raw = localStorage.getItem(MINDMAP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeMindmap)
      .filter(Boolean)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

export function saveStoredMindmaps(maps) {
  try {
    localStorage.setItem(MINDMAP_STORAGE_KEY, JSON.stringify(maps));
  } catch {
    // Bỏ qua nếu trình duyệt chặn lưu trữ
  }
}

export function mergeMindmapsByTimestamp(localMaps, cloudMaps) {
  const byId = new Map();
  for (const m of localMaps) {
    const norm = normalizeMindmap(m);
    if (norm?.id) byId.set(norm.id, norm);
  }
  for (const m of cloudMaps) {
    const norm = normalizeMindmap(m);
    if (!norm?.id) continue;
    const prev = byId.get(norm.id);
    if (!prev || (norm.updatedAt || 0) >= (prev.updatedAt || 0)) {
      byId.set(norm.id, norm);
    }
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// Chạy 1 bước lực vật lý kiểu Neo4j (đẩy giữa mọi nút + lò xo theo cạnh + kéo nhẹ về tâm)
// Nhận mảng simNodes mutable [{ id, x, y, vx, vy, pinned }] để chạy mượt 60fps không tạo rác bộ nhớ
export function stepForceSimulation(simNodes, edges, { alpha = 0.5, draggingId = '' } = {}) {
  const n = simNodes.length;
  if (n <= 1) return;

  const REPULSION = 15500;
  const MIN_SEPARATION = NODE_RADIUS * 2 + 44;
  const REST_LENGTH = 195;
  const SPRING_K = 0.042;
  const GRAVITY = 0.012;
  const DAMPING = 0.8;
  const MAX_SPEED = 24;

  const byId = new Map();
  for (let i = 0; i < n; i += 1) {
    byId.set(simNodes[i].id, simNodes[i]);
  }

  // 1. Lực đẩy Coulomb giữa từng cặp nút để mạng thoáng và không chồng lên nhau
  for (let i = 0; i < n; i += 1) {
    const a = simNodes[i];
    for (let j = i + 1; j < n; j += 1) {
      const b = simNodes[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let distSq = dx * dx + dy * dy;

      if (distSq < 1) {
        // Hai nút trùng tọa độ -> tách nhẹ theo hướng ngẫu nhiên ổn định
        const angle = ((i * 7 + j * 13) % 360) * (Math.PI / 180);
        dx = Math.cos(angle);
        dy = Math.sin(angle);
        distSq = 1;
      }

      const dist = Math.sqrt(distSq);
      let force = (REPULSION / Math.max(distSq, 900)) * alpha;

      // Đẩy phụ mạnh hơn nếu 2 vòng tròn sắp chạm nhau
      if (dist < MIN_SEPARATION) {
        force += ((MIN_SEPARATION - dist) * 0.35) * alpha;
      }

      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      if (!a.pinned && a.id !== draggingId) {
        a.vx -= fx;
        a.vy -= fy;
      }
      if (!b.pinned && b.id !== draggingId) {
        b.vx += fx;
        b.vy += fy;
      }
    }
  }

  // 2. Lực lò xo dọc theo mỗi cạnh kéo các nút liên kết lại gần khoảng cách lý tưởng
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i];
    if (e.source === e.target) continue;
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s || !t) continue;

    const dx = t.x - s.x;
    const dy = t.y - s.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const displacement = dist - REST_LENGTH;
    const force = displacement * SPRING_K * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;

    if (!s.pinned && s.id !== draggingId) {
      s.vx += fx;
      s.vy += fy;
    }
    if (!t.pinned && t.id !== draggingId) {
      t.vx -= fx;
      t.vy -= fy;
    }
  }

  // 3. Lực hút nhẹ về tâm (0, 0) + giảm chấn vận tốc
  for (let i = 0; i < n; i += 1) {
    const node = simNodes[i];
    if (node.pinned || node.id === draggingId) {
      node.vx = 0;
      node.vy = 0;
      continue;
    }

    node.vx -= node.x * GRAVITY * alpha;
    node.vy -= node.y * GRAVITY * alpha;

    node.vx *= DAMPING;
    node.vy *= DAMPING;

    const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy);
    if (speed > MAX_SPEED) {
      node.vx = (node.vx / speed) * MAX_SPEED;
      node.vy = (node.vy / speed) * MAX_SPEED;
    }

    node.x += node.vx;
    node.y += node.vy;
  }
}

// Tính hình học đường vẽ + vị trí chữ nhãn cho từng cạnh (tự uốn cong khi có nhiều cạnh song song)
export function computeEdgeGeometries(edges, nodePositions) {
  const pairGroups = new Map();

  for (const edge of edges) {
    const key =
      edge.source <= edge.target
        ? `${edge.source}::${edge.target}`
        : `${edge.target}::${edge.source}`;
    if (!pairGroups.has(key)) pairGroups.set(key, []);
    pairGroups.get(key).push(edge);
  }

  const geometries = new Map();

  for (const group of pairGroups.values()) {
    const count = group.length;

    group.forEach((edge, idx) => {
      const s = nodePositions.get(edge.source);
      const t = nodePositions.get(edge.target);
      if (!s || !t) return;

      // Trường hợp đặc biệt: nút tự nối tới chính mình (self-loop)
      if (edge.source === edge.target) {
        const loopR = NODE_RADIUS + 18 + idx * 14;
        const startX = s.x + NODE_RADIUS * 0.65;
        const startY = s.y - NODE_RADIUS * 0.75;
        const endX = s.x + NODE_RADIUS * 0.98;
        const endY = s.y + NODE_RADIUS * 0.22;
        const c1x = s.x + loopR * 1.1;
        const c1y = s.y - loopR * 1.65;
        const c2x = s.x + loopR * 1.85;
        const c2y = s.y - loopR * 0.35;

        geometries.set(edge.id, {
          path: `M ${startX} ${startY} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${endX} ${endY}`,
          labelX: s.x + loopR * 1.35,
          labelY: s.y - loopR * 0.85,
          labelAngle: 0,
        });
        return;
      }

      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;

      // Tính độ lệch cong ổn định theo hướng cặp chuẩn (a <= b) để 2 cạnh ngược chiều luôn cong sang 2 phía khác nhau
      const canonicalSign = edge.source <= edge.target ? 1 : -1;
      const centeredIndex = idx - (count - 1) / 2;
      const curveOffset = count === 1 ? 0 : centeredIndex * 46 * canonicalSign;

      // Pháp tuyến vuông góc với đoạn nối s -> t
      const nx = -uy;
      const ny = ux;

      const midX = (s.x + t.x) / 2 + nx * curveOffset;
      const midY = (s.y + t.y) / 2 + ny * curveOffset;

      // Hướng tiếp tuyến tại điểm xuất phát và điểm đích để cắt đúng viền vòng tròn
      const startDx = midX - s.x;
      const startDy = midY - s.y;
      const startLen = Math.sqrt(startDx * startDx + startDy * startDy) || 1;
      const startX = s.x + (startDx / startLen) * (NODE_RADIUS + 3);
      const startY = s.y + (startDy / startLen) * (NODE_RADIUS + 3);

      const endDx = t.x - midX;
      const endDy = t.y - midY;
      const endLen = Math.sqrt(endDx * endDx + endDy * endDy) || 1;
      const endX = t.x - (endDx / endLen) * (NODE_RADIUS + 8);
      const endY = t.y - (endDy / endLen) * (NODE_RADIUS + 8);

      const path =
        curveOffset === 0
          ? `M ${startX} ${startY} L ${endX} ${endY}`
          : `M ${startX} ${startY} Q ${midX} ${midY} ${endX} ${endY}`;

      // Điểm giữa thật sự trên đường cong Bézier bậc 2 (t = 0.5)
      const labelX = 0.25 * startX + 0.5 * midX + 0.25 * endX;
      const labelY = 0.25 * startY + 0.5 * midY + 0.25 * endY;

      let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (angleDeg > 90) angleDeg -= 180;
      if (angleDeg < -90) angleDeg += 180;

      geometries.set(edge.id, {
        path,
        labelX,
        labelY,
        labelAngle: angleDeg,
      });
    });
  }

  return geometries;
}

export const QUESTION_PILL_W = 104;
export const QUESTION_PILL_H = 38;

// Tách tập nút của 1 câu hỏi thành các cụm liên thông rời nhau (connected components trong phạm vi câu hỏi)
function getQuestionClusters(nodeIds, edges = []) {
  const uniqueIds = Array.from(
    new Set((Array.isArray(nodeIds) ? nodeIds : []).map((id) => String(id || '').trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) return [];

  const memberSet = new Set(uniqueIds);
  const undirected = new Map(uniqueIds.map((id) => [id, []]));
  for (const e of Array.isArray(edges) ? edges : []) {
    if (!e || e.source === e.target) continue;
    if (memberSet.has(e.source) && memberSet.has(e.target)) {
      undirected.get(e.source).push(e.target);
      undirected.get(e.target).push(e.source);
    }
  }

  const visited = new Set();
  const clusters = [];
  for (const startId of uniqueIds) {
    if (visited.has(startId)) continue;
    const comp = [];
    const queue = [startId];
    visited.add(startId);
    while (queue.length > 0) {
      const cur = queue.shift();
      comp.push(cur);
      for (const nb of undirected.get(cur) || []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    clusters.push(comp);
  }
  return clusters;
}

// Tìm 1 nút khởi đầu chính trong 1 cụm nút (bậc vào thấp nhất và dẫn tới nhiều nút nhất)
function findPrimaryClusterEntryId(clusterIds, edges = []) {
  if (!clusterIds || clusterIds.length === 0) return '';
  if (clusterIds.length === 1) return clusterIds[0];

  const memberSet = new Set(clusterIds);
  const inDegree = new Map(clusterIds.map((id) => [id, 0]));
  const adj = new Map(clusterIds.map((id) => [id, []]));

  for (const e of Array.isArray(edges) ? edges : []) {
    if (!e || e.source === e.target) continue;
    if (memberSet.has(e.source) && memberSet.has(e.target)) {
      inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
      adj.get(e.source).push(e.target);
    }
  }

  let minIn = Infinity;
  for (const id of clusterIds) {
    const d = inDegree.get(id) || 0;
    if (d < minIn) minIn = d;
  }
  const candidates = clusterIds.filter((id) => (inDegree.get(id) || 0) === minIn);
  if (candidates.length === 1) return candidates[0];

  const countReachable = (startId) => {
    const visited = new Set([startId]);
    const queue = [startId];
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    return visited.size;
  };

  let bestId = candidates[0];
  let bestReach = -1;
  let bestOut = -1;
  for (const id of candidates) {
    const reach = countReachable(id);
    const out = (adj.get(id) || []).length;
    if (reach > bestReach || (reach === bestReach && out > bestOut)) {
      bestReach = reach;
      bestOut = out;
      bestId = id;
    }
  }
  return bestId;
}

// Với mỗi cụm rời trong câu hỏi, chọn đúng 1 nút nằm gần thẻ Question nhất để vẽ mũi tên vàng
export function findQuestionClusterTargetIds(question, questionPos, positionMap, edges = []) {
  if (!question || !questionPos) return [];
  const clusters = getQuestionClusters(question.nodeIds, edges);
  const targetIds = [];
  for (const comp of clusters) {
    let nearestId = '';
    let nearestDist = Infinity;
    for (const nid of comp) {
      const p = positionMap.get(nid);
      if (!p) continue;
      const d = Math.hypot(p.x - questionPos.x, p.y - questionPos.y);
      if (d < nearestDist) {
        nearestDist = d;
        nearestId = nid;
      }
    }
    if (nearestId) targetIds.push(nearestId);
  }
  return targetIds;
}

// Tính điểm giao chính xác từ tâm viên thuốc (stadium / pill) ra mép ngoài hướng về điểm đích (tx, ty)
export function getPillBoundaryPoint(cx, cy, halfW, halfH, tx, ty) {
  const dx = tx - cx;
  const dy = ty - cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return { x: cx, y: cy };

  const ux = dx / dist;
  const uy = dy / dist;
  const r = Math.min(halfW, halfH);
  const straightHalf = Math.max(0, halfW - r);

  // Kiểm tra giao với cạnh ngang trên/dưới trước (|x| <= straightHalf)
  if (Math.abs(uy) > 1e-4) {
    const tHoriz = halfH / Math.abs(uy);
    const hitX = ux * tHoriz;
    if (Math.abs(hitX) <= straightHalf + 0.5) {
      return { x: cx + hitX, y: cy + uy * tHoriz };
    }
  }

  // Giao với nửa hình tròn bo ở đầu trái hoặc đầu phải
  const capCx = ux >= 0 ? straightHalf : -straightHalf;
  // Giải |t*u - (capCx, 0)|^2 = r^2  =>  t^2 - 2*(ux*capCx)*t + (capCx^2 - r^2) = 0
  const b = ux * capCx;
  const c = capCx * capCx - r * r;
  const disc = Math.max(0, b * b - c);
  const tCap = b + Math.sqrt(disc);
  return { x: cx + ux * tCap, y: cy + uy * tCap };
}

function segmentsProperlyIntersect(a, b, c, d) {
  const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function pointToSegmentDist(pt, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-4) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * abx + (pt.y - a.y) * aby) / lenSq));
  return Math.hypot(pt.x - (a.x + abx * t), pt.y - (a.y + aby * t));
}

// Tính vị trí tự động cho thẻ Question màu vàng: mỗi cụm rời nối gọn 1 mũi tên tới nút gần nhất, 0 đè nút, tránh cắt chéo
export function computeQuestionNodePosition(question, positionMap, edges = []) {
  if (!question) return null;
  if (
    question.x !== null &&
    question.x !== undefined &&
    question.y !== null &&
    question.y !== undefined &&
    Number.isFinite(Number(question.x)) &&
    Number.isFinite(Number(question.y))
  ) {
    return { x: Number(question.x), y: Number(question.y) };
  }

  const allEntries = Array.from(positionMap.entries());
  const allPositions = allEntries.map(([, p]) => p);
  const linkedIds = Array.isArray(question.nodeIds) ? question.nodeIds : [];
  const linkedSet = new Set(linkedIds);
  const clusters = getQuestionClusters(linkedIds, edges)
    .map((comp) => comp.filter((id) => positionMap.has(id)))
    .filter((comp) => comp.length > 0);

  if (clusters.length === 0) {
    if (allPositions.length === 0) return { x: 0, y: -115 };
    const minY = Math.min(...allPositions.map((p) => p.y));
    const avgX = allPositions.reduce((s, p) => s + p.x, 0) / allPositions.length;
    return { x: Math.round(avgX), y: Math.round(minY - 115) };
  }

  const clusterEntries = clusters.map((comp) => {
    const entryId = findPrimaryClusterEntryId(comp, edges) || comp[0];
    return { comp, entryId, pos: positionMap.get(entryId) };
  });

  const avgX = clusterEntries.reduce((s, c) => s + c.pos.x, 0) / clusterEntries.length;
  const avgY = clusterEntries.reduce((s, c) => s + c.pos.y, 0) / clusterEntries.length;
  const minY = Math.min(...clusterEntries.map((c) => c.pos.y));

  const candidates = [];
  const addCandidate = (x, y) => candidates.push({ x, y });

  // Quét 12 hướng quanh tâm nhóm điểm khởi đầu của các cụm (gần & vừa)
  for (const dist of [112, 152]) {
    for (let i = 0; i < 12; i += 1) {
      const ang = (i * Math.PI) / 6 - Math.PI / 2;
      addCandidate(avgX + Math.cos(ang) * dist, avgY + Math.sin(ang) * dist);
    }
  }
  for (const c of clusterEntries) {
    addCandidate(c.pos.x, c.pos.y - 102);
    addCandidate(c.pos.x + 128, c.pos.y - 54);
    addCandidate(c.pos.x - 128, c.pos.y - 54);
    addCandidate(c.pos.x + 136, c.pos.y);
    addCandidate(c.pos.x - 136, c.pos.y);
  }
  if (clusterEntries.length > 1) {
    addCandidate(avgX, avgY);
    addCandidate(avgX, minY - 112);
  }

  const halfW = QUESTION_PILL_W / 2;
  const halfH = QUESTION_PILL_H / 2;

  const resolvedEdges = (Array.isArray(edges) ? edges : [])
    .filter((e) => e && e.source !== e.target && positionMap.has(e.source) && positionMap.has(e.target))
    .map((e) => ({
      source: e.source,
      target: e.target,
      a: positionMap.get(e.source),
      b: positionMap.get(e.target),
      isActive: linkedSet.has(e.source) && linkedSet.has(e.target),
    }));

  let bestCand = null;
  let bestScore = Infinity;

  for (const cand of candidates) {
    let score = 0;

    // 1. Phạt cực nặng nếu đè lên bất kỳ nút nào trên sơ đồ (xét đúng kích thước thẻ pill)
    for (const [, p] of allEntries) {
      const dx = Math.max(0, Math.abs(p.x - cand.x) - halfW);
      const dy = Math.max(0, Math.abs(p.y - cand.y) - halfH);
      const clearance = Math.hypot(dx, dy);
      const minGap = NODE_RADIUS + 20;
      if (clearance < minGap) {
        score += 100000 + (minGap - clearance) * 500;
      }
    }

    // 2. Với mỗi cụm rời, chấm điểm mũi tên tới đúng nút gần nhất trong cụm đó (0 cắt cạnh, không đâm xuyên nút khác)
    const chosenTargets = clusterEntries.map((c) => {
      let nearestId = c.entryId;
      let nearestDist = Infinity;
      for (const nid of c.comp) {
        const p = positionMap.get(nid);
        if (!p) continue;
        const d = Math.hypot(p.x - cand.x, p.y - cand.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearestId = nid;
        }
      }
      return { comp: c.comp, entryId: c.entryId, targetId: nearestId, pos: positionMap.get(nearestId), dist: nearestDist };
    });

    const chosenIdSet = new Set(chosenTargets.map((t) => t.targetId));

    for (const t of chosenTargets) {
      score += t.dist;
      // Khi câu hỏi chỉ có 1 cụm liên thông -> ưu tiên đặt sao cho nút gần nhất trùng đúng nút khởi đầu chính
      if (clusterEntries.length === 1 && t.targetId !== t.entryId) {
        score += 4000;
      }

      for (const edge of resolvedEdges) {
        if (edge.source === t.targetId || edge.target === t.targetId) continue;
        if (segmentsProperlyIntersect(cand, t.pos, edge.a, edge.b)) {
          score += edge.isActive ? 9000 : 2200;
        }
      }

      for (const [nid, p] of allEntries) {
        if (chosenIdSet.has(nid)) continue;
        const distToRay = pointToSegmentDist(p, cand, t.pos);
        const safeRayGap = NODE_RADIUS + 16;
        if (distToRay < safeRayGap) {
          score += 7000 + (safeRayGap - distToRay) * 80;
        }
      }
    }

    // 3. Ưu tiên nhẹ đặt phía trên để thuận chiều đọc từ trên xuống
    if (cand.y < avgY) score -= 28;

    if (score < bestScore) {
      bestScore = score;
      bestCand = cand;
    }
  }

  if (bestCand) {
    return { x: Math.round(bestCand.x), y: Math.round(bestCand.y) };
  }

  const globalMinY = allPositions.length > 0 ? Math.min(...allPositions.map((p) => p.y)) : minY;
  return { x: Math.round(avgX), y: Math.round(globalMinY - 115) };
}

// Ước lượng độ rộng thị giác của 1 ký tự (chữ in hoa/ký tự rộng chiếm chỗ nhiều hơn chữ thường)
function getCharVisualWidth(ch) {
  if ('ilIjtfr1.,:;-|!()[] '.includes(ch)) return 0.56;
  if ('WM@%&'.includes(ch)) return 1.38;
  if ('mw'.includes(ch)) return 1.24;
  if (ch >= 'A' && ch <= 'Z') return 1.18;
  if (/[À-Ý]/.test(ch)) return 1.18;
  return 0.96;
}

function getTextVisualWidth(str) {
  let total = 0;
  for (const ch of str) total += getCharVisualWidth(ch);
  return total;
}

function truncateByVisualWidth(str, maxWidth) {
  let acc = 0;
  let out = '';
  const limit = maxWidth - 0.9;
  for (const ch of str) {
    const w = getCharVisualWidth(ch);
    if (acc + w > limit) return `${out.trimEnd()}…`;
    acc += w;
    out += ch;
  }
  return out;
}

// Chọn cỡ chữ vừa vặn trong vòng tròn nút để từ dài 1 từ (VD: Downsampling) không bị cắt nửa từ
export function getNodeTitleFontSize(lines) {
  const list = Array.isArray(lines) ? lines : [];
  const maxW = list.reduce((m, line) => Math.max(m, getTextVisualWidth(line)), 0);
  if (list.length <= 1) {
    if (maxW <= 9.2) return 10;
    if (maxW <= 10.6) return 9;
    return 8.1;
  }
  if (maxW <= 9.4) return 10;
  if (maxW <= 10.8) return 9;
  return 8.4;
}

// Chia tiêu đề nút thành tối đa 2 dòng cân đối có khoảng thở trong vòng tròn
export function wrapNodeTitle(rawTitle) {
  const clean = String(rawTitle || '').trim() || 'Chưa đặt tên';
  const MAX_WIDTH = 9.2;
  const SINGLE_WORD_MAX = 12.2;
  if (getTextVisualWidth(clean) <= MAX_WIDTH) return [clean];

  const words = clean.split(/\s+/);
  if (words.length === 1) {
    // Giữ nguyên từ đơn dài tối đa ~12 ký tự (như Downsampling) trên 1 dòng rồi tự co cỡ chữ nhẹ
    if (getTextVisualWidth(clean) <= SINGLE_WORD_MAX) return [clean];
    let line1 = '';
    let acc = 0;
    let splitIdx = 0;
    for (let i = 0; i < clean.length; i += 1) {
      const w = getCharVisualWidth(clean[i]);
      if (acc + w > MAX_WIDTH && line1) break;
      acc += w;
      line1 += clean[i];
      splitIdx = i + 1;
    }
    const rest = clean.slice(splitIdx);
    if (!rest) return [line1];
    return [
      line1,
      getTextVisualWidth(rest) > MAX_WIDTH ? truncateByVisualWidth(rest, MAX_WIDTH) : rest,
    ];
  }

  let line1 = '';
  let line2 = '';
  for (const w of words) {
    if (!line1) {
      line1 =
        getTextVisualWidth(w) > SINGLE_WORD_MAX ? truncateByVisualWidth(w, SINGLE_WORD_MAX) : w;
    } else if (!line2 && getTextVisualWidth(`${line1} ${w}`) <= MAX_WIDTH) {
      line1 += ` ${w}`;
    } else {
      line2 = line2 ? `${line2} ${w}` : w;
    }
  }

  if (!line2) return [line1];
  if (getTextVisualWidth(line2) > SINGLE_WORD_MAX) {
    line2 = truncateByVisualWidth(line2, SINGLE_WORD_MAX);
  }
  return [line1, line2];
}
