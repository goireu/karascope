import { describe, expect, it } from 'vitest';
import { syllabifyText } from './syllabify';

function texts(line: string, language: Parameters<typeof syllabifyText>[1] = {}): string[] {
  return syllabifyText(line, language).map((syllable) => syllable.text);
}

describe('syllabisation déterministe du navigateur (#79)', () => {
  it('reproduit les règles françaises, élisions et traits d’union', () => {
    expect(texts('Au clair de la lune')).toEqual(['Au', 'clair', 'de', 'la', 'lune']);
    expect(texts('oiseau')).toEqual(['oi', 'seau']);
    expect(texts('cœur, déjà là !')).toEqual(['cœur,', 'dé', 'jà', 'là', '!']);
    expect(texts("l'ami")).toEqual(["l'a", 'mi']);
    expect(texts("L'ÉTÉ")).toEqual(["L'É", 'TÉ']);
    expect(texts("qu'il chante")).toEqual(["qu'il", 'chante']);
    expect(texts("aujourd'hui")).toEqual(['au', "jourd'", 'hui']);
    expect(texts('l’été')).toEqual(['l’é', 'té']);
    expect(texts('chante-t-il')).toEqual(['chante-', 't-', 'il']);
    expect(texts('-a-b')).toEqual(['-a-', 'b']);
    expect(texts('?! ...')).toEqual(['?!', '...']);
  });

  it('gère les langues latines et les écritures par grappes', () => {
    expect(texts('hello world', { language: 'en' })).toEqual(['hel', 'lo', 'world']);
    expect(texts("don't", { language: 'en' })).toEqual(["don'", 't']);
    expect(texts('canción de cuna', { language: 'es' })).toEqual(['can', 'ción', 'de', 'cu', 'na']);
    expect(texts('bella ciao', { language: 'it' })).toEqual(['bel', 'la', 'cia', 'o']);
    expect(texts('こんにちは')).toEqual(['こ', 'ん', 'に', 'ち', 'は']);
    expect(texts('你好，世界')).toEqual(['你', '好，', '世', '界']);
    expect(texts('привет')).toEqual(['привет']);
  });

  it('garantit reconstruction, offsets et absence d’espaces', () => {
    for (const line of [
      'Au clair de la lune, mon ami Pierrot !',
      "L'été où l'on appelle le cœur, déjà là ?",
      "chante-t-il aujourd'hui ? l’homme d’accord",
      'こんにちは、世界！',
      'مَرْحَبًا يا صديقي!',
    ]) {
      const syllables = syllabifyText(line);
      expect(syllables.length).toBeGreaterThan(0);
      let previousEnd = 0;
      for (const syllable of syllables) {
        expect(syllable.text.length).toBeGreaterThan(0);
        expect(syllable.text).not.toMatch(/\s/);
        expect(syllable.end).toBeGreaterThan(syllable.start);
        expect(line.slice(syllable.start, syllable.end)).toBe(syllable.text);
        expect(syllable.start).toBeGreaterThanOrEqual(previousEnd);
        previousEnd = syllable.end;
      }
      expect(syllables.map((syllable) => syllable.text).join('')).toBe(line.replace(/\s+/g, ''));
      expect(syllabifyText(line)).toEqual(syllables);
    }
  });
});
