import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useOverview } from '../../features/overview/hooks.ts';
import { config } from '../../config.ts';
import { Button } from '../ui/Button.tsx';
import { ApiStatus } from './ApiStatus.tsx';
import { Logo } from './Logo.tsx';

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/resources', label: 'Resources', end: false },
  { to: '/alerts', label: 'Alert rules', end: false },
  { to: '/incidents', label: 'Incidents', end: false },
] as const;

export function AppShell() {
  // The menu is open for a specific path, so navigating closes it without an effect.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const location = useLocation();
  const open = openFor === location.pathname;
  const setOpen = (value: boolean) => setOpenFor(value ? location.pathname : null);
  const overview = useOverview();
  const active = overview.data?.incidents.active ?? 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpenFor(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="bezel">
        <Button
          className="bezel__menu"
          variant="ghost"
          iconOnly
          aria-label={open ? 'Close navigation' : 'Open navigation'}
          aria-expanded={open}
          aria-controls="primary-nav"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
        </Button>
        <NavLink to="/" className="brand" aria-label="CloudPulse home">
          <Logo />
          CloudPulse
        </NavLink>
        <nav className="nav-panel" id="primary-nav" aria-label="Primary" data-open={open}>
          <ul className="nav">
            {NAV.map(({ to, label, end }) => (
              <li key={to}>
                <NavLink to={to} end={end} className="nav__link">
                  {label}
                  {to === '/incidents' && active > 0 && (
                    <span className="nav__count" aria-label={`${active} active incidents`}>
                      {active}
                    </span>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <ApiStatus />
      </header>
      <div className="scrim" data-open={open} onClick={() => setOpenFor(null)} aria-hidden="true" />

      <main className="main" id="main" tabIndex={-1}>
        <Outlet />
      </main>

      <footer className="statusline">
        <p>
          Local development build. There is <strong>no authentication</strong>; do not expose this
          dashboard or its API to an untrusted network.
        </p>
        <span>
          Environment: <strong>{config.environment}</strong>
        </span>
      </footer>
    </div>
  );
}
