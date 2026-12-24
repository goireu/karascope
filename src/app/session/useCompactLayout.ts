import { useEffect, useState } from 'react';

/**
 * Rupture de la vue compacte : sous 768 px de large, ou en paysage de téléphone
 * (hauteur ≤ 480 px, largeur ≤ 932 px, pointeur grossier pour ne jamais toucher
 * le bureau). À 768 px et plus sur ordinateur, la session reste identique.
 */
export const COMPACT_LAYOUT_QUERY =
  '(max-width: 767px), (max-height: 480px) and (max-width: 932px) and (orientation: landscape) and (pointer: coarse)';

/** Fenêtre visible du couloir en vue compacte, en secondes (entre 1,5 et 2 s). */
export const COMPACT_LANE_WINDOW_SECONDS = 2;

function matchesQuery(query: string): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches
    );
  } catch {
    return false;
  }
}

function subscribeQuery(query: string, onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  let mediaQuery: MediaQueryList;
  try {
    mediaQuery = window.matchMedia(query);
  } catch {
    return () => {};
  }
  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', onChange);
    return () => mediaQuery.removeEventListener('change', onChange);
  }
  if (typeof mediaQuery.addListener === 'function') {
    mediaQuery.addListener(onChange);
    return () => mediaQuery.removeListener(onChange);
  }
  return () => {};
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => matchesQuery(query));

  useEffect(() => {
    const update = () => setMatches(matchesQuery(query));
    update();
    return subscribeQuery(query, update);
  }, [query]);

  return matches;
}

/** Vrai en dessous de 768 px ou en paysage de téléphone : active la vue compacte. */
export function useCompactSessionLayout(): boolean {
  return useMediaQuery(COMPACT_LAYOUT_QUERY);
}

/** Vrai quand l'écran est en portrait (suggestion paysage discrète en vue compacte). */
export function usePortraitOrientation(): boolean {
  const [portrait, setPortrait] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') {
      const byQuery = matchesQuery('(orientation: portrait)');
      if (byQuery) return true;
    }
    return typeof window.innerHeight === 'number' && window.innerHeight >= window.innerWidth;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const update = () => {
      if (typeof window.matchMedia === 'function') {
        setPortrait(matchesQuery('(orientation: portrait)'));
      } else {
        setPortrait(window.innerHeight >= window.innerWidth);
      }
    };
    update();
    return subscribeQuery('(orientation: portrait)', update);
  }, []);

  return portrait;
}
