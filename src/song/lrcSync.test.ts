import { describe, expect, it } from 'vitest';
import { parseLrc } from './lrc';
import {
  LRC_FINE_STEP_SECONDS,
  LRC_TAP_MIN_GAP_SECONDS,
  adjustLineTime,
  exportSyncLrc,
  formatLrcTimestamp,
  isSyncComplete,
  parseSyncLines,
  previewSyncIndex,
  remainingSyncLines,
  tapNextLine,
} from './lrcSync';

describe('Assistant LRC tap-to-sync — moteur pur (#62)', () => {
  it('colle un texte en lignes ordonnées non vides et retire horodatages/tags existants', () => {
    const lines = parseSyncLines(
      '\uFEFF[ti:Test]\r\n  Premier   vers  \r\n\r\n[00:12.30] Deuxième vers\r\nTroisième\n',
    );
    expect(lines.map((line) => line.text)).toEqual(['Premier vers', 'Deuxième vers', 'Troisième']);
    expect(lines.every((line) => line.time === null)).toBe(true);
    expect(parseSyncLines('   \n\n')).toEqual([]);
    expect(parseSyncLines(null as unknown as string)).toEqual([]);
  });

  it('horodate chaque ligne avec l’horloge de lecture sans temps négatif ni doublon', () => {
    let lines = parseSyncLines('Un\nDeux\nTrois');
    lines = tapNextLine(lines, 3.247, 30).lines;
    expect(lines[0]).toEqual({ text: 'Un', time: 3.25 });
    expect(previewSyncIndex(lines, 3.2)).toBe(-1);
    expect(previewSyncIndex(lines, 3.25)).toBe(0);

    // Tap rapide au même instant : espace minimal documenté, non bloquant.
    const rapid = tapNextLine(lines, 3.25, 30);
    expect(rapid.stampedIndex).toBe(1);
    expect(rapid.lines[1]).toEqual({ text: 'Deux', time: 3.3 });
    expect(rapid.time).toBeCloseTo(3.25 + LRC_TAP_MIN_GAP_SECONDS, 5);

    // Temps négatif/NaN borné à 0 ; temps au-delà de la durée borné à la durée.
    let negative = parseSyncLines('A\nB');
    negative = tapNextLine(negative, -5, 20).lines;
    expect(negative[0]?.time).toBe(0);
    negative = tapNextLine(negative, 99, 20).lines;
    expect(negative[1]?.time).toBe(20);
    expect(remainingSyncLines(negative)).toBe(0);
    expect(isSyncComplete(negative)).toBe(true);

    const extra = tapNextLine(negative, 5, 20);
    expect(extra.stampedIndex).toBe(-1);
    expect(extra.time).toBeNull();
  });

  it('accepte des taps rapides successifs sans perdre de ligne', () => {
    let lines = parseSyncLines('Ligne 1\nLigne 2\nLigne 3\nLigne 4');
    for (let index = 0; index < 4; index += 1) {
      const result = tapNextLine(lines, 10, 60);
      expect(result.stampedIndex).toBe(index);
      lines = result.lines;
    }
    expect(lines.map((line) => line.time)).toEqual([10, 10.05, 10.1, 10.15]);
    expect(remainingSyncLines(lines)).toBe(0);
  });

  it('ajuste finement par pas de 0,05 s sans casser l’ordre ni sortir des bornes', () => {
    let lines = parseSyncLines('A\nB\nC');
    lines = tapNextLine(lines, 1, 10).lines;
    lines = tapNextLine(lines, 2, 10).lines;
    lines = tapNextLine(lines, 3, 10).lines;
    const plus = adjustLineTime(lines, 1, LRC_FINE_STEP_SECONDS, 10);
    expect(plus[1]?.time).toBeCloseTo(2 + LRC_FINE_STEP_SECONDS, 5);
    // Un ajustement négatif excessif reste borné par la ligne précédente.
    const blockedDown = adjustLineTime(lines, 1, -100, 10);
    expect(blockedDown[1]?.time).toBe(lines[0]?.time);
    // Un ajustement positif excessif reste borné par la ligne suivante.
    const blockedUp = adjustLineTime(lines, 1, 100, 10);
    expect(blockedUp[1]?.time).toBe(lines[2]?.time);
    // Sans voisin suivant, borne à la durée.
    const lastUp = adjustLineTime(lines, 2, 100, 10);
    expect(lastUp[2]?.time).toBe(10);
    // Ligne non horodatée : inchangée.
    const untouched = adjustLineTime(parseSyncLines('A'), 0, 1, 10);
    expect(untouched[0]?.time).toBeNull();
  });

  it('exporte un LRC relu sans erreur par le parseur, avec métadonnées et centièmes', () => {
    let lines = parseSyncLines('Première ligne\nDeuxième ligne');
    lines = tapNextLine(lines, 1.234, 30).lines;
    lines = tapNextLine(lines, 12.5, 30).lines;
    const lrc = exportSyncLrc(lines, { title: 'Chanson', artist: 'Artiste' });
    expect(lrc).toContain('[ti:Chanson]');
    expect(lrc).toContain('[ar:Artiste]');
    expect(lrc).toContain('[00:01.23] Première ligne');
    expect(lrc).toContain('[00:12.50] Deuxième ligne');
    const parsed = parseLrc(lrc);
    expect(parsed.metadata.title).toBe('Chanson');
    expect(parsed.metadata.artist).toBe('Artiste');
    expect(parsed.lines.map((line) => line.text)).toEqual(['Première ligne', 'Deuxième ligne']);
    expect(parsed.lines[0]?.start).toBeCloseTo(1.23, 5);
    expect(parsed.lines[1]?.start).toBeCloseTo(12.5, 5);
    expect(formatLrcTimestamp(59.999)).toBe('[01:00.00]');
    expect(formatLrcTimestamp(-2)).toBe('[00:00.00]');
  });

  it('refuse l’export sans parole ou avec des lignes non horodatées', () => {
    expect(() => exportSyncLrc([])).toThrow(/Aucune parole/);
    const lines = parseSyncLines('Une\nDeux');
    expect(() => exportSyncLrc(lines)).toThrow(/2 lignes sans horodatage/);
    const one = tapNextLine(lines, 1, 10).lines;
    expect(() => exportSyncLrc(one)).toThrow(/1 ligne sans horodatage/);
  });
});

describe('Assistant LRC tap-to-sync — filtrage des paroles', () => {
  it('filtre le texte collé et supprime les lignes uniquement emoji', () => {
    const lines = parseSyncLines('<i>Bonjour</i> 😀\n🎉✨\nL’été &amp; l’hiver\n{\\an8}Привет');
    expect(lines).toEqual([
      { text: 'Bonjour', time: null },
      { text: 'L’été & l’hiver', time: null },
      { text: 'Привет', time: null },
    ]);
  });

  it('filtre l’export LRC, y compris les métadonnées et les lignes fournies', () => {
    const lines = [
      { text: '<i>Premier</i> 😀 vers', time: 1.25 },
      { text: '🎉', time: 2 },
      { text: 'Deuxième &amp; vers', time: 3.5 },
    ];
    const lrc = exportSyncLrc(lines, { title: 'Titre 🎵', artist: '<b>Artiste</b>' });
    expect(lrc).toContain('[ti:Titre]');
    expect(lrc).toContain('[ar:Artiste]');
    expect(lrc).toContain('[00:01.25] Premier vers');
    expect(lrc).toContain('[00:03.50] Deuxième & vers');
    expect(lrc).not.toContain('🎉');
    expect(parseLrc(lrc).lines.map((line) => line.text)).toEqual([
      'Premier vers',
      'Deuxième & vers',
    ]);
    expect(() => exportSyncLrc([{ text: '😀🎉', time: 1 }], { title: 'Titre' })).toThrow(
      /Aucune parole à exporter/,
    );
  });
});
