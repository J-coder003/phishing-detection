import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { can, useAuth } from '../auth/AuthContext';
import {
  BanIcon,
  BookIcon,
  ChartIcon,
  ClockIcon,
  FlagIcon,
  FolderIcon,
  GearIcon,
  HomeIcon,
  LinkIcon,
  ListIcon,
  LogoutIcon,
  MenuIcon,
  QuizIcon,
  SearchIcon,
  ShieldIcon,
  SlidersIcon,
  TargetIcon,
  UsersIcon,
  XIcon,
} from '../components/Icons';
import { Logo } from '../components/ui';
import { VerifyBanner } from './VerifyBanner';

interface Item {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
  show?: boolean;
}

function Shell({ items, admin, footer }: { items: (Item | string)[]; admin?: boolean; footer?: ReactNode }) {
  const { logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [loc.pathname]);

  return (
    <div className={`shell${open ? ' open' : ''}`}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className="shell-top">
        <Logo admin={admin} to={admin ? '/admin' : '/dashboard'} />
        <button className="btn white-outline sm" aria-label="Menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? <XIcon /> : <MenuIcon />}
        </button>
      </div>
      <aside className="sidebar" aria-label={admin ? 'Admin navigation' : 'Account navigation'}>
        <Logo admin={admin} to={admin ? '/admin' : '/dashboard'} />
        <nav style={{ display: 'contents' }}>
          {items.map((it, i) =>
            typeof it === 'string' ? (
              <div className="nav-label" key={i}>
                {it}
              </div>
            ) : it.show === false ? null : (
              <NavLink key={it.to} to={it.to} end={it.end}>
                {it.icon}
                {it.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="spacer" />
        {footer}
        <button
          className="link"
          onClick={async () => {
            await logout();
            nav('/');
          }}
        >
          <LogoutIcon />
          Log out
        </button>
      </aside>
      <div style={{ minWidth: 0 }}>
        <VerifyBanner />
        <main id="main" className="shell-main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** Signed-in user area (design screen 3). */
export function UserLayout() {
  const { user } = useAuth();
  const c = can(user);
  return (
    <Shell
      items={[
        { to: '/dashboard', label: 'Overview', icon: <HomeIcon />, end: true },
        { to: '/check', label: 'URL Checker', icon: <LinkIcon /> },
        { to: '/history', label: 'Scan History', icon: <ClockIcon /> },
        { to: '/learn', label: 'Learn', icon: <BookIcon /> },
        { to: '/quizzes', label: 'Quizzes', icon: <QuizIcon /> },
        { to: '/progress', label: 'My Progress', icon: <TargetIcon /> },
        { to: '/my-reports', label: 'My Reports', icon: <FlagIcon /> },
        { to: '/settings', label: 'Settings', icon: <GearIcon /> },
      ]}
      footer={
        c.admin ? (
          <NavLink to="/admin">
            <ShieldIcon />
            Admin console
          </NavLink>
        ) : null
      }
    />
  );
}

/** Admin console (design screen 5). Nav items follow the permission matrix (§3). */
export function AdminLayout() {
  const { user } = useAuth();
  const c = can(user);
  return (
    <Shell
      admin
      items={[
        { to: '/admin', label: 'Dashboard', icon: <ChartIcon />, end: true },
        ...(c.security
          ? [
              'Security',
              { to: '/admin/rules', label: 'Detection rules', icon: <SlidersIcon /> },
              { to: '/admin/scoring', label: 'Scoring', icon: <TargetIcon /> },
              { to: '/admin/reports', label: 'Reports', icon: <FlagIcon /> },
              { to: '/admin/blocklist', label: 'Blocklist', icon: <BanIcon /> },
              { to: '/admin/scans', label: 'All scans', icon: <SearchIcon /> },
            ]
          : []),
        ...(c.content
          ? [
              'Content',
              { to: '/admin/articles', label: 'Articles', icon: <BookIcon /> },
              { to: '/admin/quizzes', label: 'Quizzes', icon: <QuizIcon /> },
              { to: '/admin/categories', label: 'Categories', icon: <FolderIcon /> },
            ]
          : []),
        ...(c.users || c.audit ? ['System'] : []),
        { to: '/admin/users', label: 'Users', icon: <UsersIcon />, show: c.users },
        { to: '/admin/settings', label: 'Settings', icon: <GearIcon />, show: c.settings },
        { to: '/admin/audit', label: 'Audit log', icon: <ListIcon />, show: c.audit },
      ]}
      footer={
        <NavLink to="/dashboard">
          <HomeIcon />
          Back to my account
        </NavLink>
      }
    />
  );
}
