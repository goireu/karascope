import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function publicFile(path: string): Buffer {
  return readFileSync(resolve(process.cwd(), 'public', path));
}

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface Manifest {
  name: string;
  short_name: string;
  theme_color: string;
  display: string;
  start_url: string;
  icons: ManifestIcon[];
}

describe('manifeste et icônes PWA (#43)', () => {
  it('fournit nom, nom court, couleur de thème, affichage standalone et icônes valides', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), 'public', 'manifest.webmanifest'), 'utf8'),
    ) as Manifest;
    expect(manifest.name).toMatch(/Karascope/);
    expect(manifest.short_name).toBe('Karascope');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./');
    expect((manifest as Manifest & { scope?: string }).scope).toBe('./');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);
    expect(manifest.icons.some((icon) => icon.purpose === 'any')).toBe(true);

    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      const match = icon.sizes.match(/^(\d+)x(\d+)$/);
      expect(match).not.toBeNull();
      const expectedWidth = Number(match?.[1]);
      const expectedHeight = Number(match?.[2]);
      expect(icon.src).toMatch(/^icons\/[a-z0-9-]+\.png$/);
      const png = publicFile(icon.src);
      expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(png.readUInt32BE(16)).toBe(expectedWidth);
      expect(png.readUInt32BE(20)).toBe(expectedHeight);
    }
  });

  it('déclare le manifeste et les icônes dans le document HTML', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('rel="manifest" href="%BASE_URL%manifest.webmanifest"');
    expect(html).toContain('rel="apple-touch-icon" href="%BASE_URL%icons/icon-192.png"');
    expect(html).toContain('name="theme-color" content="#0b1020"');
  });
});
