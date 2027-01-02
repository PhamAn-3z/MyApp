import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  deleteCloudMindmap,
  deleteCloudMindmapFolder,
  fetchCloudMindmaps,
  loadSavedPin,
  saveCloudMindmap,
  saveCloudMindmapFolder,
  saveCloudMindmapFoldersBatch,
  saveCloudMindmapsBatch,
} from '../api.js';
import { removeMedia, resolveMediaUrl, saveMediaFile } from '../mediaStore.js';
import {
  computeEdgeGeometries,
  computeQuestionNodePosition,
  createGraphId,
  createGraphMap,
  createMindmapFolder,
  DEFAULT_NODE_COLOR,
  getContrastTextHex,
  getNodeTitleFontSize,
  getPillBoundaryPoint,
  getProgressMeta,
  GRAPH_PALETTE,
  loadStoredMindmapFolders,
  loadStoredMindmaps,
  MAX_PROGRESS_LEVEL,
  mergeMindmapFoldersByTimestamp,
  mergeMindmapsByTimestamp,
  NODE_RADIUS,
  normalizeProgress,
  PROGRESS_LEVELS,
  QUESTION_PILL_H,
  QUESTION_PILL_W,
  saveStoredMindmapFolders,
  saveStoredMindmaps,
  stepForceSimulation,
  wrapNodeTitle,
} from '../mindmapGraph.js';
import { computeReadableGraphLayout } from '../../shared/mindmapLayout.js';
import { loadLastRoute, normalizeText, saveLastRoute } from '../utils.js';
import MindmapLibrary from './MindmapLibrary.jsx';
import MindmapNoteDialog from './MindmapNoteDialog.jsx';
import MindmapQuestionDialog from './MindmapQuestionDialog.jsx';
import RichTextEditor from './RichTextEditor.jsx';

const AUTOSAVE_DELAY_MS = 900;
const MIN_ZOOM = 0.28;
const MAX_ZOOM = 2.4;
const MAX_NOTE_IMAGES = 12;

function truncateCaption(text, maxLen = 18) {
  const clean = String(text || '').trim() || 'Chưa đặt tên';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function collectUsedMediaIds(mapList) {
  const used = new Set();
  for (const m of mapList) {
    if (Array.isArray(m?.nodes)) {
      for (const n of m.nodes) {
        if (n?.imageId) used.add(n.imageId);
        if (Array.isArray(n?.noteImages)) {
          for (const id of n.noteImages) {
            if (id) used.add(id);
          }
        }
      }
    }
    if (Array.isArray(m?.questions)) {
      for (const q of m.questions) {
        if (Array.isArray(q?.noteImages)) {
          for (const id of q.noteImages) {
            if (id) used.add(id);
          }
        }
      }
    }
  }
  return used;
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function MindmapView({ initialMapId = '', resetSignal = 0 }) {
  const [maps, setMaps] = useState(loadStoredMindmaps);
  const [folders, setFolders] = useState(loadStoredMindmapFolders);
  const [activeMapId, setActiveMapId] = useState(() => {
    const stored = loadStoredMindmaps();
    if (initialMapId && stored.some((m) => m.id === initialMapId)) return initialMapId;
    const savedMapId = loadLastRoute().mindmapId;
    if (savedMapId && stored.some((m) => m.id === savedMapId)) return savedMapId;
    return '';
  });
  const [activeFolderId, setActiveFolderId] = useState(() => {
    const storedMaps = loadStoredMindmaps();
    const storedFolders = loadStoredMindmapFolders();
    const hasFolder = (fid) => Boolean(fid && storedFolders.some((f) => f.id === fid));
    const saved = loadLastRoute();

    const targetMapId =
      initialMapId && storedMaps.some((m) => m.id === initialMapId)
        ? initialMapId
        : saved.mindmapId && storedMaps.some((m) => m.id === saved.mindmapId)
          ? saved.mindmapId
          : '';
    if (targetMapId) {
      const found = storedMaps.find((m) => m.id === targetMapId);
      return hasFolder(found?.folderId) ? found.folderId : '';
    }
    return hasFolder(saved.mindmapFolderId) ? saved.mindmapFolderId : '';
  });

  // Lựa chọn hiện tại trên đồ thị: { kind: 'node' | 'edge' | 'question', id } | null
  const [selection, setSelection] = useState(null);
  // Ngăn xếp đường đi duyệt nút (Stack LIFO) để lùi từng bước F3 → F2 → F1 → Question
  const [navTrail, setNavTrail] = useState([]);
  // Tọa độ kéo tạm 60fps của Node Question màu vàng (chỉ lưu Cloud khi thả chuột)
  const [draggingQuestionPos, setDraggingQuestionPos] = useState(null);
  // Chế độ nối 2 chạm: lưu ID nút nguồn đang chờ bấm nút đích
  const [connectFromId, setConnectFromId] = useState('');
  const [connectCursor, setConnectCursor] = useState(null); // { x, y } tọa độ thế giới để vẽ dây nối tạm

  // Bộ lọc nhãn, tiến độ, câu hỏi & tìm kiếm
  const [activeLabelFilter, setActiveLabelFilter] = useState('');
  const [activeProgressFilter, setActiveProgressFilter] = useState(null); // null | 0..3
  const [activeQuestionId, setActiveQuestionId] = useState('');
  const [questionListOpen, setQuestionListOpen] = useState(true);
  const [pickQuestionId, setPickQuestionId] = useState('');
  const [questionDialog, setQuestionDialog] = useState(null); // null | { id?, text, nodeIds }
  const [searchQuery, setSearchQuery] = useState('');

  // Thanh trên: xác nhận xóa sơ đồ inline & trạng thái đồng bộ
  const [confirmDeleteMapId, setConfirmDeleteMapId] = useState('');
  const [saveState, setSaveState] = useState(() => (loadSavedPin() ? 'synced' : 'local'));

  // Khung nhìn SVG (Pan & Zoom tính theo tâm SVG)
  const [viewport, setViewport] = useState({ x: 0, y: 0, scale: 1 });
  const [svgSize, setSvgSize] = useState({ width: 720, height: 480 });
  const [simTick, setSimTick] = useState(0);

  // Ảnh đại diện nút & ảnh đính kèm nội dung (tải lười từ IndexedDB / Cloud)
  const [mediaUrls, setMediaUrls] = useState({});
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [lightboxImage, setLightboxImage] = useState(null); // { url, title }
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [noteModalCloseRev, setNoteModalCloseRev] = useState(0);

  const svgRef = useRef(null);
  const inspectorRef = useRef(null);
  const lightboxRef = useRef(null);
  const nodeAvatarInputRef = useRef(null);
  const noteImagesInputRef = useRef(null);
  const mapsRef = useRef(maps);
  const foldersRef = useRef(folders);
  const activeMapIdRef = useRef(activeMapId);
  const viewportRef = useRef(viewport);
  const svgSizeRef = useRef(svgSize);
  const lastSvgWidthRef = useRef(0);
  const autoFitAfterSimRef = useRef(false);
  const autosaveTimerRef = useRef(null);
  const isEditingLocallyRef = useRef(false);
  const edgeTypeInputRef = useRef(null);
  const nodeTitleInputRef = useRef(null);
  const activeQuestionPosRef = useRef(null);

  // Dữ liệu mô phỏng lực vật lý chạy 60fps tách khỏi React state để tránh ghi localStorage liên tục
  const simMapIdRef = useRef('');
  const simNodesRef = useRef([]);
  const simEdgesRef = useRef([]);
  const simAlphaRef = useRef(0);
  const rafIdRef = useRef(0);
  const draggingNodeIdRef = useRef('');

  // Trạng thái thao tác chuột / cảm ứng (kéo nền, kéo nút, chụm 2 ngón zoom trên iPhone)
  const interactionRef = useRef({
    mode: 'idle', // 'idle' | 'pan' | 'dragNode' | 'pinch'
    pointerId: null,
    nodeId: '',
    startClientX: 0,
    startClientY: 0,
    startViewX: 0,
    startViewY: 0,
    moved: false,
    pinchStartDist: 0,
    pinchStartScale: 1,
    pinchStartViewX: 0,
    pinchStartViewY: 0,
    pinchMidClientX: 0,
    pinchMidClientY: 0,
  });
  const activePointersRef = useRef(new Map());

  const editorFolderSelectId = useId();
  const searchInputId = useId();
  const nodeTitleId = useId();
  const nodeLabelId = useId();
  const nodeNoteId = useId();
  const questionTextId = useId();
  const questionNoteId = useId();
  const edgeTypeId = useId();
  const edgeNoteId = useId();
  const mapRenameId = useId();
  const labelDatalistId = useId();
  const edgeDatalistId = useId();

  useEffect(() => {
    mapsRef.current = maps;
    saveStoredMindmaps(maps);
  }, [maps]);

  useEffect(() => {
    foldersRef.current = folders;
    saveStoredMindmapFolders(folders);
  }, [folders]);

  useEffect(() => {
    activeMapIdRef.current = activeMapId;
    saveLastRoute({ mindmapId: activeMapId, mindmapFolderId: activeFolderId });
  }, [activeMapId, activeFolderId]);

  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  useEffect(() => {
    svgSizeRef.current = svgSize;
  }, [svgSize]);

  useEffect(() => {
    if (initialMapId) {
      const target = mapsRef.current.find((m) => m.id === initialMapId);
      if (target) {
        setActiveMapId(target.id);
        setActiveFolderId(target.folderId || '');
        setSelection(null);
        setConnectFromId('');
        setActiveLabelFilter('');
      }
    }
  }, [initialMapId]);

  const prevResetSignalRef = useRef(resetSignal);
  useEffect(() => {
    if (resetSignal !== prevResetSignalRef.current) {
      prevResetSignalRef.current = resetSignal;
      setActiveMapId('');
      setSelection(null);
      setConfirmDeleteMapId('');
    }
  }, [resetSignal]);

  const activeMap = useMemo(
    () => (activeMapId ? maps.find((m) => m.id === activeMapId) || null : null),
    [maps, activeMapId],
  );

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  // Căn giữa toàn bộ đồ thị vừa khít khung nhìn (Fit to view)
  const fitGraphToView = useCallback((targetNodes, explicitSize = null) => {
    const baseList = targetNodes ?? simNodesRef.current;
    const qPos = targetNodes ? null : activeQuestionPosRef.current;
    const list = qPos && Array.isArray(baseList) ? [...baseList, qPos] : baseList;
    if (!list || list.length === 0) {
      setViewport({ x: 0, y: 0, scale: 1 });
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of list) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }

    // Chừa đủ khoảng đệm xung quanh để thẻ Question và các nút không bị che bởi nút "+ Nút" / thanh zoom
    const paddingX = Math.max(NODE_RADIUS, QUESTION_PILL_W / 2) + 38;
    const paddingY = NODE_RADIUS + 56;
    const graphW = Math.max(120, maxX - minX + paddingX * 2);
    const graphH = Math.max(120, maxY - minY + paddingY * 2);
    const { width, height } = explicitSize || svgSizeRef.current;

    const scale = clamp(Math.min(width / graphW, height / graphH), 0.3, 1.18);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    setViewport({
      x: -centerX * scale,
      y: -centerY * scale,
      scale,
    });
  }, []);

  // Theo dõi kích thước khung SVG thực tế; tự căn vừa khung khi mở đồ thị hoặc đổi kích thước màn hình
  useEffect(() => {
    if (!activeMap?.id) {
      lastSvgWidthRef.current = 0;
      simMapIdRef.current = '';
      if (rafIdRef.current) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      return undefined;
    }

    const svgEl = svgRef.current;
    if (!svgEl || typeof ResizeObserver === 'undefined') return undefined;

    const updateSize = () => {
      const rect = svgEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextSize = { width: rect.width, height: rect.height };
        svgSizeRef.current = nextSize;
        setSvgSize(nextSize);

        const prevW = lastSvgWidthRef.current;
        if (prevW === 0 || Math.abs(rect.width - prevW) > 24) {
          lastSvgWidthRef.current = rect.width;
          const active = mapsRef.current.find((m) => m.id === activeMapIdRef.current);
          const list = simNodesRef.current.length > 0 ? simNodesRef.current : active?.nodes || [];
          fitGraphToView(list, nextSize);
        }
      }
    };
    updateSize();

    const observer = new ResizeObserver(updateSize);
    observer.observe(svgEl);
    return () => observer.disconnect();
  }, [activeMap?.id, fitGraphToView]);

  // Đẩy bản lưu lên Cloudflare D1 (debounce 900ms giống Tài liệu)
  const scheduleCloudSave = useCallback((mapToSave) => {
    const pin = loadSavedPin();
    if (!pin) {
      setSaveState('local');
      isEditingLocallyRef.current = false;
      return;
    }

    setSaveState('saving');
    if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);

    autosaveTimerRef.current = window.setTimeout(async () => {
      try {
        await saveCloudMindmap(pin, mapToSave);
        setSaveState('synced');
      } catch {
        setSaveState('error');
      } finally {
        isEditingLocallyRef.current = false;
      }
    }, AUTOSAVE_DELAY_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      if (rafIdRef.current) window.cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  // Đồng bộ Mindmap & Thư mục từ Cloudflare D1 khi mở tab hoặc quay lại tab
  const syncMapsFromCloud = useCallback(async () => {
    const pin = loadSavedPin();
    if (!pin) {
      setSaveState('local');
      return;
    }

    try {
      const res = await fetchCloudMindmaps(pin);
      const cloudMaps = Array.isArray(res.mindmaps) ? res.mindmaps : [];
      const cloudFolders = Array.isArray(res.folders) ? res.folders : [];

      // 1. Hợp nhất thư mục môn học
      const localFolders = foldersRef.current;
      const mergedFolders = mergeMindmapFoldersByTimestamp(localFolders, cloudFolders);
      const cloudFolderById = new Map(cloudFolders.map((f) => [f.id, f]));
      const foldersToPush = mergedFolders.filter((f) => {
        const c = cloudFolderById.get(f.id);
        return !c || (f.updatedAt || 0) > (c.updatedAt || 0);
      });
      if (foldersToPush.length > 0) {
        await saveCloudMindmapFoldersBatch(pin, foldersToPush);
      }
      if (mergedFolders.length > 0 || cloudFolders.length > 0) {
        setFolders(mergedFolders);
      }

      // 2. Hợp nhất sơ đồ Mindmap
      const localMaps = mapsRef.current;
      if (cloudMaps.length === 0) {
        const nonEmptyLocal = localMaps.filter(
          (m) => m.nodes.length > 0 || m.name !== 'Sơ đồ mới',
        );
        if (nonEmptyLocal.length > 0) {
          await saveCloudMindmapsBatch(pin, nonEmptyLocal);
        }
        setSaveState('synced');
        return;
      }

      const meaningfulLocal = localMaps.filter(
        (m) => m.nodes.length > 0 || cloudMaps.some((c) => c.id === m.id),
      );
      const merged = mergeMindmapsByTimestamp(meaningfulLocal, cloudMaps);
      setMaps(merged);
      if (activeMapIdRef.current && !merged.some((m) => m.id === activeMapIdRef.current)) {
        setActiveMapId('');
      }
      setSaveState('synced');
    } catch {
      setSaveState('error');
    }
  }, []);

  useEffect(() => {
    syncMapsFromCloud();
  }, [syncMapsFromCloud]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !isEditingLocallyRef.current) {
        syncMapsFromCloud();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [syncMapsFromCloud]);

  // Hàm cập nhật sơ đồ đang mở + kích hoạt lưu Cloud
  const mutateActiveMap = useCallback(
    (updater, { skipCloud = false } = {}) => {
      isEditingLocallyRef.current = true;
      let savedSnapshot = null;

      setMaps((prev) =>
        prev.map((m) => {
          if (m.id !== activeMapIdRef.current) return m;
          const next = updater(m);
          if (!next) return m;
          savedSnapshot = { ...next, updatedAt: Date.now() };
          return savedSnapshot;
        }),
      );

      if (!skipCloud && savedSnapshot) {
        scheduleCloudSave(savedSnapshot);
      } else {
        isEditingLocallyRef.current = false;
      }
    },
    [scheduleCloudSave],
  );

  // Ghi tọa độ mô phỏng cuối cùng về state chính khi lực vật lý đứng yên hoặc vừa thả chuột
  const commitSimPositions = useCallback(
    (pinnedOverrideId = '') => {
      const posById = new Map(
        simNodesRef.current.map((n) => [
          n.id,
          { x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10, pinned: n.pinned },
        ]),
      );
      if (posById.size === 0) return;

      mutateActiveMap((m) => {
        let changed = false;
        const nextNodes = m.nodes.map((node) => {
          const p = posById.get(node.id);
          if (!p) return node;
          const nextPinned = node.id === pinnedOverrideId ? true : p.pinned;
          if (
            Math.abs(node.x - p.x) >= 0.5 ||
            Math.abs(node.y - p.y) >= 0.5 ||
            node.pinned !== nextPinned
          ) {
            changed = true;
            return { ...node, x: p.x, y: p.y, pinned: nextPinned };
          }
          return node;
        });
        return changed ? { ...m, nodes: nextNodes } : null;
      });
    },
    [mutateActiveMap],
  );

  // Khởi động vòng lặp lực vật lý (tự dừng khi nguội để 0% CPU lúc đứng yên)
  const wakeSimulation = useCallback(
    (energy = 0.65) => {
      simAlphaRef.current = Math.max(simAlphaRef.current, energy);

      if (prefersReducedMotion()) {
        for (let i = 0; i < 65; i += 1) {
          stepForceSimulation(simNodesRef.current, simEdgesRef.current, {
            alpha: simAlphaRef.current,
            draggingId: draggingNodeIdRef.current,
          });
          simAlphaRef.current *= 0.94;
        }
        simAlphaRef.current = 0;
        setSimTick((t) => t + 1);
        if (!draggingNodeIdRef.current) {
          commitSimPositions();
          if (autoFitAfterSimRef.current) {
            autoFitAfterSimRef.current = false;
            fitGraphToView();
          }
        }
        return;
      }

      if (rafIdRef.current) return;

      const tick = () => {
        stepForceSimulation(simNodesRef.current, simEdgesRef.current, {
          alpha: simAlphaRef.current,
          draggingId: draggingNodeIdRef.current,
        });

        // Khi đang giữ kéo nút -> giữ mức năng lượng nhẹ để nút xung quanh nhún theo mượt mà
        if (draggingNodeIdRef.current) {
          simAlphaRef.current = Math.max(0.28, simAlphaRef.current * 0.97);
        } else {
          simAlphaRef.current *= 0.955;
        }

        setSimTick((t) => (t + 1) % 100_000);

        if (simAlphaRef.current > 0.015 || draggingNodeIdRef.current) {
          rafIdRef.current = window.requestAnimationFrame(tick);
        } else {
          rafIdRef.current = 0;
          simAlphaRef.current = 0;
          commitSimPositions();
          if (autoFitAfterSimRef.current) {
            autoFitAfterSimRef.current = false;
            fitGraphToView();
          }
        }
      };

      rafIdRef.current = window.requestAnimationFrame(tick);
    },
    [commitSimPositions, fitGraphToView],
  );

  // Đồng bộ danh sách nút/cạnh của sơ đồ đang mở vào bộ mô phỏng lực
  useEffect(() => {
    if (!activeMap) return;

    const switchedMap = simMapIdRef.current !== activeMap.id;
    simMapIdRef.current = activeMap.id;

    if (switchedMap) {
      // Chuyển sơ đồ -> dừng lực cũ, nạp đúng tọa độ đã lưu để không làm xô lệch bố cục của người dùng
      if (rafIdRef.current) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      simAlphaRef.current = 0;
      draggingNodeIdRef.current = '';
      simNodesRef.current = activeMap.nodes.map((node) => ({
        id: node.id,
        x: node.x,
        y: node.y,
        vx: 0,
        vy: 0,
        pinned: node.pinned,
      }));
      simEdgesRef.current = activeMap.edges;
      setSimTick((t) => (t + 1) % 100_000);
      return;
    }

    const prevMap = new Map(simNodesRef.current.map((n) => [n.id, n]));
    let topologyChanged = simNodesRef.current.length !== activeMap.nodes.length;

    const nextSimNodes = activeMap.nodes.map((node) => {
      const existing = prevMap.get(node.id);
      if (existing) {
        existing.pinned = node.pinned;
        if (!rafIdRef.current && draggingNodeIdRef.current !== node.id) {
          existing.x = node.x;
          existing.y = node.y;
        }
        return existing;
      }
      topologyChanged = true;
      return {
        id: node.id,
        x: node.x,
        y: node.y,
        vx: 0,
        vy: 0,
        pinned: node.pinned,
      };
    });

    if (simEdgesRef.current.length !== activeMap.edges.length) {
      topologyChanged = true;
    }

    simNodesRef.current = nextSimNodes;
    simEdgesRef.current = activeMap.edges;
    setSimTick((t) => (t + 1) % 100_000);

    if (topologyChanged && nextSimNodes.length > 1) {
      wakeSimulation(0.6);
    }
  }, [activeMap?.id, activeMap?.nodes, activeMap?.edges, wakeSimulation]);

  // Tự căn giữa khi chuyển sang sơ đồ khác
  useEffect(() => {
    if (!activeMap) return;
    fitGraphToView(activeMap.nodes);
    setConfirmDeleteMapId('');
    setConnectFromId('');
    setActiveLabelFilter('');
    setActiveProgressFilter(null);
    setActiveQuestionId('');
    setPickQuestionId('');
    setDraggingQuestionPos(null);
    setQuestionDialog(null);
    setNoteModalOpen(false);
    setSearchQuery('');
    setSelection(null);
    setNavTrail([]);
  }, [activeMap?.id, fitGraphToView]);

  // Đổi tọa độ màn hình (clientX, clientY) -> tọa độ thế giới SVG (worldX, worldY)
  const clientToWorld = useCallback((clientX, clientY) => {
    const svgEl = svgRef.current;
    if (!svgEl) return { x: 0, y: 0 };
    const rect = svgEl.getBoundingClientRect();
    const { x: vx, y: vy, scale } = viewportRef.current;
    const cx = clientX - rect.left - rect.width / 2;
    const cy = clientY - rect.top - rect.height / 2;
    return {
      x: (cx - vx) / scale,
      y: (cy - vy) / scale,
    };
  }, []);

  // Cuộn chuột phóng to / thu nhỏ đúng vị trí con trỏ (non-passive để chặn cuộn trang khi trỏ trên canvas)
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return undefined;

    const onWheel = (e) => {
      e.preventDefault();
      const rect = svgEl.getBoundingClientRect();
      const pointerX = e.clientX - rect.left - rect.width / 2;
      const pointerY = e.clientY - rect.top - rect.height / 2;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;

      setViewport((prev) => {
        const nextScale = clamp(prev.scale * factor, MIN_ZOOM, MAX_ZOOM);
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: pointerX - (pointerX - prev.x) * ratio,
          y: pointerY - (pointerY - prev.y) * ratio,
        };
      });
    };

    svgEl.addEventListener('wheel', onWheel, { passive: false });
    return () => svgEl.removeEventListener('wheel', onWheel);
  }, []);

  // Tọa độ render hiện thời (ưu tiên tọa độ đang chạy lực ở simNodesRef)
  const positionMap = useMemo(() => {
    const map = new Map();
    if (activeMap) {
      for (const n of activeMap.nodes) {
        map.set(n.id, { x: n.x, y: n.y, pinned: n.pinned });
      }
    }
    for (const s of simNodesRef.current) {
      if (map.has(s.id)) {
        map.set(s.id, { x: s.x, y: s.y, pinned: s.pinned });
      }
    }
    return map;
  }, [activeMap, simTick]);

  const edgeGeometries = useMemo(
    () => (activeMap ? computeEdgeGeometries(activeMap.edges, positionMap) : new Map()),
    [activeMap, positionMap],
  );

  // Tập nhãn & màu nhãn tự sinh từ dữ liệu người dùng (không đoán mò hay gán cứng)
  const labelStats = useMemo(() => {
    if (!activeMap) return [];
    const byLabel = new Map();
    for (const n of activeMap.nodes) {
      const cleanLabel = String(n.label || '').trim();
      if (!cleanLabel) continue;
      const entry = byLabel.get(cleanLabel);
      if (entry) {
        entry.count += 1;
      } else {
        byLabel.set(cleanLabel, { label: cleanLabel, color: n.color, count: 1 });
      }
    }
    return Array.from(byLabel.values()).sort((a, b) => b.count - a.count);
  }, [activeMap]);

  // Tập tên quan hệ đã dùng trong sơ đồ để gợi ý lại khi tạo quan hệ mới
  const existingEdgeTypes = useMemo(() => {
    if (!activeMap) return [];
    const set = new Set();
    for (const e of activeMap.edges) {
      if (e.type) set.add(e.type);
    }
    return Array.from(set);
  }, [activeMap]);

  const selectedNode = useMemo(() => {
    if (!activeMap || selection?.kind !== 'node') return null;
    return activeMap.nodes.find((n) => n.id === selection.id) || null;
  }, [activeMap, selection]);

  const selectedEdge = useMemo(() => {
    if (!activeMap || selection?.kind !== 'edge') return null;
    return activeMap.edges.find((e) => e.id === selection.id) || null;
  }, [activeMap, selection]);

  const nodesById = useMemo(() => {
    const map = new Map();
    if (activeMap) {
      for (const n of activeMap.nodes) map.set(n.id, n);
    }
    return map;
  }, [activeMap]);

  // Danh sách nút rút gọn để hỗ trợ gõ [[Tên nút]] & bấm reference nhảy thẳng tới nút trong ghi chú
  const mapNodeRefs = useMemo(
    () =>
      (activeMap?.nodes || []).map((n) => ({
        id: n.id,
        title: n.title,
        color: n.color,
      })),
    [activeMap?.nodes],
  );

  const clearSelection = useCallback(() => {
    setSelection(null);
    setNavTrail([]);
  }, []);

  const selectQuestionRoot = useCallback((questionId) => {
    if (!questionId) return;
    setSelection({ kind: 'question', id: questionId });
    setNavTrail([{ kind: 'question', id: questionId }]);
  }, []);

  const selectNodeInTrail = useCallback(
    (nodeId, { reset = false } = {}) => {
      if (!nodeId) return;
      setSelection({ kind: 'node', id: nodeId });
      setNavTrail((prev) => {
        if (reset) return [{ kind: 'node', id: nodeId }];
        const last = prev[prev.length - 1];
        if (last?.kind === 'node' && last.id === nodeId) return prev;
        // Nếu quay lại nút đã đi qua -> cắt gọn về đúng vị trí đó (tránh vòng lặp A -> B -> A)
        const existingIdx = prev.findIndex((item) => item.kind === 'node' && item.id === nodeId);
        if (existingIdx >= 0) return prev.slice(0, existingIdx + 1);
        const base =
          prev.length === 0 && activeQuestionId
            ? [{ kind: 'question', id: activeQuestionId }]
            : prev;
        const next = [...base, { kind: 'node', id: nodeId }];
        if (next.length > 10) {
          return next[0]?.kind === 'question'
            ? [next[0], ...next.slice(-9)]
            : next.slice(-10);
        }
        return next;
      });
    },
    [activeQuestionId],
  );

  const handleNavigateNodeRef = useCallback(
    ({ id = '', title = '' } = {}) => {
      if (!activeMap) return;
      let target = id ? nodesById.get(id) || null : null;
      if (!target && title) {
        const key = String(title).trim().toLowerCase();
        target =
          activeMap.nodes.find((n) => String(n.title || '').trim().toLowerCase() === key) || null;
      }
      if (!target) return;
      setPickQuestionId('');
      setConnectFromId('');
      setConnectCursor(null);
      selectNodeInTrail(target.id);
    },
    [activeMap, nodesById, selectNodeInTrail],
  );

  // Đếm số nút theo từng mức tiến độ 0..4 để hiển thị thanh tiến độ tổng quan
  const progressStats = useMemo(() => {
    const counts = PROGRESS_LEVELS.map(() => 0);
    if (activeMap) {
      for (const n of activeMap.nodes) {
        counts[normalizeProgress(n.progress)] += 1;
      }
    }
    return PROGRESS_LEVELS.map((meta, idx) => ({
      ...meta,
      count: counts[idx],
    }));
  }, [activeMap]);

  const mapQuestions = useMemo(
    () => (Array.isArray(activeMap?.questions) ? activeMap.questions : []),
    [activeMap],
  );

  const activeQuestion = useMemo(
    () => (activeQuestionId ? mapQuestions.find((q) => q.id === activeQuestionId) || null : null),
    [mapQuestions, activeQuestionId],
  );

  const selectedQuestion = useMemo(() => {
    if (!activeQuestion || selection?.kind !== 'question') return null;
    return activeQuestion.id === selection.id ? activeQuestion : null;
  }, [activeQuestion, selection]);

  // Lọc ngăn xếp đường đi theo dữ liệu thật (tránh rác nếu nút/câu hỏi bị xóa giữa chừng)
  const resolvedNavTrail = useMemo(() => {
    if (!activeMap || navTrail.length === 0) return [];
    const qById = new Map(mapQuestions.map((q) => [q.id, q]));
    const out = [];
    for (const step of navTrail) {
      let item = null;
      if (step.kind === 'question') {
        const q = qById.get(step.id);
        if (q) {
          item = {
            kind: 'question',
            id: q.id,
            label: 'Câu hỏi',
            fullText: q.text || 'Câu hỏi',
          };
        }
      } else if (step.kind === 'node') {
        const n = nodesById.get(step.id);
        if (n) {
          item = {
            kind: 'node',
            id: n.id,
            label: n.title || 'Chưa đặt tên',
            fullText: n.title || 'Chưa đặt tên',
          };
        }
      }
      if (!item) continue;
      const prev = out[out.length - 1];
      if (prev && prev.kind === item.kind && prev.id === item.id) continue;
      out.push(item);
    }
    return out;
  }, [activeMap, navTrail, mapQuestions, nodesById]);

  const prevTrailStep = useMemo(() => {
    if (resolvedNavTrail.length === 0) return null;
    if (selection?.kind === 'edge') {
      return resolvedNavTrail[resolvedNavTrail.length - 1] || null;
    }
    if (resolvedNavTrail.length < 2) return null;
    return resolvedNavTrail[resolvedNavTrail.length - 2] || null;
  }, [resolvedNavTrail, selection?.kind]);

  const handleNavTrailIndex = useCallback(
    (idx) => {
      const target = resolvedNavTrail[idx];
      if (!target) return;
      setPickQuestionId('');
      setConnectFromId('');
      setConnectCursor(null);
      setNavTrail(resolvedNavTrail.slice(0, idx + 1).map(({ kind, id }) => ({ kind, id })));
      if (target.kind === 'question') {
        setActiveQuestionId(target.id);
        setSelection({ kind: 'question', id: target.id });
      } else {
        setSelection({ kind: 'node', id: target.id });
      }
    },
    [resolvedNavTrail],
  );

  const handleNavBack = useCallback(() => {
    if (resolvedNavTrail.length === 0) return;
    if (selection?.kind === 'edge') {
      handleNavTrailIndex(resolvedNavTrail.length - 1);
      return;
    }
    if (resolvedNavTrail.length < 2) return;
    handleNavTrailIndex(resolvedNavTrail.length - 2);
  }, [resolvedNavTrail, selection?.kind, handleNavTrailIndex]);

  // Tọa độ hiển thị của thẻ Question màu vàng (chỉ tính khi câu hỏi đang bật)
  const activeQuestionPos = useMemo(() => {
    if (!activeQuestion) return null;
    if (draggingQuestionPos && draggingQuestionPos.id === activeQuestion.id) {
      return { x: draggingQuestionPos.x, y: draggingQuestionPos.y };
    }
    return computeQuestionNodePosition(activeQuestion, positionMap, activeMap?.edges || []);
  }, [activeQuestion, draggingQuestionPos, positionMap, activeMap?.edges]);

  useEffect(() => {
    activeQuestionPosRef.current = activeQuestionPos;
  }, [activeQuestionPos]);

  const selectedQuestionNodes = useMemo(() => {
    if (!selectedQuestion) return [];
    return (Array.isArray(selectedQuestion.nodeIds) ? selectedQuestion.nodeIds : [])
      .map((nid) => nodesById.get(nid))
      .filter(Boolean);
  }, [selectedQuestion, nodesById]);

  const pickQuestion = useMemo(
    () => (pickQuestionId ? mapQuestions.find((q) => q.id === pickQuestionId) || null : null),
    [mapQuestions, pickQuestionId],
  );

  const activeQuestionNodeSet = useMemo(
    () => (activeQuestion ? new Set(activeQuestion.nodeIds || []) : null),
    [activeQuestion],
  );

  // Lọc thuần theo Nhãn, Tiến độ hoặc ô Tìm kiếm (chỉ dùng khi chưa chọn F0)
  const filterMatchedNodeIds = useMemo(() => {
    if (!activeMap) return null;
    const q = normalizeText(searchQuery);
    if (!activeLabelFilter && activeProgressFilter === null && !q) {
      return null;
    }

    const matched = new Set();
    for (const n of activeMap.nodes) {
      const matchLabel = !activeLabelFilter || String(n.label || '').trim() === activeLabelFilter;
      const matchProgress =
        activeProgressFilter === null || normalizeProgress(n.progress) === activeProgressFilter;
      const matchSearch =
        !q ||
        normalizeText(n.title).includes(q) ||
        normalizeText(n.label).includes(q) ||
        normalizeText(n.note).includes(q);
      if (matchLabel && matchProgress && matchSearch) matched.add(n.id);
    }
    return matched;
  }, [activeMap, activeLabelFilter, activeProgressFilter, searchQuery]);

  // 1 quy tắc hiển thị duy nhất: chọn F0 -> chỉ hiện rõ F0 + F1 (2 chiều nối trực tiếp) & dây nối giữa chúng; phần còn lại mờ ~12%
  const f0Visibility = useMemo(() => {
    if (!activeMap || connectFromId) return null;

    if (pickQuestion) {
      return {
        nodeIds: null,
        edgeIds: new Set(),
        showQuestion: true,
        questionEdgeTargets: new Set(pickQuestion.nodeIds || []),
      };
    }

    if (selectedQuestion) {
      const f1 = new Set(selectedQuestion.nodeIds || []);
      return {
        nodeIds: f1,
        edgeIds: new Set(),
        showQuestion: true,
        questionEdgeTargets: f1,
      };
    }

    if (selectedNode) {
      const visibleNodes = new Set([selectedNode.id]);
      const visibleEdges = new Set();
      for (const e of activeMap.edges) {
        if (e.source === selectedNode.id || e.target === selectedNode.id) {
          visibleEdges.add(e.id);
          visibleNodes.add(e.source);
          visibleNodes.add(e.target);
        }
      }
      const linkedToActiveQ = Boolean(
        activeQuestion && (activeQuestion.nodeIds || []).includes(selectedNode.id),
      );
      return {
        nodeIds: visibleNodes,
        edgeIds: visibleEdges,
        showQuestion: linkedToActiveQ,
        questionEdgeTargets: linkedToActiveQ ? new Set([selectedNode.id]) : new Set(),
      };
    }

    if (selectedEdge) {
      return {
        nodeIds: new Set([selectedEdge.source, selectedEdge.target]),
        edgeIds: new Set([selectedEdge.id]),
        showQuestion: false,
        questionEdgeTargets: new Set(),
      };
    }

    return null;
  }, [
    activeMap,
    connectFromId,
    pickQuestion,
    selectedQuestion,
    selectedNode,
    selectedEdge,
    activeQuestion,
  ]);

  // --- Các hành động CRUD thư mục, sơ đồ, nút, cạnh ---

  function handleOpenMap(mapId) {
    const target = maps.find((m) => m.id === mapId);
    if (!target) return;
    setActiveMapId(target.id);
    if (target.folderId && folderById.has(target.folderId)) {
      setActiveFolderId(target.folderId);
    }
  }

  function handleBackToLibrary() {
    setActiveMapId('');
    clearSelection();
    setConfirmDeleteMapId('');
    setConnectFromId('');
    setActiveQuestionId('');
    setPickQuestionId('');
    setDraggingQuestionPos(null);
    setQuestionDialog(null);
    setNoteModalOpen(false);
  }

  // Bật / tắt Câu hỏi: khi bật thì hiện thẻ Question màu vàng, mở lời giải bên phải và căn gọn cụm câu hỏi
  function handleActivateQuestion(questionId) {
    setPickQuestionId('');
    setDraggingQuestionPos(null);

    if (!questionId || activeQuestionId === questionId) {
      setActiveQuestionId('');
      setNavTrail((prev) => prev.filter((item) => item.kind !== 'question'));
      setSelection((prev) => {
        if (prev?.kind === 'question') {
          setNoteModalOpen(false);
          return null;
        }
        return prev;
      });
      const fullNodes = simNodesRef.current.length > 0 ? simNodesRef.current : activeMap?.nodes || [];
      if (fullNodes.length > 0) fitGraphToView(fullNodes);
      return;
    }

    const targetQ = mapQuestions.find((q) => q.id === questionId);
    setActiveQuestionId(questionId);
    setConnectFromId('');
    setConnectCursor(null);
    selectQuestionRoot(questionId);

    if (targetQ) {
      const qPos = computeQuestionNodePosition(targetQ, positionMap, activeMap?.edges || []);
      const linkedPts = (Array.isArray(targetQ.nodeIds) ? targetQ.nodeIds : [])
        .map((nid) => positionMap.get(nid))
        .filter(Boolean);
      const fallbackPts = simNodesRef.current.length > 0 ? simNodesRef.current : activeMap?.nodes || [];
      const focusPts = linkedPts.length > 0 ? linkedPts : fallbackPts;
      if (qPos) {
        fitGraphToView([...focusPts, qPos]);
      }
    }
  }

  function handleUpdateQuestion(questionId, patch) {
    if (!questionId) return;
    mutateActiveMap((m) => ({
      ...m,
      questions: (Array.isArray(m.questions) ? m.questions : []).map((q) =>
        q.id === questionId ? { ...q, ...patch } : q,
      ),
    }));
  }

  function handleSaveQuestion({ id = '', text, nodeIds = [], pickOnGraph = false }) {
    const cleanText = String(text || '').trim().slice(0, 240);
    if (!cleanText) return;
    const targetId = id || createGraphId('q');
    let savedQuestion = null;

    mutateActiveMap((m) => {
      const validIds = new Set(m.nodes.map((n) => n.id));
      const cleanNodeIds = Array.from(new Set(nodeIds.filter((nid) => validIds.has(nid))));
      const prevList = Array.isArray(m.questions) ? m.questions : [];
      const exists = prevList.some((q) => q.id === targetId);
      const nextQuestions = exists
        ? prevList.map((q) => {
            if (q.id !== targetId) return q;
            savedQuestion = { ...q, text: cleanText, nodeIds: cleanNodeIds };
            return savedQuestion;
          })
        : [
            ...prevList,
            (savedQuestion = {
              id: targetId,
              text: cleanText,
              nodeIds: cleanNodeIds,
              note: '',
              noteImages: [],
              x: null,
              y: null,
            }),
          ];
      return { ...m, questions: nextQuestions };
    });

    setQuestionDialog(null);
    setActiveQuestionId(targetId);
    setDraggingQuestionPos(null);
    if (pickOnGraph) {
      setPickQuestionId(targetId);
      setConnectFromId('');
      setConnectCursor(null);
      clearSelection();
    } else {
      setPickQuestionId('');
      selectQuestionRoot(targetId);
      const effectiveQ = savedQuestion || { id: targetId, text: cleanText, nodeIds, x: null, y: null };
      const qPos = computeQuestionNodePosition(effectiveQ, positionMap, activeMap?.edges || []);
      const linkedPts = (Array.isArray(effectiveQ.nodeIds) ? effectiveQ.nodeIds : [])
        .map((nid) => positionMap.get(nid))
        .filter(Boolean);
      const fallbackPts = simNodesRef.current.length > 0 ? simNodesRef.current : activeMap?.nodes || [];
      const focusPts = linkedPts.length > 0 ? linkedPts : fallbackPts;
      if (qPos) {
        fitGraphToView([...focusPts, qPos]);
      }
    }
  }

  function handleDeleteQuestion(questionId) {
    if (!questionId) return;
    const victim = mapsRef.current
      .find((m) => m.id === activeMapIdRef.current)
      ?.questions?.find((q) => q.id === questionId);

    mutateActiveMap((m) => ({
      ...m,
      questions: (Array.isArray(m.questions) ? m.questions : []).filter(
        (q) => q.id !== questionId,
      ),
    }));

    if (victim && Array.isArray(victim.noteImages) && victim.noteImages.length > 0) {
      const otherMaps = mapsRef.current.map((m) =>
        m.id === activeMapIdRef.current
          ? {
              ...m,
              questions: (Array.isArray(m.questions) ? m.questions : []).filter(
                (q) => q.id !== questionId,
              ),
            }
          : m,
      );
      const stillUsed = collectUsedMediaIds(otherMaps);
      for (const mediaId of victim.noteImages) {
        if (!stillUsed.has(mediaId)) removeMedia(mediaId).catch(() => {});
      }
    }

    if (activeQuestionId === questionId) setActiveQuestionId('');
    if (pickQuestionId === questionId) setPickQuestionId('');
    if (draggingQuestionPos?.id === questionId) setDraggingQuestionPos(null);
    if (selection?.kind === 'question' && selection.id === questionId) {
      setSelection(null);
      setNoteModalOpen(false);
    }
  }

  function handleToggleNodeInQuestion(questionId, nodeId) {
    if (!questionId || !nodeId) return;
    mutateActiveMap((m) => ({
      ...m,
      questions: (Array.isArray(m.questions) ? m.questions : []).map((q) => {
        if (q.id !== questionId) return q;
        const list = Array.isArray(q.nodeIds) ? q.nodeIds : [];
        const has = list.includes(nodeId);
        return {
          ...q,
          nodeIds: has ? list.filter((id) => id !== nodeId) : [...list, nodeId],
        };
      }),
    }));
  }

  function handleStartPickForQuestion(questionId) {
    if (!questionId) return;
    setActiveQuestionId(questionId);
    setPickQuestionId(questionId);
    setConnectFromId('');
    setConnectCursor(null);
    setSelection(null);
  }

  function handleCreateMap({ name, folderId = '' }) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;

    const cleanFolderId = folderId && folderById.has(folderId) ? folderId : '';
    const newMap = createGraphMap(trimmed, { withInitialNode: true, folderId: cleanFolderId });
    setMaps((prev) => [newMap, ...prev]);
    setActiveFolderId(cleanFolderId);
    setActiveMapId(newMap.id);
    selectNodeInTrail(newMap.nodes[0].id, { reset: true });

    const pin = loadSavedPin();
    if (pin) {
      setSaveState('saving');
      saveCloudMindmap(pin, newMap)
        .then(() => setSaveState('synced'))
        .catch(() => setSaveState('error'));
    }
  }

  function handleMoveMap(mapId, nextFolderId) {
    const cleanFolderId = nextFolderId && folderById.has(nextFolderId) ? nextFolderId : '';
    let updatedMap = null;
    setMaps((prev) =>
      prev.map((m) => {
        if (m.id !== mapId) return m;
        updatedMap = { ...m, folderId: cleanFolderId, updatedAt: Date.now() };
        return updatedMap;
      }),
    );

    if (activeMapId === mapId) {
      setActiveFolderId(cleanFolderId);
    }

    const pin = loadSavedPin();
    if (pin && updatedMap) {
      setSaveState('saving');
      saveCloudMindmap(pin, updatedMap)
        .then(() => setSaveState('synced'))
        .catch(() => setSaveState('error'));
    }
  }

  function handleSaveFolder({ id = '', name, color }) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;

    let savedFolder = null;
    if (id) {
      setFolders((prev) =>
        prev
          .map((f) => {
            if (f.id !== id) return f;
            savedFolder = { ...f, name: trimmed, color, updatedAt: Date.now() };
            return savedFolder;
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'vi')),
      );
    } else {
      savedFolder = createMindmapFolder(trimmed, color);
      setFolders((prev) =>
        [...prev, savedFolder].sort((a, b) => a.name.localeCompare(b.name, 'vi')),
      );
    }

    const pin = loadSavedPin();
    if (pin && savedFolder) {
      setSaveState('saving');
      saveCloudMindmapFolder(pin, savedFolder)
        .then(() => setSaveState('synced'))
        .catch(() => setSaveState('error'));
    }
  }

  function handleDeleteFolder(folderId) {
    if (!folderId) return;
    setFolders((prev) => prev.filter((f) => f.id !== folderId));
    if (activeFolderId === folderId) setActiveFolderId('');

    // Đưa các sơ đồ trong thư mục vừa xóa về gốc (không xóa mất sơ đồ)
    const now = Date.now();
    setMaps((prev) =>
      prev.map((m) => (m.folderId === folderId ? { ...m, folderId: '', updatedAt: now } : m)),
    );

    const pin = loadSavedPin();
    if (pin) {
      setSaveState('saving');
      deleteCloudMindmapFolder(pin, folderId)
        .then(() => setSaveState('synced'))
        .catch(() => setSaveState('error'));
    }
  }

  function handleRequestDeleteMap() {
    if (!activeMap) return;
    const isEmpty = activeMap.nodes.length === 0;
    if (isEmpty) {
      executeDeleteMap(activeMap.id);
    } else {
      setConfirmDeleteMapId(activeMap.id);
    }
  }

  function executeDeleteMap(targetId) {
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    const remaining = maps.filter((m) => m.id !== targetId);
    const deletedMap = maps.find((m) => m.id === targetId);

    if (deletedMap) {
      const stillUsed = collectUsedMediaIds(remaining);
      const candidates = collectUsedMediaIds([deletedMap]);
      for (const mediaId of candidates) {
        if (!stillUsed.has(mediaId)) removeMedia(mediaId).catch(() => {});
      }
    }

    setMaps(remaining);
    if (activeMapId === targetId) {
      setActiveMapId('');
    }
    setSelection(null);
    setConfirmDeleteMapId('');

    const pin = loadSavedPin();
    if (pin) {
      deleteCloudMindmap(pin, targetId).catch(() => {});
    }
  }

  const handleAddNode = useCallback(
    ({ atWorld = null, connectFrom = '' } = {}) => {
      if (!activeMap) return;
      const newId = createGraphId('node');

      // Tính vị trí hợp lý: ngay điểm chỉ định, hoặc quanh nút nguồn, hoặc giữa khung nhìn
      let x = 0;
      let y = 0;
      if (atWorld) {
        x = Math.round(atWorld.x);
        y = Math.round(atWorld.y);
      } else if (connectFrom && positionMap.has(connectFrom)) {
        const origin = positionMap.get(connectFrom);
        const angle = (activeMap.nodes.length * 1.15) % (Math.PI * 2);
        x = Math.round(origin.x + Math.cos(angle) * 190);
        y = Math.round(origin.y + Math.sin(angle) * 190);
      } else {
        const { x: vx, y: vy, scale } = viewportRef.current;
        const jitter = ((activeMap.nodes.length % 5) - 2) * 28;
        x = Math.round(-vx / scale + jitter);
        y = Math.round(-vy / scale + jitter);
      }

      // Nếu đang lọc 1 nhãn -> tự gán nhãn & màu đó cho nút mới cho tiện
      const filterMatch = activeLabelFilter
        ? labelStats.find((item) => item.label === activeLabelFilter)
        : null;

      const newNode = {
        id: newId,
        title: 'Nút mới',
        label: filterMatch ? filterMatch.label : '',
        color: filterMatch ? filterMatch.color : DEFAULT_NODE_COLOR,
        progress: activeProgressFilter !== null ? activeProgressFilter : 0,
        note: '',
        imageId: '',
        noteImages: [],
        x,
        y,
        pinned: Boolean(atWorld),
      };

      const newEdge = connectFrom
        ? {
            id: createGraphId('edge'),
            source: connectFrom,
            target: newId,
            type: '',
            note: '',
          }
        : null;

      mutateActiveMap((m) => ({
        ...m,
        nodes: [...m.nodes, newNode],
        edges: newEdge ? [...m.edges, newEdge] : m.edges,
      }));

      setConnectFromId('');
      selectNodeInTrail(newId);

      window.setTimeout(() => {
        nodeTitleInputRef.current?.focus();
        nodeTitleInputRef.current?.select();
      }, 40);
    },
    [activeMap, activeLabelFilter, labelStats, mutateActiveMap, positionMap, selectNodeInTrail],
  );

  const handleCreateEdge = useCallback(
    (sourceId, targetId) => {
      if (!sourceId || !targetId) return;
      const newEdge = {
        id: createGraphId('edge'),
        source: sourceId,
        target: targetId,
        type: '',
        note: '',
      };

      mutateActiveMap((m) => ({
        ...m,
        edges: [...m.edges, newEdge],
      }));

      setConnectFromId('');
      setConnectCursor(null);
      setSelection({ kind: 'edge', id: newEdge.id });

      window.setTimeout(() => {
        edgeTypeInputRef.current?.focus();
      }, 40);
    },
    [mutateActiveMap],
  );

  function handleUpdateNode(nodeId, patch) {
    mutateActiveMap((m) => ({
      ...m,
      nodes: m.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
    }));
  }

  function handleApplyColorToLabel(label, color) {
    if (!label) return;
    mutateActiveMap((m) => ({
      ...m,
      nodes: m.nodes.map((n) => (n.label === label ? { ...n, color } : n)),
    }));
  }

  const handleDeleteNode = useCallback(
    (nodeId) => {
      const victim = mapsRef.current
        .find((m) => m.id === activeMapIdRef.current)
        ?.nodes.find((n) => n.id === nodeId);

      mutateActiveMap((m) => ({
        ...m,
        nodes: m.nodes.filter((n) => n.id !== nodeId),
        edges: m.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
        questions: (Array.isArray(m.questions) ? m.questions : []).map((q) => ({
          ...q,
          nodeIds: (Array.isArray(q.nodeIds) ? q.nodeIds : []).filter((id) => id !== nodeId),
        })),
      }));

      if (victim) {
        const candidateIds = [
          ...(victim.imageId ? [victim.imageId] : []),
          ...(Array.isArray(victim.noteImages) ? victim.noteImages : []),
        ];
        if (candidateIds.length > 0) {
          const otherMaps = mapsRef.current.map((m) =>
            m.id === activeMapIdRef.current
              ? { ...m, nodes: m.nodes.filter((n) => n.id !== nodeId) }
              : m,
          );
          const stillUsed = collectUsedMediaIds(otherMaps);
          for (const mediaId of candidateIds) {
            if (!stillUsed.has(mediaId)) removeMedia(mediaId).catch(() => {});
          }
        }
      }

      setSelection(null);
      if (connectFromId === nodeId) setConnectFromId('');
    },
    [connectFromId, mutateActiveMap],
  );

  // Tải lười ảnh đại diện nút (của sơ đồ đang mở) và ảnh nội dung (của nút hoặc Question đang chọn)
  const visibleMediaIdsKey = useMemo(() => {
    const ids = new Set();
    if (activeMap) {
      for (const n of activeMap.nodes) {
        if (n.imageId) ids.add(n.imageId);
      }
    }
    if (selectedNode && Array.isArray(selectedNode.noteImages)) {
      for (const id of selectedNode.noteImages) {
        if (id) ids.add(id);
      }
    }
    if (selectedQuestion && Array.isArray(selectedQuestion.noteImages)) {
      for (const id of selectedQuestion.noteImages) {
        if (id) ids.add(id);
      }
    }
    return Array.from(ids).sort().join('|');
  }, [activeMap, selectedNode, selectedQuestion]);

  useEffect(() => {
    if (!visibleMediaIdsKey) return undefined;
    const ids = visibleMediaIdsKey.split('|').filter(Boolean);
    let cancelled = false;

    for (const id of ids) {
      if (mediaUrls[id]) continue;
      resolveMediaUrl(id).then((url) => {
        if (cancelled || !url) return;
        setMediaUrls((prev) => (prev[id] === url ? prev : { ...prev, [id]: url }));
      });
    }

    return () => {
      cancelled = true;
    };
  }, [visibleMediaIdsKey]);

  // Mở Lightbox xem ảnh phóng to bằng native <dialog> + fallback click-outside cho Safari
  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!dialog) return undefined;

    if (lightboxImage) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }

    if (!lightboxImage || 'closedBy' in HTMLDialogElement.prototype) return undefined;

    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [lightboxImage]);

  useEffect(() => {
    setMediaError('');
  }, [selectedNode?.id, selectedQuestion?.id]);

  // Tải ảnh đại diện cho 1 nút (nén vuông 192x192px)
  async function handlePickNodeAvatar(file) {
    if (!file || !selectedNode) return;
    const targetNodeId = selectedNode.id;
    const prevImageId = selectedNode.imageId;

    setMediaBusy(true);
    setMediaError('');
    try {
      const saved = await saveMediaFile(file, { kind: 'node' });
      setMediaUrls((prev) => ({ ...prev, [saved.id]: saved.url }));
      handleUpdateNode(targetNodeId, { imageId: saved.id });

      if (prevImageId && prevImageId !== saved.id) {
        removeMedia(prevImageId).catch(() => {});
      }
    } catch (err) {
      setMediaError(err.message || 'Không thêm được ảnh nút.');
    } finally {
      setMediaBusy(false);
    }
  }

  function handleRemoveNodeAvatar(node) {
    if (!node?.imageId) return;
    const oldId = node.imageId;
    handleUpdateNode(node.id, { imageId: '' });
    removeMedia(oldId).catch(() => {});
  }

  // Thêm 1 hoặc nhiều ảnh vào Nội dung ghi chú của Nút hoặc Node Question (tối đa 12 ảnh)
  async function handleAddNoteImages(fileList) {
    const targetKind = selectedQuestion ? 'question' : selectedNode ? 'node' : '';
    const target = selectedQuestion || selectedNode;
    if (!target || !targetKind || !fileList || fileList.length === 0) return;

    const targetId = target.id;
    const existing = Array.isArray(target.noteImages) ? target.noteImages : [];
    const remainingSlots = MAX_NOTE_IMAGES - existing.length;
    if (remainingSlots <= 0) {
      setMediaError(`Tối đa ${MAX_NOTE_IMAGES} ảnh nội dung.`);
      return;
    }

    const imageFiles = Array.from(fileList)
      .filter((f) => f && String(f.type || '').startsWith('image/'))
      .slice(0, remainingSlots);
    if (imageFiles.length === 0) return;

    setMediaBusy(true);
    setMediaError('');
    const addedIds = [];
    const addedUrls = {};

    try {
      for (const file of imageFiles) {
        const saved = await saveMediaFile(file, { kind: 'note' });
        addedIds.push(saved.id);
        addedUrls[saved.id] = saved.url;
      }

      if (addedIds.length > 0) {
        setMediaUrls((prev) => ({ ...prev, ...addedUrls }));
        mutateActiveMap((m) =>
          targetKind === 'question'
            ? {
                ...m,
                questions: (Array.isArray(m.questions) ? m.questions : []).map((q) =>
                  q.id === targetId
                    ? {
                        ...q,
                        noteImages: [
                          ...(Array.isArray(q.noteImages) ? q.noteImages : []),
                          ...addedIds,
                        ].slice(0, MAX_NOTE_IMAGES),
                      }
                    : q,
                ),
              }
            : {
                ...m,
                nodes: m.nodes.map((n) =>
                  n.id === targetId
                    ? {
                        ...n,
                        noteImages: [
                          ...(Array.isArray(n.noteImages) ? n.noteImages : []),
                          ...addedIds,
                        ].slice(0, MAX_NOTE_IMAGES),
                      }
                    : n,
                ),
              },
        );
      }
    } catch (err) {
      setMediaError(err.message || 'Không thêm được ảnh nội dung.');
    } finally {
      setMediaBusy(false);
    }
  }

  function handleRemoveNoteImage(target, mediaId, targetKind = 'node') {
    if (!target || !mediaId) return;
    const nextList = (Array.isArray(target.noteImages) ? target.noteImages : []).filter(
      (id) => id !== mediaId,
    );
    if (targetKind === 'question') {
      handleUpdateQuestion(target.id, { noteImages: nextList });
    } else {
      handleUpdateNode(target.id, { noteImages: nextList });
    }
    removeMedia(mediaId).catch(() => {});
  }

  // Hỗ trợ dán trực tiếp ảnh (Ctrl + V) vào phần nội dung khi đang chọn Nút hoặc Question
  function handleInspectorPaste(e) {
    if (!selectedNode && !selectedQuestion) return;
    const items = Array.from(e.clipboardData?.items || []);
    const pastedImages = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (pastedImages.length > 0) {
      e.preventDefault();
      handleAddNoteImages(pastedImages);
    }
  }

  function handleUpdateEdge(edgeId, patch) {
    mutateActiveMap((m) => ({
      ...m,
      edges: m.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
    }));
  }

  function handleReverseEdge(edgeId) {
    mutateActiveMap((m) => ({
      ...m,
      edges: m.edges.map((e) =>
        e.id === edgeId ? { ...e, source: e.target, target: e.source } : e,
      ),
    }));
  }

  const handleDeleteEdge = useCallback(
    (edgeId) => {
      mutateActiveMap((m) => ({
        ...m,
        edges: m.edges.filter((e) => e.id !== edgeId),
      }));
      setSelection(null);
    },
    [mutateActiveMap],
  );

  function handleRenameActiveMap(value) {
    mutateActiveMap((m) => ({ ...m, name: value }));
  }

  // Nút "Tự sắp xếp": xếp lại tọa độ phân tầng / chữ S gọn gàng chống cắt chéo và căn vừa khung
  function handleAutoArrange() {
    if (!activeMap || activeMap.nodes.length === 0) return;
    if (rafIdRef.current) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
    }
    simAlphaRef.current = 0;

    const layoutPositions = computeReadableGraphLayout(activeMap.nodes, activeMap.edges);
    const nextNodes = activeMap.nodes.map((n) => {
      const pos = layoutPositions.get(n.id);
      return pos ? { ...n, x: pos.x, y: pos.y, pinned: false } : { ...n, pinned: false };
    });

    simNodesRef.current = nextNodes.map((n) => ({
      id: n.id,
      x: n.x,
      y: n.y,
      vx: 0,
      vy: 0,
      pinned: false,
    }));
    setDraggingQuestionPos(null);
    setSimTick((t) => (t + 1) % 100_000);
    mutateActiveMap((m) => ({
      ...m,
      nodes: nextNodes,
      questions: (Array.isArray(m.questions) ? m.questions : []).map((q) => ({
        ...q,
        x: null,
        y: null,
      })),
    }));
    if (activeQuestion) {
      const nextPosMap = new Map(nextNodes.map((n) => [n.id, { x: n.x, y: n.y }]));
      const nextQPos = computeQuestionNodePosition(
        { ...activeQuestion, x: null, y: null },
        nextPosMap,
        activeMap.edges,
      );
      fitGraphToView(nextQPos ? [...nextNodes, nextQPos] : nextNodes);
    } else {
      fitGraphToView(nextNodes);
    }
  }

  function handleToggleNodePin(node) {
    const nextPinned = !node.pinned;
    const simNode = simNodesRef.current.find((s) => s.id === node.id);
    if (simNode) simNode.pinned = nextPinned;
    handleUpdateNode(node.id, { pinned: nextPinned });
    if (!nextPinned) wakeSimulation(0.45);
  }

  // Phím tắt tiện trên Windows: Alt + ← lùi bước duyệt nút; Esc hủy nối / bỏ chọn; Delete xóa phần tử đang chọn
  useEffect(() => {
    const onKeyDown = (e) => {
      if (questionDialog) return;
      const activeEl = document.activeElement;
      const tag = activeEl?.tagName;
      const inInput =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(activeEl?.isContentEditable);
      if (e.altKey && e.key === 'ArrowLeft' && !inInput && prevTrailStep) {
        e.preventDefault();
        handleNavBack();
        return;
      }
      if (noteModalOpen) return;
      if (e.key === 'Escape') {
        if (pickQuestionId) {
          setPickQuestionId('');
        } else if (connectFromId) {
          setConnectFromId('');
          setConnectCursor(null);
        } else if (!inInput) {
          clearSelection();
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !inInput && selection) {
        e.preventDefault();
        if (selection.kind === 'node') handleDeleteNode(selection.id);
        else if (selection.kind === 'edge') handleDeleteEdge(selection.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    noteModalOpen,
    questionDialog,
    pickQuestionId,
    connectFromId,
    selection,
    prevTrailStep,
    handleNavBack,
    clearSelection,
    handleDeleteNode,
    handleDeleteEdge,
  ]);

  // --- Sự kiện chuột & cảm ứng trên SVG Canvas ---

  function handleSvgPointerDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Nếu chạm 2 ngón tay cùng lúc trên iPhone -> chuyển sang chế độ chụm phóng to / thu nhỏ (Pinch)
    if (activePointersRef.current.size === 2) {
      const [p1, p2] = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      draggingNodeIdRef.current = '';

      interactionRef.current = {
        ...interactionRef.current,
        mode: 'pinch',
        pinchStartDist: dist,
        pinchStartScale: viewportRef.current.scale,
        pinchStartViewX: viewportRef.current.x,
        pinchStartViewY: viewportRef.current.y,
        pinchMidClientX: midX,
        pinchMidClientY: midY,
      };
      return;
    }

    // Kéo nền trống để di chuyển khung nhìn (Pan)
    if (e.target === svgRef.current || e.target.dataset?.canvasBg === '1') {
      svgRef.current?.setPointerCapture?.(e.pointerId);
      interactionRef.current = {
        ...interactionRef.current,
        mode: 'pan',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewX: viewportRef.current.x,
        startViewY: viewportRef.current.y,
        moved: false,
      };
    }
  }

  function handleNodePointerDown(e, nodeId) {
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointersRef.current.size >= 2) return;

    svgRef.current?.setPointerCapture?.(e.pointerId);
    interactionRef.current = {
      ...interactionRef.current,
      mode: 'dragNode',
      pointerId: e.pointerId,
      nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
    };
  }

  function handleQuestionNodePointerDown(e, questionId) {
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointersRef.current.size >= 2) return;

    svgRef.current?.setPointerCapture?.(e.pointerId);
    interactionRef.current = {
      ...interactionRef.current,
      mode: 'dragQuestion',
      pointerId: e.pointerId,
      nodeId: questionId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
    };
  }

  function handleSvgPointerMove(e) {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Vẽ đường nối tạm theo con trỏ chuột khi đang chọn đích nối
    if (connectFromId && e.pointerType === 'mouse') {
      setConnectCursor(clientToWorld(e.clientX, e.clientY));
    }

    const inter = interactionRef.current;

    if (inter.mode === 'pinch' && activePointersRef.current.size === 2) {
      const [p1, p2] = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;

      const nextScale = clamp(
        inter.pinchStartScale * (dist / inter.pinchStartDist),
        MIN_ZOOM,
        MAX_ZOOM,
      );
      const ratio = nextScale / inter.pinchStartScale;
      const startRelX = inter.pinchMidClientX - rect.left - rect.width / 2;
      const startRelY = inter.pinchMidClientY - rect.top - rect.height / 2;
      const curRelX = midX - rect.left - rect.width / 2;
      const curRelY = midY - rect.top - rect.height / 2;

      setViewport({
        scale: nextScale,
        x: curRelX - (startRelX - inter.pinchStartViewX) * ratio,
        y: curRelY - (startRelY - inter.pinchStartViewY) * ratio,
      });
      return;
    }

    if (inter.pointerId !== e.pointerId) return;

    const dx = e.clientX - inter.startClientX;
    const dy = e.clientY - inter.startClientY;
    if (!inter.moved && Math.hypot(dx, dy) > 5) {
      inter.moved = true;
      if (inter.mode === 'dragNode') {
        draggingNodeIdRef.current = inter.nodeId;
        if (!connectFromId) {
          selectNodeInTrail(inter.nodeId);
        }
        wakeSimulation(0.35);
      }
    }

    if (!inter.moved) return;

    if (inter.mode === 'pan') {
      setViewport((prev) => ({
        ...prev,
        x: inter.startViewX + dx,
        y: inter.startViewY + dy,
      }));
    } else if (inter.mode === 'dragNode') {
      const world = clientToWorld(e.clientX, e.clientY);
      const simNode = simNodesRef.current.find((n) => n.id === inter.nodeId);
      if (simNode) {
        simNode.x = world.x;
        simNode.y = world.y;
        simNode.vx = 0;
        simNode.vy = 0;
        setSimTick((t) => (t + 1) % 100_000);
      }
    } else if (inter.mode === 'dragQuestion') {
      const world = clientToWorld(e.clientX, e.clientY);
      setDraggingQuestionPos({ id: inter.nodeId, x: world.x, y: world.y });
    }
  }

  function handleSvgPointerUp(e) {
    activePointersRef.current.delete(e.pointerId);
    if (svgRef.current?.hasPointerCapture?.(e.pointerId)) {
      svgRef.current.releasePointerCapture(e.pointerId);
    }
    const inter = interactionRef.current;

    if (inter.mode === 'pinch') {
      if (activePointersRef.current.size < 2) {
        inter.mode = 'idle';
      }
      return;
    }

    if (inter.pointerId !== e.pointerId) return;

    if (inter.mode === 'dragQuestion') {
      const qId = inter.nodeId;
      if (inter.moved) {
        const world = clientToWorld(e.clientX, e.clientY);
        handleUpdateQuestion(qId, {
          x: Math.round(world.x * 10) / 10,
          y: Math.round(world.y * 10) / 10,
        });
        setDraggingQuestionPos(null);
      } else {
        setPickQuestionId('');
        setConnectFromId('');
        setConnectCursor(null);
        selectQuestionRoot(qId);
      }
    } else if (inter.mode === 'dragNode') {
      const nodeId = inter.nodeId;
      if (inter.moved) {
        // Kéo thả xong -> ghim nút tại đúng vị trí vừa đặt (giống Neo4j Browser)
        const simNode = simNodesRef.current.find((n) => n.id === nodeId);
        if (simNode) simNode.pinned = true;
        draggingNodeIdRef.current = '';
        commitSimPositions(nodeId);
      } else {
        // Bấm chọn 1 chạm (không kéo)
        if (pickQuestionId) {
          handleToggleNodeInQuestion(pickQuestionId, nodeId);
        } else if (connectFromId) {
          handleCreateEdge(connectFromId, nodeId);
        } else {
          selectNodeInTrail(nodeId);
        }
      }
    } else if (inter.mode === 'pan' && !inter.moved) {
      if (connectFromId) {
        setConnectFromId('');
        setConnectCursor(null);
      } else if (!pickQuestionId) {
        clearSelection();
      }
    }

    inter.mode = 'idle';
    inter.pointerId = null;
    inter.nodeId = '';
  }

  function handleSvgDoubleClick(e) {
    if (e.target !== svgRef.current && e.target.dataset?.canvasBg !== '1') return;
    const world = clientToWorld(e.clientX, e.clientY);
    handleAddNode({ atWorld: world });
  }

  function handleEdgeClick(e, edgeId) {
    e.stopPropagation();
    setConnectFromId('');
    setConnectCursor(null);
    setSelection({ kind: 'edge', id: edgeId });
  }

  function handleZoomButton(factor) {
    setViewport((prev) => ({
      ...prev,
      scale: clamp(prev.scale * factor, MIN_ZOOM, MAX_ZOOM),
    }));
  }

  // Các cạnh liên kết với nút đang chọn để hiện nhanh trong bảng Chi tiết
  const selectedNodeEdges = useMemo(() => {
    if (!activeMap || !selectedNode) return [];
    return activeMap.edges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id,
    );
  }, [activeMap, selectedNode]);

  const connectSourcePos = connectFromId ? positionMap.get(connectFromId) : null;
  const connectSourceNode = connectFromId ? nodesById.get(connectFromId) : null;

  const saveLabel =
    saveState === 'saving'
      ? 'Đang lưu...'
      : saveState === 'synced'
        ? 'Đã lưu Cloud'
        : saveState === 'error'
          ? 'Lỗi đồng bộ'
          : 'Chỉ trên máy';

  const saveShortLabel =
    saveState === 'saving'
      ? 'Lưu...'
      : saveState === 'synced'
        ? 'Cloud'
        : saveState === 'error'
          ? 'Lỗi'
          : 'Máy';

  const hasActiveFilter = Boolean(
    activeLabelFilter || activeProgressFilter !== null || searchQuery.trim(),
  );
  const noFilterMatches = Boolean(
    filterMatchedNodeIds && filterMatchedNodeIds.size === 0 && !pickQuestion && !f0Visibility,
  );
  const overviewNodes = activeQuestion
    ? (activeMap?.nodes || []).filter((n) => activeQuestionNodeSet?.has(n.id))
    : activeMap?.nodes || [];

  function scrollToInspector() {
    inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // Đường dẫn Breadcrumb + nút ← lùi từng bước (F3 → F2 → F1 → Question), dùng chung cho Inspector & Dialog
  function renderNavTrail({ inDialog = false } = {}) {
    if (resolvedNavTrail.length === 0) return null;
    if (selection?.kind !== 'edge' && resolvedNavTrail.length < 2) return null;
    const isEdgeView = selection?.kind === 'edge';
    return (
      <div className={`mm-trail-bar ${inDialog ? 'is-in-dialog' : ''}`}>
        <button
          type="button"
          className="mm-trail-back-btn"
          onClick={handleNavBack}
          title={
            prevTrailStep
              ? `Quay lại: ${prevTrailStep.fullText} (Alt + ←)`
              : 'Quay lại bước trước (Alt + ←)'
          }
          aria-label={prevTrailStep ? `Quay lại ${prevTrailStep.fullText}` : 'Quay lại bước trước'}
        >
          ←
        </button>
        <nav
          className="mm-breadcrumb"
          aria-label={inDialog ? 'Đường đi duyệt nút trong hộp ghi chú' : 'Đường đi duyệt nút'}
        >
          <ol>
            {resolvedNavTrail.map((step, idx) => {
              const isCurrent = !isEdgeView && idx === resolvedNavTrail.length - 1;
              const isQ = step.kind === 'question';
              return (
                <li key={`${step.kind}-${step.id}-${idx}`}>
                  <button
                    type="button"
                    className={`mm-crumb-btn ${isQ ? 'is-question' : ''} ${isCurrent ? 'is-current' : ''}`}
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={() => {
                      if (!isCurrent) handleNavTrailIndex(idx);
                    }}
                    title={isQ ? `Câu hỏi: ${step.fullText}` : step.fullText}
                  >
                    {isQ && (
                      <span className="mm-crumb-qmark" aria-hidden="true">
                        ?
                      </span>
                    )}
                    <span className="mm-crumb-label">{step.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
    );
  }

  // Chế độ mặc định: màn hình Thư mục & Sơ đồ kiểu Google Drive (bấm sơ đồ mới mở đồ thị toàn khung)
  if (!activeMap) {
    return (
      <MindmapLibrary
        maps={maps}
        folders={folders}
        activeFolderId={activeFolderId}
        saveState={saveState}
        saveLabel={saveLabel}
        saveShortLabel={saveShortLabel}
        onSelectFolder={setActiveFolderId}
        onOpenMap={handleOpenMap}
        onCreateMap={handleCreateMap}
        onMoveMap={handleMoveMap}
        onDeleteMap={executeDeleteMap}
        onSaveFolder={handleSaveFolder}
        onDeleteFolder={handleDeleteFolder}
      />
    );
  }

  const activeMapFolder = activeMap.folderId ? folderById.get(activeMap.folderId) || null : null;

  return (
    <div className="mindmap-view">
      {/* Thanh trên chế độ Đồ thị: Quay lại thư mục, tên sơ đồ, chuyển môn nhanh & đồng bộ */}
      <div className="panel mm-editor-bar">
        <div className="mm-editor-left">
          <button
            type="button"
            className="mm-back-btn"
            onClick={handleBackToLibrary}
            aria-label={
              activeMapFolder ? `Quay lại thư mục ${activeMapFolder.name}` : 'Quay lại danh sách Mindmap'
            }
          >
            <span aria-hidden="true">←</span>
            {activeMapFolder ? (
              <>
                <span
                  className="mm-folder-dot"
                  style={{ backgroundColor: activeMapFolder.color }}
                  aria-hidden="true"
                />
                <span className="mm-back-label">{activeMapFolder.name}</span>
              </>
            ) : (
              <span className="mm-back-label">Mindmap</span>
            )}
          </button>

          <h2 className="mm-editor-title" title={activeMap.name}>
            {activeMap.name}
          </h2>
        </div>

        <div className="mm-editor-right">
          {folders.length > 0 && (
            <>
              <label htmlFor={editorFolderSelectId} className="visually-hidden">
                Thư mục của sơ đồ
              </label>
              <select
                id={editorFolderSelectId}
                className="mm-editor-folder-select"
                value={activeMapFolder ? activeMapFolder.id : ''}
                onChange={(e) => handleMoveMap(activeMap.id, e.target.value)}
                title="Chuyển sơ đồ sang thư mục khác"
              >
                <option value="">Chưa phân loại</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    📁 {f.name}
                  </option>
                ))}
              </select>
            </>
          )}

          <span className={`mm-sync-pill is-${saveState}`} title={saveLabel}>
            <span className="mm-sync-dot" aria-hidden="true" />
            <span className="mm-sync-text-full">{saveLabel}</span>
            <span className="mm-sync-text-short">{saveShortLabel}</span>
          </span>

          {confirmDeleteMapId === activeMap.id ? (
            <div className="mm-delete-confirm" role="group" aria-label="Xác nhận xóa sơ đồ">
              <button
                type="button"
                className="btn-danger-sm mm-confirm-btn"
                onClick={() => executeDeleteMap(activeMap.id)}
              >
                Xóa
              </button>
              <button
                type="button"
                className="btn-secondary-sm mm-confirm-btn"
                onClick={() => setConfirmDeleteMapId('')}
              >
                Hủy
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="mm-icon-trash"
              onClick={handleRequestDeleteMap}
              aria-label={`Xóa sơ đồ ${activeMap.name}`}
              title="Xóa sơ đồ này"
            >
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Bố cục chính: Đồ thị mạng (trái) + Bảng Chi tiết (phải) */}
      <div className="mm-layout">
        <section className="panel mm-stage-panel" aria-label="Đồ thị kiến thức">
          {/* Thanh lọc Nhãn kiểu Neo4j + Tìm kiếm nhanh */}
          <div className="mm-stage-bar">
            <div className="mm-label-chips" role="group" aria-label="Lọc theo nhãn">
              <button
                type="button"
                className={`mm-chip ${activeLabelFilter === '' ? 'is-active' : ''}`}
                onClick={() => setActiveLabelFilter('')}
                aria-pressed={activeLabelFilter === ''}
              >
                Tất cả <span className="mm-chip-count">{activeMap?.nodes.length || 0}</span>
              </button>
              {labelStats.map((item) => {
                const isActive = activeLabelFilter === item.label;
                return (
                  <button
                    key={item.label}
                    type="button"
                    className={`mm-chip mm-chip-colored ${isActive ? 'is-active' : ''}`}
                    style={{
                      '--chip-bg': item.color,
                      '--chip-fg-fallback': getContrastTextHex(item.color),
                    }}
                    onClick={() => setActiveLabelFilter(isActive ? '' : item.label)}
                    aria-pressed={isActive}
                  >
                    :{item.label} <span className="mm-chip-count">{item.count}</span>
                  </button>
                );
              })}
            </div>

            <div className="mm-search-wrap">
              <label htmlFor={searchInputId} className="visually-hidden">
                Tìm nút trong sơ đồ
              </label>
              <input
                id={searchInputId}
                type="text"
                className="mm-search-input"
                placeholder="Tìm nút..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="mm-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                >
                  ×
                </button>
              )}
            </div>
          </div>

          {/* Danh sách Câu hỏi xếp từng dòng (thu gọn được, không cắt chữ với câu hỏi dài) */}
          {mapQuestions.length > 0 && (
            <div className="mm-question-strip">
              <div className="mm-question-strip-head">
                <button
                  type="button"
                  className="mm-question-strip-toggle"
                  onClick={() => setQuestionListOpen((open) => !open)}
                  aria-expanded={questionListOpen}
                >
                  <span className="mm-q-mark" aria-hidden="true">?</span>
                  <span>Câu hỏi</span>
                  <span className="mm-chip-count">{mapQuestions.length}</span>
                  <span
                    className={`mm-q-chevron ${questionListOpen ? 'is-open' : ''}`}
                    aria-hidden="true"
                  >
                    ▾
                  </span>
                </button>
                <button
                  type="button"
                  className="mm-q-add-btn"
                  onClick={() => setQuestionDialog({ text: '', nodeIds: [] })}
                  title="Thêm câu hỏi mới"
                >
                  + Câu hỏi
                </button>
              </div>
              {questionListOpen && (
                <div className="mm-question-rows" role="group" aria-label="Lọc đồ thị theo câu hỏi">
                  {mapQuestions.map((q) => {
                    const isActive = activeQuestionId === q.id;
                    const count = (q.nodeIds || []).length;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        className={`mm-q-line ${isActive ? 'is-active' : ''}`}
                        onClick={() => handleActivateQuestion(q.id)}
                        aria-pressed={isActive}
                      >
                        <span className="mm-q-mark" aria-hidden="true">?</span>
                        <span className="mm-q-line-text">{q.text}</span>
                        <span className="mm-q-line-count">{count} nút</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Thanh Câu hỏi đang chọn / chế độ chạm chọn nút (nằm ngoài khung SVG để không bao giờ che nút) */}
          {pickQuestion ? (
            <div className="mm-q-active-bar is-picking" role="status">
              <div className="mm-q-bar-main">
                <span className="mm-q-mark" aria-hidden="true">?</span>
                <span className="mm-q-bar-text">{pickQuestion.text}</span>
                <span className="mm-q-bar-hint">
                  ({(pickQuestion.nodeIds || []).length}) · chạm nút để gắn/bỏ
                </span>
              </div>
              <button
                type="button"
                className="mm-q-bar-btn is-primary"
                onClick={() => {
                  const doneId = pickQuestion.id;
                  setPickQuestionId('');
                  selectQuestionRoot(doneId);
                }}
              >
                Xong
              </button>
            </div>
          ) : activeQuestion ? (
            <div className="mm-q-active-bar" role="status">
              <button
                type="button"
                className="mm-q-bar-main mm-q-bar-focus-btn"
                onClick={() => selectQuestionRoot(activeQuestion.id)}
                title="Mở phần giải thích của Node Question"
              >
                <span className="mm-q-mark" aria-hidden="true">?</span>
                <span className="mm-q-bar-text">{activeQuestion.text}</span>
                <span className="mm-q-active-count">
                  {(activeQuestion.nodeIds || []).length} nút
                </span>
              </button>
              <div className="mm-q-bar-actions">
                <button
                  type="button"
                  className="mm-q-bar-btn"
                  onClick={() => handleStartPickForQuestion(activeQuestion.id)}
                  title="Chạm trực tiếp các nút trên đồ thị để gắn/bỏ"
                >
                  Chọn nút
                </button>
                <button
                  type="button"
                  className="mm-q-bar-close"
                  onClick={() => handleActivateQuestion('')}
                  aria-label="Ẩn Node Question và tắt lọc câu hỏi"
                  title="Ẩn câu hỏi"
                >
                  ×
                </button>
              </div>
            </div>
          ) : null}

          {/* Vùng vẽ đồ thị SVG */}
          <div className={`mm-svg-wrap ${connectFromId || pickQuestion ? 'is-connecting' : ''}`}>
            {/* Nút thao tác nhanh góc trên trái */}
            <div className="mm-canvas-actions">
              <button
                type="button"
                className="mm-fab-btn is-primary"
                onClick={() => handleAddNode()}
              >
                + Nút
              </button>
              {prevTrailStep && !connectFromId && !pickQuestion && (
                <button
                  type="button"
                  className="mm-fab-btn mm-fab-back"
                  onClick={handleNavBack}
                  title={`Quay lại ${prevTrailStep.fullText} (Alt + ←)`}
                >
                  <span aria-hidden="true">←</span>
                  <span className="mm-fab-back-text">{prevTrailStep.label}</span>
                </button>
              )}
              {selectedNode && !connectFromId && !pickQuestion && (
                <button
                  type="button"
                  className="mm-fab-btn"
                  onClick={() => setConnectFromId(selectedNode.id)}
                >
                  Nối →
                </button>
              )}
              {(selectedNode || selectedEdge || selectedQuestion) && !connectFromId && !pickQuestion && (
                <button
                  type="button"
                  className="mm-fab-btn mm-mobile-inspect-btn"
                  onClick={scrollToInspector}
                >
                  Chi tiết ↓
                </button>
              )}
              {connectFromId && (
                <div className="mm-connect-banner" role="status">
                  <span>
                    Nối từ <strong>{connectSourceNode?.title || 'Nút'}</strong> → chạm nút đích
                  </span>
                  <button
                    type="button"
                    className="mm-banner-cancel"
                    onClick={() => {
                      setConnectFromId('');
                      setConnectCursor(null);
                    }}
                  >
                    Hủy
                  </button>
                </div>
              )}
            </div>

            {/* Thông báo gọn khi lọc không có nút khớp hoặc đang lọc theo mức tiến độ */}
            {noFilterMatches && hasActiveFilter ? (
              <div className="mm-filter-empty" role="status">
                <span>
                  {activeQuestion && (activeQuestion.nodeIds || []).length === 0
                    ? 'Câu hỏi này chưa gắn nút nào'
                    : `Không có nút khớp${activeLabelFilter ? ` trong :${activeLabelFilter}` : ''}${
                        activeProgressFilter !== null
                          ? ` · ${getProgressMeta(activeProgressFilter).label}`
                          : ''
                      }`}
                </span>
                {activeQuestion && (activeQuestion.nodeIds || []).length === 0 ? (
                  <button
                    type="button"
                    className="mm-banner-cancel"
                    onClick={() => handleStartPickForQuestion(activeQuestion.id)}
                  >
                    Chọn nút ngay
                  </button>
                ) : (
                  <button
                    type="button"
                    className="mm-banner-cancel"
                    onClick={() => {
                      setActiveLabelFilter('');
                      setActiveProgressFilter(null);
                      handleActivateQuestion('');
                      setSearchQuery('');
                    }}
                  >
                    Xóa lọc
                  </button>
                )}
              </div>
            ) : activeProgressFilter !== null ? (
              <div className="mm-filter-empty" role="status">
                <span
                  className="mm-progress-dot"
                  style={{
                    background: getProgressMeta(activeProgressFilter).fill,
                    borderColor: getProgressMeta(activeProgressFilter).dot,
                  }}
                  aria-hidden="true"
                />
                <span>{getProgressMeta(activeProgressFilter).label}</span>
                <button
                  type="button"
                  className="mm-banner-cancel"
                  onClick={() => setActiveProgressFilter(null)}
                >
                  ×
                </button>
              </div>
            ) : null}

            {/* Điều khiển khung nhìn góc dưới phải */}
            <div className="mm-zoom-controls" role="group" aria-label="Điều khiển góc nhìn">
              <button
                type="button"
                className="mm-zoom-btn"
                onClick={() => handleZoomButton(1.22)}
                aria-label="Phóng to"
                title="Phóng to"
              >
                +
              </button>
              <button
                type="button"
                className="mm-zoom-btn"
                onClick={() => handleZoomButton(1 / 1.22)}
                aria-label="Thu nhỏ"
                title="Thu nhỏ"
              >
                −
              </button>
              <button
                type="button"
                className="mm-zoom-btn"
                onClick={() => fitGraphToView()}
                aria-label="Căn vừa khung"
                title="Căn vừa khung"
              >
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 3 21 3 21 9" />
                  <polyline points="9 21 3 21 3 15" />
                  <line x1="21" y1="3" x2="14" y2="10" />
                  <line x1="3" y1="21" x2="10" y2="14" />
                </svg>
              </button>
              <button
                type="button"
                className="mm-zoom-btn"
                onClick={handleAutoArrange}
                aria-label="Mở ghim và tự sắp xếp lại"
                title="Mở ghim và tự sắp xếp lại"
              >
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="3" />
                  <circle cx="5" cy="6" r="2" />
                  <circle cx="19" cy="6" r="2" />
                  <circle cx="5" cy="18" r="2" />
                  <circle cx="19" cy="18" r="2" />
                  <line x1="9.7" y1="10.2" x2="6.6" y2="7.4" />
                  <line x1="14.3" y1="10.2" x2="17.4" y2="7.4" />
                  <line x1="9.7" y1="13.8" x2="6.6" y2="16.6" />
                  <line x1="14.3" y1="13.8" x2="17.4" y2="16.6" />
                </svg>
              </button>
            </div>

            {/* Trạng thái trống khi chưa có nút nào */}
            {activeMap && activeMap.nodes.length === 0 && (
              <div className="mm-empty-overlay">
                <button
                  type="button"
                  className="btn-primary mm-empty-cta"
                  onClick={() => handleAddNode({ atWorld: { x: 0, y: 0 } })}
                >
                  + Thêm nút đầu tiên
                </button>
              </div>
            )}

            <svg
              ref={svgRef}
              className="mm-svg"
              role="img"
              aria-label={`Đồ thị ${activeMap?.name || ''} gồm ${activeMap?.nodes.length || 0} nút và ${activeMap?.edges.length || 0} quan hệ`}
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerCancel={handleSvgPointerUp}
              onDoubleClick={handleSvgDoubleClick}
            >
              <defs>
                <clipPath id="mm-node-img-clip">
                  <circle cx="0" cy="0" r={NODE_RADIUS - 2.5} />
                </clipPath>
                <marker
                  id="mm-arrow"
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#94a3b8" />
                </marker>
                <marker
                  id="mm-arrow-active"
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#2563eb" />
                </marker>
                <marker
                  id="mm-arrow-question"
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#d97706" />
                </marker>
              </defs>

              {/* Lớp nền bắt sự kiện kéo khung nhìn */}
              <rect
                data-canvas-bg="1"
                x="0"
                y="0"
                width="100%"
                height="100%"
                fill="transparent"
              />

              <g
                transform={`translate(${svgSize.width / 2 + viewport.x}, ${svgSize.height / 2 + viewport.y}) scale(${viewport.scale})`}
              >
                {/* Đường dây nét đứt khi đang chọn đích nối trên máy tính */}
                {connectSourcePos && connectCursor && (
                  <line
                    className="mm-connect-preview"
                    x1={connectSourcePos.x}
                    y1={connectSourcePos.y}
                    x2={connectCursor.x}
                    y2={connectCursor.y}
                  />
                )}

                {/* Lớp 1: Các mũi tên quan hệ (Edges) — áp dụng chung 1 quy tắc F0 -> F1 */}
                {activeMap?.edges.map((edge) => {
                  const geom = edgeGeometries.get(edge.id);
                  if (!geom) return null;

                  const isSelected = selection?.kind === 'edge' && selection.id === edge.id;
                  const touchesSelectedNode =
                    selectedNode &&
                    (edge.source === selectedNode.id || edge.target === selectedNode.id);
                  const isActive = isSelected || touchesSelectedNode;
                  const isDimmed = f0Visibility
                    ? !f0Visibility.edgeIds.has(edge.id)
                    : Boolean(
                        filterMatchedNodeIds &&
                          (!filterMatchedNodeIds.has(edge.source) ||
                            !filterMatchedNodeIds.has(edge.target)),
                      );

                  return (
                    <g
                      key={edge.id}
                      className={`mm-edge-group ${isActive ? 'is-active' : ''} ${isDimmed ? 'is-dimmed' : ''}`}
                      onClick={(e) => handleEdgeClick(e, edge.id)}
                    >
                      {/* Vùng chạm rộng 18px ẩn để bấm chọn cạnh dễ dàng trên iPhone */}
                      <path d={geom.path} className="mm-edge-hit" />
                      <path
                        d={geom.path}
                        className="mm-edge-line"
                        markerEnd={isActive ? 'url(#mm-arrow-active)' : 'url(#mm-arrow)'}
                      />
                      {edge.type && (
                        <g
                          transform={`translate(${geom.labelX}, ${geom.labelY}) rotate(${geom.labelAngle})`}
                          className="mm-edge-label-wrap"
                        >
                          <text
                            className="mm-edge-label-halo"
                            textAnchor="middle"
                            dominantBaseline="central"
                            y="-1"
                          >
                            {edge.type}
                          </text>
                          <text
                            className="mm-edge-label"
                            textAnchor="middle"
                            dominantBaseline="central"
                            y="-1"
                          >
                            {edge.type}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Lớp 1b: Các mũi tên vàng từ thẻ Question (F0) tới F1 của câu hỏi */}
                {activeQuestion && activeQuestionPos && (
                  <g className="mm-q-edges-layer" aria-hidden="true">
                    {(Array.isArray(activeQuestion.nodeIds) ? activeQuestion.nodeIds : []).map((nid) => {
                      const targetPos = positionMap.get(nid);
                      if (!targetPos) return null;
                      const startPt = getPillBoundaryPoint(
                        activeQuestionPos.x,
                        activeQuestionPos.y,
                        QUESTION_PILL_W / 2 + 2,
                        QUESTION_PILL_H / 2 + 2,
                        targetPos.x,
                        targetPos.y,
                      );
                      const dx = targetPos.x - startPt.x;
                      const dy = targetPos.y - startPt.y;
                      const dist = Math.hypot(dx, dy);
                      if (dist < NODE_RADIUS + 12) return null;
                      const ux = dx / dist;
                      const uy = dy / dist;
                      const x2 = targetPos.x - ux * (NODE_RADIUS + 8);
                      const y2 = targetPos.y - uy * (NODE_RADIUS + 8);
                      const isQEdgeDimmed = f0Visibility
                        ? !f0Visibility.questionEdgeTargets.has(nid)
                        : true;
                      return (
                        <line
                          key={`q-edge-${nid}`}
                          className={`mm-q-edge-line ${isQEdgeDimmed ? 'is-dimmed' : ''}`}
                          x1={startPt.x}
                          y1={startPt.y}
                          x2={x2}
                          y2={y2}
                          markerEnd="url(#mm-arrow-question)"
                        />
                      );
                    })}
                  </g>
                )}

                {/* Lớp 2: Các vòng tròn nút (Nodes) */}
                {activeMap?.nodes.map((node) => {
                  const pos = positionMap.get(node.id) || { x: node.x, y: node.y, pinned: node.pinned };
                  const isSelected = selection?.kind === 'node' && selection.id === node.id;
                  const isConnectSource = connectFromId === node.id;
                  const isDimmed = f0Visibility
                    ? Boolean(f0Visibility.nodeIds && !f0Visibility.nodeIds.has(node.id))
                    : Boolean(filterMatchedNodeIds && !filterMatchedNodeIds.has(node.id));
                  const lines = wrapNodeTitle(node.title);
                  const progressLevel = normalizeProgress(node.progress);
                  const progressMeta = getProgressMeta(progressLevel);
                  const textFallback = getContrastTextHex(progressMeta.fill);
                  const avatarUrl = node.imageId ? mediaUrls[node.imageId] : '';
                  const captionText = truncateCaption(node.title, 18);

                  return (
                    <g
                      key={node.id}
                      className={`mm-node-group ${isSelected ? 'is-selected' : ''} ${isConnectSource ? 'is-connect-src' : ''} ${isDimmed ? 'is-dimmed' : ''} ${avatarUrl ? 'has-avatar' : ''}`}
                      style={{
                        '--node-border': node.color,
                        '--node-fill': progressMeta.fill,
                        '--node-fg-fallback': textFallback,
                      }}
                      transform={`translate(${pos.x}, ${pos.y})`}
                      onPointerDown={(e) => handleNodePointerDown(e, node.id)}
                    >
                      <title>{node.label ? `${node.title} (:${node.label})` : node.title}</title>
                      {(isSelected || isConnectSource) && (
                        <circle
                          className="mm-node-halo"
                          r={NODE_RADIUS + 6}
                        />
                      )}

                      {avatarUrl ? (
                        <>
                          <circle
                            className="mm-node-circle is-avatar-bg"
                            r={NODE_RADIUS}
                            fill="#ffffff"
                          />
                          <image
                            href={avatarUrl}
                            x={-(NODE_RADIUS - 2.5)}
                            y={-(NODE_RADIUS - 2.5)}
                            width={(NODE_RADIUS - 2.5) * 2}
                            height={(NODE_RADIUS - 2.5) * 2}
                            preserveAspectRatio="xMidYMid slice"
                            clipPath="url(#mm-node-img-clip)"
                            className="mm-node-avatar-img"
                          />
                          <circle
                            className="mm-node-avatar-ring"
                            r={NODE_RADIUS - 1.5}
                            stroke={node.color}
                          />
                          {/* Chấm màu tiến độ gọn ở góc dưới phải cho nút có ảnh */}
                          {progressLevel > 0 && (
                            <g
                              className="mm-avatar-progress-badge"
                              transform={`translate(${NODE_RADIUS * 0.7}, ${NODE_RADIUS * 0.7})`}
                            >
                              <circle
                                r="6.5"
                                fill={progressMeta.fill}
                                stroke="#ffffff"
                                strokeWidth="2"
                              />
                              {progressLevel === MAX_PROGRESS_LEVEL && (
                                <path
                                  d="M -2.6 0.2 L -0.7 2.2 L 2.8 -1.9"
                                  fill="none"
                                  stroke="#ffffff"
                                  strokeWidth="1.6"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              )}
                            </g>
                          )}
                        </>
                      ) : (
                        <>
                          <circle
                            className="mm-node-circle"
                            r={NODE_RADIUS - 1.5}
                            fill={progressMeta.fill}
                            stroke={node.color}
                          />
                          {/* Vòng ngăn sáng mảnh tách rõ lớp viền nội dung và màu nền tiến độ kể cả khi trùng tông */}
                          <circle
                            className="mm-node-inner-sep"
                            r={NODE_RADIUS - 4.2}
                          />

                          <text
                            className="mm-node-text"
                            style={{ fontSize: `${getNodeTitleFontSize(lines)}px` }}
                            textAnchor="middle"
                            dominantBaseline="central"
                          >
                            {lines.length === 1 ? (
                              <tspan x="0" dy="0">
                                {lines[0]}
                              </tspan>
                            ) : (
                              <>
                                <tspan x="0" dy="-0.55em">
                                  {lines[0]}
                                </tspan>
                                <tspan x="0" dy="1.2em">
                                  {lines[1]}
                                </tspan>
                              </>
                            )}
                          </text>
                        </>
                      )}

                      {/* Khi nút có ảnh đại diện -> đặt tiêu đề gọn phía dưới vòng tròn */}
                      {avatarUrl && (
                        <>
                          <text
                            className="mm-node-caption-halo"
                            textAnchor="middle"
                            y={NODE_RADIUS + 14}
                          >
                            {captionText}
                          </text>
                          <text
                            className="mm-node-caption"
                            textAnchor="middle"
                            y={NODE_RADIUS + 14}
                          >
                            {captionText}
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}

                {/* Lớp 3: Thẻ Question màu vàng dạng viên thuốc (ẩn mặc định, tuân theo đúng quy tắc F0 -> F1) */}
                {activeQuestion && activeQuestionPos && (() => {
                  const isQSelected =
                    selection?.kind === 'question' && selection.id === activeQuestion.id;
                  const isQDimmed = Boolean(f0Visibility && !f0Visibility.showQuestion);
                  const halfW = QUESTION_PILL_W / 2;
                  const halfH = QUESTION_PILL_H / 2;
                  return (
                    <g
                      className={`mm-q-node-group ${isQSelected ? 'is-selected' : ''} ${isQDimmed ? 'is-dimmed' : ''}`}
                      transform={`translate(${activeQuestionPos.x}, ${activeQuestionPos.y})`}
                      onPointerDown={(e) => handleQuestionNodePointerDown(e, activeQuestion.id)}
                    >
                      <title>{activeQuestion.text}</title>
                      {isQSelected && (
                        <rect
                          className="mm-q-node-halo"
                          x={-halfW - 5}
                          y={-halfH - 5}
                          width={QUESTION_PILL_W + 10}
                          height={QUESTION_PILL_H + 10}
                          rx={halfH + 5}
                          ry={halfH + 5}
                        />
                      )}
                      <rect
                        className="mm-q-node-pill"
                        x={-halfW}
                        y={-halfH}
                        width={QUESTION_PILL_W}
                        height={QUESTION_PILL_H}
                        rx={halfH}
                        ry={halfH}
                      />
                      <circle
                        className="mm-q-node-icon-bg"
                        cx={-halfW + 19}
                        cy="0"
                        r="11.5"
                      />
                      <text
                        className="mm-q-node-qmark"
                        x={-halfW + 19}
                        y="0.5"
                        textAnchor="middle"
                        dominantBaseline="central"
                      >
                        ?
                      </text>
                      <text
                        className="mm-q-node-text"
                        x="11"
                        y="0.5"
                        textAnchor="middle"
                        dominantBaseline="central"
                      >
                        Question
                      </text>
                    </g>
                  );
                })()}
              </g>
            </svg>
          </div>
        </section>

        {/* Bảng Chi tiết bên phải (tự thích ứng theo Question / Node / Edge / Tổng quan) */}
        <aside ref={inspectorRef} className="panel mm-inspector" aria-label="Chi tiết đối tượng">
          {selectedQuestion ? (
            <div className="mm-inspector-body" onPaste={handleInspectorPaste}>
              <div className="mm-inspector-head">
                <div className="mm-inspector-title-row">
                  <span className="mm-q-inspector-badge" aria-hidden="true">?</span>
                  <h2 className="panel-title">Question</h2>
                </div>
                <button
                  type="button"
                  className="mm-pin-btn"
                  onClick={clearSelection}
                  title="Quay lại bảng Tổng quan sơ đồ"
                >
                  Tổng quan
                </button>
              </div>

              <div className="field">
                <label htmlFor={questionTextId}>Câu hỏi</label>
                <input
                  id={questionTextId}
                  type="text"
                  maxLength={240}
                  value={selectedQuestion.text}
                  onChange={(e) =>
                    handleUpdateQuestion(selectedQuestion.id, { text: e.target.value })
                  }
                  placeholder="Câu hỏi cần giải đáp..."
                />
              </div>

              <div className="field">
                <div className="mm-media-head">
                  <span id={questionNoteId}>Giải thích</span>
                  <button
                    type="button"
                    className="btn-link-reset mm-note-expand-btn"
                    onClick={() => setNoteModalOpen(true)}
                    title="Mở khung soạn thảo rộng kiểu Tài liệu (có thanh định dạng)"
                  >
                    ⤢ Mở rộng
                  </button>
                </div>
                <RichTextEditor
                  value={selectedQuestion.note || ''}
                  syncKey={`inline-q:${selectedQuestion.id}:${noteModalCloseRev}`}
                  onChange={(html) => handleUpdateQuestion(selectedQuestion.id, { note: html })}
                  onPasteImages={handleAddNoteImages}
                  nodeRefs={mapNodeRefs}
                  onNavigateNodeRef={handleNavigateNodeRef}
                  showToolbar={false}
                  placeholder="Gom phần giải thích câu hỏi, gõ [[ để chèn liên kết nút (hoặc bấm ⤢ Mở rộng)..."
                  ariaLabel="Giải thích câu hỏi"
                  className="mm-note-inline-rte mm-q-note-rte"
                  editorClassName="mm-note-inline-editor"
                />
              </div>

              {/* Ảnh minh họa / sơ đồ giải thích đính kèm của Node Question */}
              <div className="field">
                <div className="mm-media-head">
                  <span>
                    Ảnh nội dung (
                    {Array.isArray(selectedQuestion.noteImages)
                      ? selectedQuestion.noteImages.length
                      : 0}
                    )
                  </span>
                  {(!Array.isArray(selectedQuestion.noteImages) ||
                    selectedQuestion.noteImages.length < MAX_NOTE_IMAGES) && (
                    <button
                      type="button"
                      className="btn-link-reset mm-sync-color-btn"
                      disabled={mediaBusy}
                      onClick={() => noteImagesInputRef.current?.click()}
                    >
                      + Thêm ảnh
                    </button>
                  )}
                </div>

                <input
                  ref={noteImagesInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="visually-hidden"
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : [];
                    e.target.value = '';
                    if (files.length > 0) handleAddNoteImages(files);
                  }}
                />

                {Array.isArray(selectedQuestion.noteImages) &&
                  selectedQuestion.noteImages.length > 0 && (
                    <ul className="mm-note-gallery" role="list">
                      {selectedQuestion.noteImages.map((mediaId, idx) => {
                        const imgUrl = mediaUrls[mediaId];
                        return (
                          <li key={mediaId} className="mm-gallery-item">
                            <button
                              type="button"
                              className="mm-gallery-thumb-btn"
                              onClick={() => {
                                if (imgUrl) {
                                  setLightboxImage({
                                    url: imgUrl,
                                    title: `${selectedQuestion.text || 'Question'} · Ảnh ${idx + 1}`,
                                    kind: 'question-note',
                                    questionId: selectedQuestion.id,
                                    mediaId,
                                  });
                                }
                              }}
                              aria-label={`Xem phóng to ảnh ${idx + 1}`}
                            >
                              {imgUrl ? (
                                <img
                                  src={imgUrl}
                                  alt={`Ảnh minh họa ${idx + 1} của câu hỏi`}
                                  className="mm-gallery-thumb"
                                  loading="lazy"
                                />
                              ) : (
                                <span className="mm-img-loading">...</span>
                              )}
                            </button>
                            <button
                              type="button"
                              className="mm-gallery-del"
                              onClick={() =>
                                handleRemoveNoteImage(selectedQuestion, mediaId, 'question')
                              }
                              aria-label={`Xóa ảnh ${idx + 1}`}
                              title="Xóa ảnh"
                            >
                              ×
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                {mediaError && (
                  <p className="mm-media-error" role="alert">
                    {mediaError}
                  </p>
                )}
              </div>

              <div className="mm-rel-section">
                <div className="mm-q-sec-head">
                  <span className="mm-rel-heading">
                    Thuật ngữ liên quan ({selectedQuestionNodes.length})
                  </span>
                  <button
                    type="button"
                    className="btn-link-reset mm-sync-color-btn"
                    onClick={() => handleStartPickForQuestion(selectedQuestion.id)}
                  >
                    Chọn nút
                  </button>
                </div>
                {selectedQuestionNodes.length > 0 ? (
                  <ul className="mm-rel-list" role="list">
                    {selectedQuestionNodes.map((node) => (
                      <li key={node.id}>
                        <button
                          type="button"
                          className="mm-rel-item"
                          onClick={() => selectNodeInTrail(node.id)}
                        >
                          <span
                            className="mm-node-mini-dot"
                            style={{
                              borderColor: node.color,
                              background: getProgressMeta(node.progress).fill,
                            }}
                            aria-hidden="true"
                          />
                          <span className="mm-rel-target">{node.title || 'Chưa đặt tên'}</span>
                          {node.label && <span className="mm-rel-type">:{node.label}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary-sm mm-q-empty-btn"
                    onClick={() => handleStartPickForQuestion(selectedQuestion.id)}
                  >
                    + Chọn nút thuật ngữ trên sơ đồ
                  </button>
                )}
              </div>

              <div className="mm-quick-row">
                <button
                  type="button"
                  className="btn-secondary-sm mm-quick-btn"
                  onClick={() => setQuestionDialog(selectedQuestion)}
                >
                  Sửa danh sách
                </button>
                <button
                  type="button"
                  className="btn-secondary-sm mm-quick-btn"
                  onClick={() => handleActivateQuestion('')}
                >
                  Ẩn câu hỏi
                </button>
              </div>

              <button
                type="button"
                className="btn-delete mm-delete-node-btn"
                onClick={() => handleDeleteQuestion(selectedQuestion.id)}
              >
                Xóa câu hỏi
              </button>
            </div>
          ) : selectedNode ? (
            <div className="mm-inspector-body" onPaste={handleInspectorPaste}>
              {renderNavTrail()}
              <div className="mm-inspector-head">
                <div className="mm-inspector-title-row">
                  <span
                    className="mm-node-mini-dot"
                    style={{
                      borderColor: selectedNode.color,
                      background: getProgressMeta(selectedNode.progress).fill,
                    }}
                    aria-hidden="true"
                  />
                  <h2 className="panel-title">Nút</h2>
                </div>
                <button
                  type="button"
                  className={`mm-pin-btn ${selectedNode.pinned ? 'is-pinned' : ''}`}
                  onClick={() => handleToggleNodePin(selectedNode)}
                  aria-pressed={selectedNode.pinned}
                  title={selectedNode.pinned ? 'Đang ghim vị trí — bấm để thả tự do' : 'Ghim cố định vị trí'}
                >
                  {selectedNode.pinned ? 'Đã ghim' : 'Tự do'}
                </button>
              </div>

              <div className="mm-quick-row">
                <button
                  type="button"
                  className="btn-primary mm-quick-btn"
                  onClick={() => handleAddNode({ connectFrom: selectedNode.id })}
                >
                  + Tạo &amp; nối
                </button>
                <button
                  type="button"
                  className={`btn-secondary-sm mm-quick-btn ${connectFromId === selectedNode.id ? 'is-active' : ''}`}
                  onClick={() =>
                    setConnectFromId((prev) => (prev === selectedNode.id ? '' : selectedNode.id))
                  }
                >
                  {connectFromId === selectedNode.id ? 'Đang chọn đích...' : 'Nối tới...'}
                </button>
              </div>

              <div className="field">
                <label htmlFor={nodeTitleId}>Tên</label>
                <input
                  ref={nodeTitleInputRef}
                  id={nodeTitleId}
                  type="text"
                  value={selectedNode.title}
                  onChange={(e) => handleUpdateNode(selectedNode.id, { title: e.target.value })}
                  placeholder="Tên khái niệm..."
                />
              </div>

              <div className="field">
                <label htmlFor={nodeLabelId}>Nhãn (Label)</label>
                <input
                  id={nodeLabelId}
                  type="text"
                  list={labelDatalistId}
                  value={selectedNode.label}
                  onChange={(e) => {
                    const nextLabel = e.target.value;
                    const existing = labelStats.find(
                      (item) => item.label.toLowerCase() === nextLabel.trim().toLowerCase(),
                    );
                    handleUpdateNode(selectedNode.id, {
                      label: nextLabel,
                      ...(existing && selectedNode.color === DEFAULT_NODE_COLOR
                        ? { color: existing.color }
                        : {}),
                    });
                  }}
                  onBlur={(e) => {
                    const trimmed = e.target.value.trim();
                    if (trimmed !== selectedNode.label) {
                      handleUpdateNode(selectedNode.id, { label: trimmed });
                    }
                  }}
                  placeholder="VD: Công cụ, Khái niệm..."
                />
                <datalist id={labelDatalistId}>
                  {labelStats.map((item) => (
                    <option key={item.label} value={item.label} />
                  ))}
                </datalist>
              </div>

              <div className="field">
                <div className="mm-color-head">
                  <span>Tiến độ (Màu nền)</span>
                </div>
                <div className="mm-progress-picker" role="group" aria-label="Chọn mức tiến độ học">
                  {PROGRESS_LEVELS.map((step) => {
                    const isPicked = normalizeProgress(selectedNode.progress) === step.level;
                    return (
                      <button
                        key={step.level}
                        type="button"
                        className={`mm-progress-btn ${isPicked ? 'is-picked' : ''}`}
                        style={{
                          '--prog-bg': step.fill,
                          '--prog-dot': step.dot,
                          '--prog-fg-fallback': getContrastTextHex(step.fill),
                        }}
                        onClick={() => handleUpdateNode(selectedNode.id, { progress: step.level })}
                        aria-pressed={isPicked}
                        title={step.hint}
                      >
                        <span
                          className="mm-progress-dot"
                          style={{ background: step.fill, borderColor: step.dot }}
                          aria-hidden="true"
                        />
                        <span>{step.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="field">
                <div className="mm-color-head">
                  <span>Màu viền (Nội dung)</span>
                  {selectedNode.label && (
                    <button
                      type="button"
                      className="btn-link-reset mm-sync-color-btn"
                      onClick={() =>
                        handleApplyColorToLabel(selectedNode.label, selectedNode.color)
                      }
                    >
                      Đổi cả :{selectedNode.label}
                    </button>
                  )}
                </div>
                <div className="mm-color-swatches" role="group" aria-label="Chọn màu viền nội dung">
                  {GRAPH_PALETTE.map((swatch) => {
                    const isPicked = selectedNode.color.toLowerCase() === swatch.hex.toLowerCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        className={`mm-swatch ${isPicked ? 'is-picked' : ''}`}
                        style={{ background: swatch.hex }}
                        onClick={() => handleUpdateNode(selectedNode.id, { color: swatch.hex })}
                        aria-label={swatch.name}
                        aria-pressed={isPicked}
                        title={swatch.name}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Ảnh đại diện hiển thị trực tiếp trên vòng tròn nút */}
              <div className="field">
                <div className="mm-media-head">
                  <span>Ảnh nút</span>
                </div>
                <input
                  ref={nodeAvatarInputRef}
                  type="file"
                  accept="image/*"
                  className="visually-hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) handlePickNodeAvatar(file);
                  }}
                />
                {selectedNode.imageId ? (
                  <div className="mm-avatar-row">
                    <button
                      type="button"
                      className="mm-avatar-preview-btn"
                      onClick={() => {
                        const url = mediaUrls[selectedNode.imageId];
                        if (url) {
                          setLightboxImage({
                            url,
                            title: selectedNode.title || 'Ảnh nút',
                            kind: 'avatar',
                            nodeId: selectedNode.id,
                            mediaId: selectedNode.imageId,
                          });
                        }
                      }}
                      aria-label="Phóng to ảnh nút"
                    >
                      {mediaUrls[selectedNode.imageId] ? (
                        <img
                          src={mediaUrls[selectedNode.imageId]}
                          alt={selectedNode.title || 'Ảnh nút'}
                          className="mm-avatar-thumb"
                        />
                      ) : (
                        <span className="mm-img-loading">...</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary-sm mm-media-btn"
                      disabled={mediaBusy}
                      onClick={() => nodeAvatarInputRef.current?.click()}
                    >
                      Đổi ảnh
                    </button>
                    <button
                      type="button"
                      className="btn-delete mm-media-btn"
                      disabled={mediaBusy}
                      onClick={() => handleRemoveNodeAvatar(selectedNode)}
                    >
                      Gỡ
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary-sm mm-media-add-btn"
                    disabled={mediaBusy}
                    onClick={() => nodeAvatarInputRef.current?.click()}
                  >
                    {mediaBusy ? 'Đang nén ảnh...' : '+ Chọn ảnh cho nút'}
                  </button>
                )}
              </div>

              <div className="field">
                <div className="mm-media-head">
                  <span id={nodeNoteId}>Ghi chú</span>
                  <button
                    type="button"
                    className="btn-link-reset mm-note-expand-btn"
                    onClick={() => setNoteModalOpen(true)}
                    title="Mở khung soạn thảo rộng kiểu Tài liệu (có thanh định dạng)"
                  >
                    ⤢ Mở rộng
                  </button>
                </div>
                <RichTextEditor
                  value={selectedNode.note || ''}
                  syncKey={`inline:${selectedNode.id}:${noteModalCloseRev}`}
                  onChange={(html) => handleUpdateNode(selectedNode.id, { note: html })}
                  onPasteImages={handleAddNoteImages}
                  nodeRefs={mapNodeRefs}
                  onNavigateNodeRef={handleNavigateNodeRef}
                  showToolbar={false}
                  placeholder="Viết chi tiết, gõ [[ để trỏ tới nút khác, - / [] / ## hoặc bấm ⤢ Mở rộng..."
                  ariaLabel="Ghi chú nút"
                  className="mm-note-inline-rte"
                  editorClassName="mm-note-inline-editor"
                />
              </div>

              {/* Ảnh đính kèm trong nội dung ghi chú của nút */}
              <div className="field">
                <div className="mm-media-head">
                  <span>
                    Ảnh nội dung ({Array.isArray(selectedNode.noteImages) ? selectedNode.noteImages.length : 0})
                  </span>
                  {(!Array.isArray(selectedNode.noteImages) ||
                    selectedNode.noteImages.length < MAX_NOTE_IMAGES) && (
                    <button
                      type="button"
                      className="btn-link-reset mm-sync-color-btn"
                      disabled={mediaBusy}
                      onClick={() => noteImagesInputRef.current?.click()}
                    >
                      + Thêm ảnh
                    </button>
                  )}
                </div>

                <input
                  ref={noteImagesInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="visually-hidden"
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : [];
                    e.target.value = '';
                    if (files.length > 0) handleAddNoteImages(files);
                  }}
                />

                {Array.isArray(selectedNode.noteImages) && selectedNode.noteImages.length > 0 && (
                  <ul className="mm-note-gallery" role="list">
                    {selectedNode.noteImages.map((mediaId, idx) => {
                      const imgUrl = mediaUrls[mediaId];
                      return (
                        <li key={mediaId} className="mm-gallery-item">
                          <button
                            type="button"
                            className="mm-gallery-thumb-btn"
                            onClick={() => {
                              if (imgUrl) {
                                setLightboxImage({
                                  url: imgUrl,
                                  title: `${selectedNode.title || 'Nút'} · Ảnh ${idx + 1}`,
                                  kind: 'note',
                                  nodeId: selectedNode.id,
                                  mediaId,
                                });
                              }
                            }}
                            aria-label={`Xem phóng to ảnh ${idx + 1}`}
                          >
                            {imgUrl ? (
                              <img
                                src={imgUrl}
                                alt={`Ảnh minh họa ${idx + 1} của ${selectedNode.title || 'nút'}`}
                                className="mm-gallery-thumb"
                                loading="lazy"
                              />
                            ) : (
                              <span className="mm-img-loading">...</span>
                            )}
                          </button>
                          <button
                            type="button"
                            className="mm-gallery-del"
                            onClick={() => handleRemoveNoteImage(selectedNode, mediaId)}
                            aria-label={`Xóa ảnh ${idx + 1}`}
                            title="Xóa ảnh"
                          >
                            ×
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {mediaError && (
                  <p className="mm-media-error" role="alert">
                    {mediaError}
                  </p>
                )}
              </div>

              {/* Gắn nhanh nút hiện tại vào các Câu hỏi của sơ đồ */}
              <div className="mm-rel-section">
                <div className="mm-q-sec-head">
                  <span className="mm-rel-heading">Câu hỏi</span>
                  <button
                    type="button"
                    className="btn-link-reset mm-sync-color-btn"
                    onClick={() =>
                      setQuestionDialog({ text: '', nodeIds: [selectedNode.id] })
                    }
                  >
                    + Tạo câu hỏi
                  </button>
                </div>
                {mapQuestions.length > 0 && (
                  <div className="mm-node-q-list" role="group" aria-label="Câu hỏi gắn với nút này">
                    {mapQuestions.map((q) => {
                      const linked = (q.nodeIds || []).includes(selectedNode.id);
                      return (
                        <button
                          key={q.id}
                          type="button"
                          className={`mm-node-q-pill ${linked ? 'is-linked' : ''}`}
                          onClick={() => handleToggleNodeInQuestion(q.id, selectedNode.id)}
                          aria-pressed={linked}
                        >
                          <span className="mm-node-q-badge" aria-hidden="true">
                            {linked ? '✓' : '?'}
                          </span>
                          <span className="mm-node-q-text">{q.text}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {selectedNodeEdges.length > 0 && (
                <div className="mm-rel-section">
                  <span className="mm-rel-heading">Quan hệ ({selectedNodeEdges.length})</span>
                  <ul className="mm-rel-list" role="list">
                    {selectedNodeEdges.map((edge) => {
                      const isOutgoing = edge.source === selectedNode.id;
                      const otherId = isOutgoing ? edge.target : edge.source;
                      const otherNode = nodesById.get(otherId);
                      return (
                        <li key={edge.id} className="mm-rel-row">
                          <button
                            type="button"
                            className="mm-rel-edge-btn"
                            onClick={() => setSelection({ kind: 'edge', id: edge.id })}
                            title="Sửa quan hệ này"
                          >
                            <span className="mm-rel-dir" aria-hidden="true">
                              {isOutgoing ? '→' : '←'}
                            </span>
                            <span className="mm-rel-type">
                              {edge.type || 'Quan hệ'}
                            </span>
                            {edge.note?.trim() && (
                              <span
                                className="mm-rel-note-dot"
                                title="Có ghi chú quan hệ"
                                aria-label="Có ghi chú"
                              />
                            )}
                          </button>
                          <button
                            type="button"
                            className="mm-rel-node-btn"
                            onClick={() => selectNodeInTrail(otherId)}
                            title={`Mở nút ${otherNode?.title || ''}`}
                          >
                            <span className="mm-rel-target">
                              {otherNode?.title || 'Chưa đặt tên'}
                            </span>
                            <span className="mm-rel-jump" aria-hidden="true">↗</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <button
                type="button"
                className="btn-delete mm-delete-node-btn"
                onClick={() => handleDeleteNode(selectedNode.id)}
              >
                Xóa nút này
              </button>
            </div>
          ) : selectedEdge ? (
            <div className="mm-inspector-body">
              {renderNavTrail()}
              <div className="mm-inspector-head">
                <h2 className="panel-title">Quan hệ</h2>
              </div>

              <div className="mm-edge-endpoints">
                <button
                  type="button"
                  className="mm-endpoint-pill"
                  onClick={() => selectNodeInTrail(selectedEdge.source)}
                >
                  <span
                    className="mm-color-dot"
                    style={{ background: nodesById.get(selectedEdge.source)?.color || DEFAULT_NODE_COLOR }}
                    aria-hidden="true"
                  />
                  <span>{nodesById.get(selectedEdge.source)?.title || 'Nguồn'}</span>
                </button>
                <span className="mm-endpoint-arrow" aria-hidden="true">→</span>
                <button
                  type="button"
                  className="mm-endpoint-pill"
                  onClick={() => selectNodeInTrail(selectedEdge.target)}
                >
                  <span
                    className="mm-color-dot"
                    style={{ background: nodesById.get(selectedEdge.target)?.color || DEFAULT_NODE_COLOR }}
                    aria-hidden="true"
                  />
                  <span>{nodesById.get(selectedEdge.target)?.title || 'Đích'}</span>
                </button>
              </div>

              <div className="field">
                <label htmlFor={edgeTypeId}>Tên quan hệ</label>
                <input
                  ref={edgeTypeInputRef}
                  id={edgeTypeId}
                  type="text"
                  list={edgeDatalistId}
                  value={selectedEdge.type}
                  onChange={(e) => handleUpdateEdge(selectedEdge.id, { type: e.target.value })}
                  placeholder="VD: DÙNG, THUỘC, LIÊN QUAN..."
                />
                <datalist id={edgeDatalistId}>
                  {existingEdgeTypes.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>

              <div className="field">
                <label htmlFor={edgeNoteId}>Ghi chú quan hệ</label>
                <textarea
                  id={edgeNoteId}
                  rows={4}
                  value={selectedEdge.note || ''}
                  onChange={(e) => handleUpdateEdge(selectedEdge.id, { note: e.target.value })}
                  placeholder="Giải thích ngắn vì sao 2 nút này liên kết với nhau..."
                />
              </div>

              <div className="mm-quick-row">
                <button
                  type="button"
                  className="btn-secondary-sm mm-quick-btn"
                  onClick={() => handleReverseEdge(selectedEdge.id)}
                >
                  ⇄ Đảo chiều
                </button>
                <button
                  type="button"
                  className="btn-delete mm-quick-btn"
                  onClick={() => handleDeleteEdge(selectedEdge.id)}
                >
                  Xóa quan hệ
                </button>
              </div>
            </div>
          ) : (
            <div className="mm-inspector-body">
              <div className="mm-inspector-head">
                <h2 className="panel-title">Tổng quan</h2>
              </div>

              <div className="field">
                <label htmlFor={mapRenameId}>Tên sơ đồ</label>
                <input
                  id={mapRenameId}
                  type="text"
                  value={activeMap?.name || ''}
                  onChange={(e) => handleRenameActiveMap(e.target.value)}
                  placeholder="Tên sơ đồ..."
                />
              </div>

              <div className="mm-stats-row">
                <div className="mm-stat-box">
                  <strong>{activeMap?.nodes.length || 0}</strong>
                  <span>Nút</span>
                </div>
                <div className="mm-stat-box">
                  <strong>{activeMap?.edges.length || 0}</strong>
                  <span>Quan hệ</span>
                </div>
                <div className="mm-stat-box">
                  <strong>{labelStats.length}</strong>
                  <span>Nhãn</span>
                </div>
              </div>

              {activeMap && activeMap.nodes.length > 0 && (
                <div className="mm-progress-overview">
                  <div className="mm-color-head">
                    <span>Tiến độ</span>
                    <span className="mm-progress-summary">
                      {progressStats[MAX_PROGRESS_LEVEL]?.count || 0}/{activeMap.nodes.length} đã vững
                    </span>
                  </div>

                  <div className="mm-progress-bar" aria-hidden="true">
                    {progressStats.map((item) =>
                      item.count > 0 ? (
                        <span
                          key={item.level}
                          className={`mm-progress-seg is-lv-${item.level}`}
                          style={{
                            flexGrow: item.count,
                            background: item.level === 0 ? '#e2e8f0' : item.fill,
                          }}
                          title={`${item.label}: ${item.count}`}
                        />
                      ) : null,
                    )}
                  </div>

                  <div className="mm-progress-legend" role="group" aria-label="Lọc theo mức tiến độ">
                    {progressStats.map((item) => {
                      const isActive = activeProgressFilter === item.level;
                      return (
                        <button
                          key={item.level}
                          type="button"
                          className={`mm-progress-filter-btn ${isActive ? 'is-active' : ''}`}
                          onClick={() =>
                            setActiveProgressFilter(isActive ? null : item.level)
                          }
                          aria-pressed={isActive}
                        >
                          <span
                            className="mm-progress-dot"
                            style={{ background: item.fill, borderColor: item.dot }}
                            aria-hidden="true"
                          />
                          <span>{item.label}</span>
                          <strong>{item.count}</strong>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Danh sách Câu hỏi lọc / gom góc nhìn trên sơ đồ */}
              <div className="mm-rel-section">
                <div className="mm-q-sec-head">
                  <span className="mm-rel-heading">Câu hỏi ({mapQuestions.length})</span>
                  <button
                    type="button"
                    className="btn-link-reset mm-sync-color-btn"
                    onClick={() => setQuestionDialog({ text: '', nodeIds: [] })}
                  >
                    + Thêm
                  </button>
                </div>

                {mapQuestions.length > 0 ? (
                  <ul className="mm-q-list" role="list">
                    {mapQuestions.map((q) => {
                      const isActive = activeQuestionId === q.id;
                      const linkedIds = Array.isArray(q.nodeIds) ? q.nodeIds : [];
                      const mastered = linkedIds.filter(
                        (nid) => normalizeProgress(nodesById.get(nid)?.progress) >= MAX_PROGRESS_LEVEL,
                      ).length;

                      return (
                        <li key={q.id} className={`mm-q-row ${isActive ? 'is-active' : ''}`}>
                          <button
                            type="button"
                            className="mm-q-row-btn"
                            onClick={() => handleActivateQuestion(q.id)}
                            aria-pressed={isActive}
                          >
                            <span className="mm-q-row-text">
                              <span className="mm-q-mark" aria-hidden="true">?</span>
                              <span>{q.text}</span>
                            </span>
                            <span className="mm-q-row-meta">
                              {linkedIds.length} nút
                              {mastered > 0 ? ` · ${mastered}/${linkedIds.length} vững` : ''}
                            </span>
                          </button>

                          <div className="mm-q-row-actions">
                            <button
                              type="button"
                              className="mm-icon-btn-sm"
                              onClick={() => handleStartPickForQuestion(q.id)}
                              aria-label={`Chọn nút trên đồ thị cho câu hỏi ${q.text}`}
                              title="Chọn nút trực tiếp trên đồ thị"
                            >
                              ◎
                            </button>
                            <button
                              type="button"
                              className="mm-icon-btn-sm"
                              onClick={() => setQuestionDialog(q)}
                              aria-label={`Sửa câu hỏi ${q.text}`}
                              title="Sửa câu hỏi & danh sách nút"
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              className="mm-icon-btn-sm is-danger"
                              onClick={() => handleDeleteQuestion(q.id)}
                              aria-label={`Xóa câu hỏi ${q.text}`}
                              title="Xóa câu hỏi"
                            >
                              ×
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary-sm mm-q-empty-btn"
                    onClick={() => setQuestionDialog({ text: '', nodeIds: [] })}
                  >
                    + Tạo câu hỏi để gom nút
                  </button>
                )}
              </div>

              {activeMap && activeMap.nodes.length > 0 && (
                <div className="mm-rel-section">
                  <div className="mm-q-sec-head">
                    <span className="mm-rel-heading">
                      {activeQuestion
                        ? `Nút trả lời (${overviewNodes.length})`
                        : `Danh sách nút (${overviewNodes.length})`}
                    </span>
                    {activeQuestion && (
                      <button
                        type="button"
                        className="btn-link-reset mm-sync-color-btn"
                        onClick={() => handleActivateQuestion('')}
                      >
                        Xem tất cả
                      </button>
                    )}
                  </div>
                  <ul className="mm-rel-list" role="list">
                    {overviewNodes.map((node) => (
                      <li key={node.id}>
                        <button
                          type="button"
                          className="mm-rel-item"
                          onClick={() => selectNodeInTrail(node.id)}
                        >
                          <span
                            className="mm-node-mini-dot"
                            style={{
                              borderColor: node.color,
                              background: getProgressMeta(node.progress).fill,
                            }}
                            aria-hidden="true"
                          />
                          <span className="mm-rel-target">{node.title || 'Chưa đặt tên'}</span>
                          {node.label && <span className="mm-rel-type">:{node.label}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Modal tạo / sửa Câu hỏi & chọn danh sách nút liên quan */}
      <MindmapQuestionDialog
        open={Boolean(questionDialog)}
        initialQuestion={questionDialog}
        nodes={activeMap?.nodes || []}
        onSave={handleSaveQuestion}
        onClose={() => setQuestionDialog(null)}
      />

      {/* Hộp soạn thảo Ghi chú mở rộng kiểu Tài liệu cho Nút hoặc Node Question */}
      <MindmapNoteDialog
        open={noteModalOpen && Boolean(selectedNode || selectedQuestion)}
        node={selectedNode}
        question={selectedQuestion}
        trailBar={renderNavTrail({ inDialog: true })}
        backToQuestion={selectedNode && activeQuestion ? activeQuestion : null}
        nodeRefs={mapNodeRefs}
        mediaUrls={mediaUrls}
        mediaBusy={mediaBusy}
        maxNoteImages={MAX_NOTE_IMAGES}
        onChangeNote={(targetId, html) => {
          if (selectedQuestion && targetId === selectedQuestion.id) {
            handleUpdateQuestion(targetId, { note: html });
          } else {
            handleUpdateNode(targetId, { note: html });
          }
        }}
        onNavigateNodeRef={handleNavigateNodeRef}
        onSelectQuestion={selectQuestionRoot}
        onAddImages={handleAddNoteImages}
        onRemoveImage={handleRemoveNoteImage}
        onOpenLightbox={(imgObj) => setLightboxImage(imgObj)}
        onClose={() => {
          setNoteModalOpen(false);
          setNoteModalCloseRev((r) => r + 1);
        }}
      />

      {/* Lightbox xem ảnh phóng to dùng native <dialog> (Modern Web Guidance) */}
      <dialog
        ref={lightboxRef}
        className="mm-lightbox"
        closedby="any"
        aria-label={lightboxImage?.title || 'Xem ảnh phóng to'}
        onClose={() => setLightboxImage(null)}
      >
        {lightboxImage && (
          <div className="mm-lightbox-inner">
            <div className="mm-lightbox-bar">
              <span className="mm-lightbox-title">{lightboxImage.title}</span>
              <div className="mm-lightbox-actions">
                {(lightboxImage.nodeId || lightboxImage.questionId) && (
                  <button
                    type="button"
                    className="mm-lightbox-del"
                    onClick={() => {
                      if (lightboxImage.kind === 'question-note' && lightboxImage.questionId) {
                        const targetQ = mapQuestions.find((q) => q.id === lightboxImage.questionId);
                        if (targetQ && lightboxImage.mediaId) {
                          handleRemoveNoteImage(targetQ, lightboxImage.mediaId, 'question');
                        }
                      } else if (lightboxImage.nodeId) {
                        const targetNode = nodesById.get(lightboxImage.nodeId);
                        if (targetNode) {
                          if (lightboxImage.kind === 'avatar') {
                            handleRemoveNodeAvatar(targetNode);
                          } else if (lightboxImage.mediaId) {
                            handleRemoveNoteImage(targetNode, lightboxImage.mediaId, 'node');
                          }
                        }
                      }
                      lightboxRef.current?.close();
                    }}
                  >
                    Xóa ảnh
                  </button>
                )}
                <button
                  type="button"
                  className="mm-lightbox-close"
                  autoFocus
                  onClick={() => lightboxRef.current?.close()}
                  aria-label="Đóng ảnh"
                >
                  ×
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.title}
              className={`mm-lightbox-img ${lightboxImage.kind === 'avatar' ? 'is-avatar' : ''}`}
            />
          </div>
        )}
      </dialog>
    </div>
  );
}
