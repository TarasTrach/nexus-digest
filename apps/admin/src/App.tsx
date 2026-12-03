import { useState } from 'react';
import { useAuth } from './auth';
import { LoginPage } from './pages/LoginPage';
import { UsersPage } from './pages/UsersPage';
import { SegmentsPage } from './pages/SegmentsPage';

type Tab = 'segments' | 'users';

function IconSegments() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7.5 12 3l9 4.5-9 4.5z" />
      <path d="m3 12 9 4.5L21 12" />
      <path d="m3 16.5 9 4.5 9-4.5" />
    </svg>
  );
}

function IconUsers() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 19v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 19v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13A4 4 0 0 1 16 11" />
    </svg>
  );
}

function IconLogout() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

export function App() {
  const { token, signOut } = useAuth();
  const [tab, setTab] = useState<Tab>('segments');

  if (!token) return <LoginPage />;

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">N</div>
          <div className="brand-name">
            Nexus <span>Admin</span>
          </div>
        </div>
        <nav className="nav">
          <button
            className={`nav-link ${tab === 'segments' ? 'active' : ''}`}
            onClick={() => setTab('segments')}
          >
            <IconSegments />
            Segments
          </button>
          <button
            className={`nav-link ${tab === 'users' ? 'active' : ''}`}
            onClick={() => setTab('users')}
          >
            <IconUsers />
            Users
          </button>
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-foot">
          <button className="nav-link" onClick={signOut}>
            <IconLogout />
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">{tab === 'users' ? <UsersPage /> : <SegmentsPage />}</main>
    </div>
  );
}
