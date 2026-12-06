import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { can, useAuth } from '../auth/AuthContext';
import { MenuIcon } from '../components/Icons';
import { Logo } from '../components/ui';
import { VerifyBanner } from './VerifyBanner';

export function TopNav() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [loc.pathname]);
  const c = can(user);

  return (
    <header className={`topnav${open ? ' open' : ''}`}>
      <Logo />
      <button className="btn white-outline sm menu-btn" aria-expanded={open} aria-label="Menu" onClick={() => setOpen((o) => !o)}>
        <MenuIcon />
      </button>
      <nav className="links" aria-label="Main">
        <NavLink to="/" end>
          Home
        </NavLink>
        <NavLink to="/check">URL Checker</NavLink>
        <NavLink to="/learn">Learn</NavLink>
        <NavLink to="/quizzes">Quizzes</NavLink>
        <NavLink to="/report">Report a site</NavLink>
      </nav>
      <div className="actions">
        {user ? (
          <>
            {c.admin && (
              <Link className="btn white-outline sm" to="/admin">
                Admin
              </Link>
            )}
            <Link className="btn white sm" to="/dashboard">
              Dashboard
            </Link>
            <button
              className="btn white-outline sm"
              onClick={async () => {
                await logout();
                nav('/');
              }}
            >
              Log out
            </button>
          </>
        ) : (
          <>
            <Link className="btn white-outline" to="/login" state={{ from: loc.pathname + loc.search }}>
              Sign in
            </Link>
            <Link className="btn white" to="/register">
              Sign up
            </Link>
          </>
        )}
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <span>Sentry · Phishing Detection and Cybersecurity Awareness Platform</span>
      <span>
        <Link to="/check">URL Checker</Link> · <Link to="/learn">Learn</Link> · <Link to="/quizzes">Quizzes</Link> · <Link to="/privacy">Privacy notice</Link>
      </span>
    </footer>
  );
}

export function PublicLayout() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <TopNav />
      <VerifyBanner />
      <main id="main" style={{ flex: 1 }}>
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
