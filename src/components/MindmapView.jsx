import { useEffect, useState } from 'react';
import { MINDMAP_STORAGE_KEY } from '../constants.js';

// Tạo ID ngắn gọn duy nhất cho mỗi nút / sơ đồ
function createId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Dữ liệu mẫu để lần đầu mở app bạn thấy ngay cách mindmap hoạt động
function createStarterMaps() {
  return [
    {
      id: createId(),
      name: 'Học lập trình Web',
      root: {
        id: 'root-web',
        title: 'Lập trình Web cơ bản',
        note: 'Bản đồ tổng quan các mảnh ghép để làm 1 app chạy trên cả Windows và iPhone.',
        collapsed: false,
        children: [
          {
            id: 'node-src',
            title: 'src/ (Mã nguồn)',
            note: 'Nơi mình viết code React (.jsx) và CSS dễ đọc cho con người.',
            collapsed: false,
            children: [],
          },
          {
            id: 'node-build',
            title: 'dist/ (Bản đóng gói)',
            note: 'Vite biên dịch từ src/ thành HTML/CSS/JS gọn nhẹ để trình duyệt đọc nhanh.',
            collapsed: false,
            children: [],
          },
          {
            id: 'node-deploy',
            title: 'Cloudflare Workers',
            note: 'Lấy code từ GitHub, tự build và đưa lên mạng miễn phí có HTTPS.',
            collapsed: false,
            children: [],
          },
        ],
      },
    },
  ];
}

function loadMaps() {
  try {
    const raw = localStorage.getItem(MINDMAP_STORAGE_KEY);
    if (!raw) return createStarterMaps();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : createStarterMaps();
  } catch {
    return createStarterMaps();
  }
}

// Các hàm đệ quy nhỏ giúp tìm / sửa / thêm / xóa nút trong cây mà không làm biến đổi dữ liệu gốc
function findNode(node, targetId) {
  if (node.id === targetId) return node;
  for (const child of node.children) {
    const found = findNode(child, targetId);
    if (found) return found;
  }
  return null;
}

function updateNodeInTree(node, targetId, updater) {
  if (node.id === targetId) return updater(node);
  return {
    ...node,
    children: node.children.map((child) => updateNodeInTree(child, targetId, updater)),
  };
}

function removeNodeInTree(node, targetId) {
  return {
    ...node,
    children: node.children
      .filter((child) => child.id !== targetId)
      .map((child) => removeNodeInTree(child, targetId)),
  };
}

// Component hiển thị 1 nhánh (tự gọi lại chính nó để vẽ các nhánh con)
function TreeBranch({
  node,
  isRoot,
  selectedId,
  onSelect,
  onToggleCollapse,
  onAddChild,
}) {
  const hasChildren = node.children.length > 0;
  const isSelected = node.id === selectedId;

  return (
    <li className={`mm-branch ${isRoot ? 'is-root' : ''}`}>
      <div className={`mm-node ${isRoot ? 'mm-node-root' : ''} ${isSelected ? 'is-selected' : ''}`}>
        {hasChildren && (
          <button
            type="button"
            className="mm-collapse-btn"
            onClick={() => onToggleCollapse(node.id)}
            aria-expanded={!node.collapsed}
            aria-label={node.collapsed ? `Mở rộng ${node.title}` : `Thu gọn ${node.title}`}
          >
            {node.collapsed ? '+' : '−'}
          </button>
        )}

        <button
          type="button"
          className="mm-node-btn"
          onClick={() => onSelect(node.id)}
          aria-pressed={isSelected}
        >
          <span className="mm-node-title">{node.title || 'Chưa đặt tên'}</span>
          {node.note && (
            <span className="mm-note-badge" title="Có ghi chú">
              Ghi chú
            </span>
          )}
        </button>

        <button
          type="button"
          className="mm-add-child-btn"
          onClick={() => onAddChild(node.id)}
          aria-label={`Thêm nhánh con cho ${node.title}`}
          title="Thêm nhánh con"
        >
          +
        </button>
      </div>

      {hasChildren && !node.collapsed && (
        <ul className="mm-children">
          {node.children.map((child) => (
            <TreeBranch
              key={child.id}
              node={child}
              isRoot={false}
              selectedId={selectedId}
              onSelect={onSelect}
              onToggleCollapse={onToggleCollapse}
              onAddChild={onAddChild}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function MindmapView({ initialMapId = '' }) {
  const [maps, setMaps] = useState(loadMaps);
  const [activeMapId, setActiveMapId] = useState(() => {
    if (initialMapId && maps.some((m) => m.id === initialMapId)) return initialMapId;
    return maps[0]?.id;
  });
  const [selectedNodeId, setSelectedNodeId] = useState(() => {
    const startMap =
      (initialMapId && maps.find((m) => m.id === initialMapId)) || maps[0];
    return startMap?.root.id;
  });
  const [newMapName, setNewMapName] = useState('');

  useEffect(() => {
    if (!initialMapId) return;
    const target = maps.find((m) => m.id === initialMapId);
    if (target) {
      setActiveMapId(target.id);
      setSelectedNodeId(target.root.id);
    }
  }, [initialMapId]);

  // Tự động lưu toàn bộ mindmap vào localStorage mỗi khi thay đổi
  useEffect(() => {
    try {
      localStorage.setItem(MINDMAP_STORAGE_KEY, JSON.stringify(maps));
    } catch {
      // Bỏ qua nếu trình duyệt chặn lưu trữ
    }
  }, [maps]);

  const activeMap = maps.find((m) => m.id === activeMapId) || maps[0];
  const selectedNode = activeMap ? findNode(activeMap.root, selectedNodeId) || activeMap.root : null;

  function updateActiveRoot(updater) {
    setMaps((prev) =>
      prev.map((m) => (m.id === activeMap.id ? { ...m, root: updater(m.root) } : m))
    );
  }

  function handleSelectMap(mapId) {
    const target = maps.find((m) => m.id === mapId);
    if (!target) return;
    setActiveMapId(mapId);
    setSelectedNodeId(target.root.id);
  }

  function handleCreateMap(e) {
    e.preventDefault();
    const trimmed = newMapName.trim();
    if (!trimmed) return;

    const newRootId = createId();
    const newMap = {
      id: createId(),
      name: trimmed,
      root: {
        id: newRootId,
        title: trimmed,
        note: '',
        collapsed: false,
        children: [],
      },
    };

    setMaps((prev) => [newMap, ...prev]);
    setActiveMapId(newMap.id);
    setSelectedNodeId(newRootId);
    setNewMapName('');
  }

  function handleDeleteMap() {
    if (maps.length <= 1) return;
    const remaining = maps.filter((m) => m.id !== activeMap.id);
    setMaps(remaining);
    setActiveMapId(remaining[0].id);
    setSelectedNodeId(remaining[0].root.id);
  }

  function handleAddChild(parentId) {
    const childId = createId();
    updateActiveRoot((root) =>
      updateNodeInTree(root, parentId, (node) => ({
        ...node,
        collapsed: false,
        children: [
          ...node.children,
          {
            id: childId,
            title: 'Nhánh mới',
            note: '',
            collapsed: false,
            children: [],
          },
        ],
      }))
    );
    setSelectedNodeId(childId);
  }

  function handleToggleCollapse(nodeId) {
    updateActiveRoot((root) =>
      updateNodeInTree(root, nodeId, (node) => ({
        ...node,
        collapsed: !node.collapsed,
      }))
    );
  }

  function handleUpdateSelected(field, value) {
    if (!selectedNode) return;
    updateActiveRoot((root) =>
      updateNodeInTree(root, selectedNode.id, (node) => ({
        ...node,
        [field]: value,
      }))
    );
    // Nếu đang sửa tiêu đề nút gốc thì đồng bộ luôn tên sơ đồ
    if (field === 'title' && selectedNode.id === activeMap.root.id && value.trim()) {
      setMaps((prev) =>
        prev.map((m) => (m.id === activeMap.id ? { ...m, name: value.trim() } : m))
      );
    }
  }

  function handleDeleteSelectedNode() {
    if (!selectedNode || selectedNode.id === activeMap.root.id) return;
    updateActiveRoot((root) => removeNodeInTree(root, selectedNode.id));
    setSelectedNodeId(activeMap.root.id);
  }

  return (
    <div className="mindmap-view">
      {/* Thanh chọn và tạo chủ đề mindmap */}
      <div className="panel mm-toolbar">
        <div className="mm-topic-picker">
          <label htmlFor="mm-select" className="visually-hidden">
            Chọn sơ đồ mindmap
          </label>
          <select
            id="mm-select"
            value={activeMap.id}
            onChange={(e) => handleSelectMap(e.target.value)}
          >
            {maps.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn-delete"
            onClick={handleDeleteMap}
            disabled={maps.length <= 1}
            title={maps.length <= 1 ? 'Cần giữ lại ít nhất 1 sơ đồ' : 'Xóa sơ đồ này'}
          >
            Xóa sơ đồ
          </button>
        </div>

        <form className="mm-create-form" onSubmit={handleCreateMap}>
          <label htmlFor="new-map-name" className="visually-hidden">
            Tên sơ đồ mới
          </label>
          <input
            id="new-map-name"
            type="text"
            placeholder="Tên chủ đề mới (VD: React, Docker)..."
            value={newMapName}
            onChange={(e) => setNewMapName(e.target.value)}
          />
          <button type="submit" className="btn-primary mm-create-btn">
            + Tạo mới
          </button>
        </form>
      </div>

      {/* Bố cục chính: Cây mindmap + Khung ghi chú/chỉnh sửa nút */}
      <div className="mm-layout">
        <section className="panel mm-canvas" aria-label="Sơ đồ mindmap">
          <div className="mm-canvas-head">
            <h2 className="panel-title">Sơ đồ kiến thức</h2>
            <span className="mm-hint">Bấm nút để xem/sửa · Bấm <strong>+</strong> để thêm nhánh con</span>
          </div>

          <ul className="mm-tree">
            <TreeBranch
              node={activeMap.root}
              isRoot={true}
              selectedId={selectedNode?.id}
              onSelect={setSelectedNodeId}
              onToggleCollapse={handleToggleCollapse}
              onAddChild={handleAddChild}
            />
          </ul>
        </section>

        {selectedNode && (
          <section className="panel mm-editor" aria-labelledby="node-editor-heading">
            <h2 id="node-editor-heading" className="panel-title">
              Chi tiết nút đang chọn
            </h2>

            <div className="field">
              <label htmlFor="node-title">Tên ý tưởng / khái niệm</label>
              <input
                id="node-title"
                type="text"
                value={selectedNode.title}
                onChange={(e) => handleUpdateSelected('title', e.target.value)}
                placeholder="Nhập tên nút..."
              />
            </div>

            <div className="field">
              <label htmlFor="node-note">Ghi chú học tập</label>
              <textarea
                id="node-note"
                rows={5}
                value={selectedNode.note}
                onChange={(e) => handleUpdateSelected('note', e.target.value)}
                placeholder="Tóm tắt ngắn gọn bản chất, ví dụ, hoặc câu hỏi cần tìm hiểu..."
              />
            </div>

            <div className="mm-editor-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() => handleAddChild(selectedNode.id)}
              >
                + Thêm nhánh con
              </button>

              {selectedNode.id !== activeMap.root.id && (
                <button
                  type="button"
                  className="btn-delete mm-delete-node-btn"
                  onClick={handleDeleteSelectedNode}
                >
                  Xóa nhánh này
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
