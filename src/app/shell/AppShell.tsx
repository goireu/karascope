import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { loadPreferences, subscribePreferences } from '../../storage';
import { NAV_ITEMS, pageTitleForPath } from '../routes';
import { useCompactSessionLayout } from '../session/useCompactLayout';
import { IconHome, IconMic, IconSliders } from './icons';
import { PwaUpdatePrompt } from './PwaUpdatePrompt';

const NAV_ICONS: Record<string, typeof IconHome> = {
  '/': IconHome,
  '/session': IconMic,
  '/reglages': IconSliders,
};

function BrandMark() {
  return (
    <svg
      className="brand-mark"
      width="38"
      height="38"
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="brand-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1b2440" />
          <stop offset="1" stopColor="#0b1020" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#brand-bg)" />
      <path
        d="M12 38h8l5-14 7 22 6-18 5 10h9"
        fill="none"
        stroke="#8ea6ff"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="47" cy="20" r="6" fill="#ffc266" />
      <path d="M47 26v10" stroke="#ffc266" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Coque de l'application : lien d'évitement, en-tête avec navigation, contenu
 * principal focalisable et pied de page. Le titre du document suit la route.
 */
export function AppShell() {
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const previousPathname = useRef(location.pathname);
  const title = pageTitleForPath(location.pathname);
  const [preferences, setPreferences] = useState(() => loadPreferences());
  const compactLayout = useCompactSessionLayout();

  useEffect(() => {
    document.title = `${title} — Karascope`;
  }, [title]);

  useEffect(() => subscribePreferences(setPreferences), []);

  useEffect(() => {
    // Au premier chargement, le focus reste sur le document (le lien d'évitement est le
    // premier arrêt de tabulation). Après une navigation interne, on place le focus sur
    // le contenu principal pour que les lecteurs d'écran annoncent le nouvel écran.
    if (previousPathname.current === location.pathname) return;
    previousPathname.current = location.pathname;
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <div
      className="app-shell"
      data-layout={compactLayout ? 'compact' : 'desktop'}
      data-reduced-motion={preferences.reducedMotion ? 'true' : 'false'}
      data-high-contrast={preferences.highContrast ? 'true' : 'false'}
    >
      <a className="skip-link" href="#contenu">
        Aller au contenu principal
      </a>

      <header className="app-header">
        <div className="app-header__inner">
          <Link to="/" className="brand" aria-label="Karascope — Accueil">
            <BrandMark />
            <span className="brand__name">
              Kara<span className="brand__accent">scope</span>
            </span>
          </Link>

          <nav className="app-nav" aria-label="Navigation principale">
            {NAV_ITEMS.map((item) => {
              const Icon = NAV_ICONS[item.to] ?? IconHome;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `app-nav__link${isActive ? ' app-nav__link--active' : ''}`
                  }
                >
                  <Icon size={18} className="app-nav__icon" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>
      </header>

      <main id="contenu" className="app-main" ref={mainRef} tabIndex={-1}>
        <Outlet />
      </main>

      <footer className="app-footer">
        <div className="app-footer__inner">
          <p>Karascope — vos fichiers et votre voix restent dans votre navigateur.</p>
          <p className="app-footer__meta">v1.0</p>
        </div>
      </footer>
      <PwaUpdatePrompt />
    </div>
  );
}
