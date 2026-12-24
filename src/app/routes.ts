export interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Accueil', end: true },
  { to: '/session', label: 'Session' },
  { to: '/reglages', label: 'Réglages' },
];

const PAGE_TITLES: Record<string, string> = {
  '/': 'Accueil',
  '/session': 'Session de chant',
  '/import': 'Importer une chanson',
  '/reglages': 'Réglages',
  '/stockage': 'Stockage',
  '/bienvenue': 'Installation',
  '/tuner': 'Tuner',
};

export function normalizePath(pathname: string): string {
  if (pathname.length === 0) return '/';
  const withoutTrailingSlash = pathname.replace(/\/+$/, '');
  return withoutTrailingSlash.length === 0 ? '/' : withoutTrailingSlash;
}

export function pageTitleForPath(pathname: string): string {
  return PAGE_TITLES[normalizePath(pathname)] ?? 'Page introuvable';
}
