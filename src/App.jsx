import { useState } from 'react';
import HomeView from './components/HomeView.jsx';
import MindmapView from './components/MindmapView.jsx';
import ExpenseView from './components/ExpenseView.jsx';
import HarborLogo from './components/HarborLogo.jsx';

function getInitialRouteState() {
  if (typeof window === 'undefined') {
    return { tab: 'home', focusQuick: false };
  }
  const params = new URLSearchParams(window.location.search);
  const tabParam = params.get('tab');
  const tab =
    tabParam === 'expense' ? 'expense' : tabParam === 'mindmap' ? 'mindmap' : 'home';
  const focusQuick = params.get('quick') === '1';
  return { tab, focusQuick };
}

export default function App() {
  const initial = getInitialRouteState();
  const [activeTab, setActiveTab] = useState(initial.tab);
  const [focusQuick, setFocusQuick] = useState(initial.focusQuick);
  const [targetMapId, setTargetMapId] = useState('');

  function handleOpenExpense({ focusQuick: shouldFocus = false } = {}) {
    setFocusQuick(shouldFocus);
    setActiveTab('expense');
  }

  function handleOpenMindmap(mapId = '') {
    setTargetMapId(mapId);
    setActiveTab('mindmap');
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
            className={`tab-btn ${activeTab === 'mindmap' ? 'is-active' : ''}`}
            onClick={() => handleOpenMindmap()}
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

      <main>
        {activeTab === 'home' ? (
          <HomeView
            onOpenExpense={handleOpenExpense}
            onOpenMindmap={handleOpenMindmap}
          />
        ) : activeTab === 'mindmap' ? (
          <MindmapView initialMapId={targetMapId} />
        ) : (
          <ExpenseView autoFocusQuick={focusQuick} />
        )}
      </main>
    </div>
  );
}
