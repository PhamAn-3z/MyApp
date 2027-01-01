// Thuật toán xếp tọa độ đồ thị Mindmap gọn gàng, chống cắt chéo (dùng chung Frontend & Worker MCP)
// - Phân tầng theo hướng mũi tên (DAG longest-path) + kéo nút nguồn phụ sát về nút đích
// - Đồ thị chuỗi dài (nhiều tầng, ít nhánh) -> tự gập chữ S 2 hàng vừa khít khung ngang 16:9
// - Đồ thị cây / mạng phân nhánh -> xếp trái -> phải theo tầng, sắp nút bằng barycenter để giảm cắt chéo

function breakCyclesAndBuildDag(nodeIds, edges) {
  const outAdj = new Map(nodeIds.map((id) => [id, []]));
  const rawEdges = [];

  for (const e of edges) {
    if (!e || e.source === e.target) continue;
    if (!outAdj.has(e.source) || !outAdj.has(e.target)) continue;
    rawEdges.push({ source: e.source, target: e.target });
  }

  // DFS đơn giản để loại bỏ các cạnh ngược tạo chu trình khi tính tầng
  const color = new Map(nodeIds.map((id) => [id, 0])); // 0: chưa thăm, 1: đang thăm, 2: xong
  const dagEdges = [];
  const tempAdj = new Map(nodeIds.map((id) => [id, []]));
  for (const e of rawEdges) tempAdj.get(e.source).push(e.target);

  const backEdgeKeys = new Set();
  function dfs(u) {
    color.set(u, 1);
    for (const v of tempAdj.get(u) || []) {
      const c = color.get(v);
      if (c === 1) {
        backEdgeKeys.add(`${u}::${v}`);
      } else if (c === 0) {
        dfs(v);
      }
    }
    color.set(u, 2);
  }
  for (const id of nodeIds) {
    if (color.get(id) === 0) dfs(id);
  }

  const inAdj = new Map(nodeIds.map((id) => [id, []]));
  const seenEdge = new Set();
  for (const e of rawEdges) {
    const key = `${e.source}::${e.target}`;
    if (backEdgeKeys.has(key) || seenEdge.has(key)) continue;
    seenEdge.add(key);
    dagEdges.push(e);
    outAdj.get(e.source).push(e.target);
    inAdj.get(e.target).push(e.source);
  }

  return { dagEdges, outAdj, inAdj };
}

export function computeReadableGraphLayout(nodes, edges = []) {
  const list = Array.isArray(nodes) ? nodes : [];
  if (list.length === 0) return new Map();
  if (list.length === 1) return new Map([[list[0].id, { x: 0, y: 0 }]]);

  const nodeIds = list.map((n) => n.id);
  const indexOf = new Map(nodeIds.map((id, i) => [id, i]));
  const { outAdj, inAdj } = breakCyclesAndBuildDag(nodeIds, edges);

  // 1. Sắp xếp topo (Kahn) + tính tầng theo đường đi dài nhất từ gốc
  const inDeg = new Map(nodeIds.map((id) => [id, (inAdj.get(id) || []).length]));
  const queue = nodeIds.filter((id) => inDeg.get(id) === 0);
  const topo = [];
  const layer = new Map(nodeIds.map((id) => [id, 0]));

  while (queue.length > 0) {
    const u = queue.shift();
    topo.push(u);
    const uLayer = layer.get(u);
    for (const v of outAdj.get(u) || []) {
      if (uLayer + 1 > layer.get(v)) {
        layer.set(v, uLayer + 1);
      }
      const nextDeg = inDeg.get(v) - 1;
      inDeg.set(v, nextDeg);
      if (nextDeg === 0) queue.push(v);
    }
  }
  for (const id of nodeIds) {
    if (!topo.includes(id)) topo.push(id);
  }

  // 2. Kéo các nút nguồn phụ (không có cha, có con ở tầng sâu) sát về ngay trước nút con gần nhất
  for (const id of nodeIds) {
    const parents = inAdj.get(id) || [];
    const children = outAdj.get(id) || [];
    if (parents.length === 0 && children.length > 0) {
      let minChildLayer = Infinity;
      for (const c of children) {
        const cl = layer.get(c);
        if (cl < minChildLayer) minChildLayer = cl;
      }
      if (Number.isFinite(minChildLayer) && minChildLayer > 1) {
        layer.set(id, minChildLayer - 1);
      }
    }
  }

  // Gom nút vào từng tầng
  const maxLayer = Math.max(...Array.from(layer.values()));
  const layers = Array.from({ length: maxLayer + 1 }, () => []);
  for (const id of nodeIds) {
    layers[layer.get(id)].push(id);
  }

  // 3. Sắp thứ tự nút trong từng tầng theo barycenter của các nút cha (giảm đường cắt chéo)
  const orderInLayer = new Map();
  layers[0].forEach((id, i) => orderInLayer.set(id, i));
  for (let l = 1; l < layers.length; l += 1) {
    layers[l].sort((a, b) => {
      const score = (id) => {
        const parents = inAdj.get(id) || [];
        if (parents.length === 0) return Number.MAX_SAFE_INTEGER;
        let sum = 0;
        for (const p of parents) sum += orderInLayer.get(p) ?? 0;
        return sum / parents.length;
      };
      const diff = score(a) - score(b);
      return diff !== 0 ? diff : (indexOf.get(a) ?? 0) - (indexOf.get(b) ?? 0);
    });
    layers[l].forEach((id, i) => orderInLayer.set(id, i));
  }

  const maxPerLayer = Math.max(...layers.map((arr) => arr.length));
  const positions = new Map();

  // 4A. Đồ thị luồng dài (từ 5 tầng trở lên, mỗi tầng <= 2 nút): gập chữ S 2 hàng gọn trong khung ngang
  if (layers.length >= 5 && maxPerLayer <= 2) {
    const STEP_X = 215;
    const ROW_Y = 115;
    const SIDE_OFFSET_X = 185;
    const BRANCH_OFFSET_Y = 128;

    const topCount = Math.ceil(layers.length / 2);
    const bottomCount = layers.length - topCount;
    const cols = Math.max(topCount, bottomCount);

    for (let l = 0; l < layers.length; l += 1) {
      const bucket = layers[l];
      const isTop = l < topCount;
      const col = isTop ? l : cols - 1 - (l - topCount);
      const baseX = col * STEP_X;
      const baseY = isTop ? -ROW_Y : ROW_Y;

      if (bucket.length === 1) {
        positions.set(bucket[0], { x: baseX, y: baseY });
        continue;
      }

      // Tầng có 2 nút: ưu tiên nút có cha nằm trên trục chính, nút phụ đặt gọn sang bên ngoài để không cắt dây
      const primary = bucket.find((id) => (inAdj.get(id) || []).length > 0) || bucket[0];
      const secondary = bucket.find((id) => id !== primary);
      positions.set(primary, { x: baseX, y: baseY });

      if (secondary) {
        const isTurnCorner = isTop && l === topCount - 1;
        if (isTurnCorner) {
          // Ngay góc gập phải: đặt nút phụ ở bên phải hàng dưới cạnh nút đích để dây đi thẳng 0 cắt chéo
          positions.set(secondary, { x: baseX + SIDE_OFFSET_X, y: ROW_Y });
        } else {
          positions.set(secondary, {
            x: baseX,
            y: isTop ? baseY - BRANCH_OFFSET_Y : baseY + BRANCH_OFFSET_Y,
          });
        }
      }
    }
  } else {
    // 4B. Đồ thị cây / mạng phân nhánh: xếp Trái -> Phải theo từng tầng, căn giữa theo trục dọc
    const STEP_X = 220;
    const STEP_Y = 148;
    for (let l = 0; l < layers.length; l += 1) {
      const bucket = layers[l];
      const count = bucket.length;
      const x = l * STEP_X;
      for (let i = 0; i < count; i += 1) {
        const y = (i - (count - 1) / 2) * STEP_Y;
        positions.set(bucket[i], { x, y });
      }
    }
  }

  // 5. Căn giữa toàn bộ sơ đồ quanh gốc (0, 0)
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pos of positions.values()) {
    if (pos.x < minX) minX = pos.x;
    if (pos.x > maxX) maxX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.y > maxY) maxY = pos.y;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  for (const [id, pos] of positions.entries()) {
    positions.set(id, {
      x: Math.round(pos.x - cx),
      y: Math.round(pos.y - cy),
    });
  }

  return positions;
}
