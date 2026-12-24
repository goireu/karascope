/**
 * Normalise un chemin de base (par exemple `/karascope/`) en chemin utilisable
 * comme `basename` de routeur, sans barre finale — `/` reste `/`.
 */
export function normalizeBasePath(raw: string | undefined): string {
  const trimmed = (raw ?? '/').trim();
  if (trimmed.length === 0 || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailing = withLeading.replace(/\/+$/, '');
  return withoutTrailing.length === 0 ? '/' : withoutTrailing;
}

/** Comme `normalizeBasePath`, mais conserve toujours la barre finale pour les URLs. */
export function normalizeBaseUrl(raw: string | undefined): string {
  const path = normalizeBasePath(raw);
  return path === '/' ? '/' : `${path}/`;
}
