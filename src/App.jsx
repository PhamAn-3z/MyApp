import { useState } from 'react';
import MindmapView from './components/MindmapView.jsx';
import ExpenseView from './components/ExpenseView.jsx';
import HarborLogo from './components/HarborLogo.jsx';

function getInitialRouteState() {
  if (typeof window === 'undefined') {
    return { tab: 'mindmap', focusQuick: false };
  }
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab') === 'expense' ? 'expense' : 'mindmap';
  const focusQuick = params.get('quick') === '1';
  return { tab, focusQuick };
}

export default function App() {
  const initial = getInitialRouteState();
  const [activeTab, setActiveTab] = useState(initial.tab);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <HarborLogo />
          <div>
            <h1 className="app-title">Aoi Minato</h1>
            <p className="app-subtitle">Không gian học tập &amp; quản lý cá nhân</p>
          </div>
        </div>

        <nav className="tab-nav" aria-label="Chuyển chức năng">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'mindmap' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('mindmap')}
            aria-current={activeTab === 'mindmap' ? 'page' : undefined}
          >
            Mindmap
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'expense' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('expense')}
            aria-current={activeTab === 'expense' ? 'page' : undefined}
          >
            Chi tiêu
          </button>
        </nav>
      </header>

      <main>
        {activeTab === 'mindmap' ? (
          <MindmapView />
        ) : (
          <ExpenseView autoFocusQuick={initial.focusQuick} />
        )}
      </main>
    </div>
  );
}
