import { describe, expect, it } from 'vitest';
import { normalizeBasePath, normalizeBaseUrl } from './basePath';

describe('chemins de base (#51)', () => {
  it('normalise les bases racine, sous-chemin et sans barre initiale', () => {
    expect(normalizeBasePath('/')).toBe('/');
    expect(normalizeBasePath('/karascope/')).toBe('/karascope');
    expect(normalizeBasePath('/karascope')).toBe('/karascope');
    expect(normalizeBasePath('karascope/')).toBe('/karascope');
    expect(normalizeBasePath('/a/b//')).toBe('/a/b');
    expect(normalizeBasePath('')).toBe('/');
    expect(normalizeBasePath(undefined)).toBe('/');
  });

  it('conserve une barre finale pour les URLs de ressources', () => {
    expect(normalizeBaseUrl('/')).toBe('/');
    expect(normalizeBaseUrl('/karascope')).toBe('/karascope/');
    expect(normalizeBaseUrl('/karascope/')).toBe('/karascope/');
    expect(normalizeBaseUrl('karascope')).toBe('/karascope/');
    expect(normalizeBaseUrl('')).toBe('/');
  });
});
