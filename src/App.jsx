import { useState } from 'react';
import MindmapView from './components/MindmapView.jsx';
import ExpenseView from './components/ExpenseView.jsx';
import HarborLogo from './components/HarborLogo.jsx';

export default function App() {
  // Mặc định mở tab Mindmap trước để phục vụ học tập
  const [activeTab, setActiveTab] = useState('mindmap');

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

      <main>{activeTab === 'mindmap' ? <MindmapView /> : <ExpenseView />}</main>
    </div>
  );
}
