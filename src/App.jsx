import { useEffect, useState } from 'react';
import { loadSavedPin } from './api.js';
import { loadLastRoute, saveLastRoute } from './utils.js';
import HomeView from './components/HomeView.jsx';
import DocsView from './components/DocsView.jsx';
import MindmapView from './components/MindmapView.jsx';
import ExpenseView from './components/ExpenseView.jsx';
import HarborLogo from './components/HarborLogo.jsx';
import SettingsDialog from './components/SettingsDialog.jsx';

const VALID_TABS = new Set(['home', 'docs', 'mindmap', 'expense']);

function getInitialRouteState() {
  if (typeof window === 'undefined') {
    return { tab: 'home', focusQuick: false };
  }
  const params = new URLSearchParams(window.location.search);
  const tabParam = params.get('tab');
  const focusQuick = params.get('quick') === '1';

  // Ưu tiên URL tường minh (?tab=...), nếu không có mới khôi phục trang mở gần nhất trên máy này
  if (tabParam && VALID_TABS.has(tabParam)) {
    return { tab: tabParam, focusQuick };
  }
  const saved = loadLastRoute();
  const savedTab = typeof saved.tab === 'string' && VALID_TABS.has(saved.tab) ? saved.tab : 'home';
  return { tab: savedTab, focusQuick };
}

export default function App() {
  const initial = getInitialRouteState();
  const [activeTab, setActiveTab] = useState(initial.tab);
  const [focusQuick, setFocusQuick] = useState(initial.focusQuick);
  const [targetMapId, setTargetMapId] = useState('');
  const [mindmapResetTick, setMindmapResetTick] = useState(0);
  const [targetDocId, setTargetDocId] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cloudConnected, setCloudConnected] = useState(() => Boolean(loadSavedPin()));
  const [syncRevision, setSyncRevision] = useState(0);

  useEffect(() => {
    saveLastRoute({ tab: activeTab });
  }, [activeTab]);

  function handleSyncChanged(connected) {
    setCloudConnected(Boolean(connected));
    setSyncRevision((n) => n + 1);
  }

  function handleOpenExpense({ focusQuick: shouldFocus = false } = {}) {
    setFocusQuick(shouldFocus);
    setActiveTab('expense');
  }

  function handleOpenMindmap(mapId = '', { resetToLibrary = false } = {}) {
    setTargetMapId(mapId);
    if (!mapId && resetToLibrary) {
      saveLastRoute({ mindmapId: '' });
      setMindmapResetTick((n) => n + 1);
    }
    setActiveTab('mindmap');
  }

  function handleOpenDocs(docId = '') {
    setTargetDocId(docId);
    setActiveTab('docs');
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <button
          type="button"
          className="brand brand-home-btn"
          onClick={() => setActiveTab('home')}
          aria-label="Về màn hình Tổng quan"
        >
          <HarborLogo />
          <div className="brand-text">
            <h1 className="app-title">Aoi Minato</h1>
            <p className="app-subtitle">Không gian học tập &amp; quản lý cá nhân</p>
          </div>
        </button>

        <button
          type="button"
          className="header-settings-btn"
          onClick={() => setSettingsOpen(true)}
          aria-label="Mở cài đặt"
          title={cloudConnected ? 'Cài đặt · Đã kết nối Cloud' : 'Cài đặt · Chưa kết nối Cloud'}
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span
            className={`settings-status-dot ${cloudConnected ? 'is-ok' : 'is-off'}`}
            aria-hidden="true"
          />
        </button>

        <nav className="tab-nav" aria-label="Chuyển chức năng">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'home' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('home')}
            aria-current={activeTab === 'home' ? 'page' : undefined}
          >
            Tổng quan
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'docs' ? 'is-active' : ''}`}
            onClick={() => handleOpenDocs()}
            aria-current={activeTab === 'docs' ? 'page' : undefined}
          >
            Tài liệu
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'mindmap' ? 'is-active' : ''}`}
            onClick={() => handleOpenMindmap('', { resetToLibrary: activeTab === 'mindmap' })}
            aria-current={activeTab === 'mindmap' ? 'page' : undefined}
          >
            Mindmap
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'expense' ? 'is-active' : ''}`}
            onClick={() => handleOpenExpense()}
            aria-current={activeTab === 'expense' ? 'page' : undefined}
          >
            Chi tiêu
          </button>
        </nav>
      </header>

      <main key={syncRevision}>
        {activeTab === 'home' ? (
          <HomeView
            onOpenExpense={handleOpenExpense}
            onOpenMindmap={handleOpenMindmap}
            onOpenDocs={handleOpenDocs}
          />
        ) : activeTab === 'docs' ? (
          <DocsView initialDocId={targetDocId} />
        ) : activeTab === 'mindmap' ? (
          <MindmapView initialMapId={targetMapId} resetSignal={mindmapResetTick} />
        ) : (
          <ExpenseView
            autoFocusQuick={focusQuick}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}
      </main>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSyncChanged={handleSyncChanged}
      />
    </div>
  );
}
