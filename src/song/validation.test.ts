import { describe, expect, it } from 'vitest';
import { invalidChartFixtures, validChart, validMinimalChart } from './__fixtures__/charts';
import type { Chart } from './types';
import {
  assertValidChart,
  ChartValidationError,
  formatFieldPath,
  validateChart,
} from './validation';

describe('validateChart', () => {
  it('accepte une partition valide et retourne l’objet typé complet', () => {
    const result = validateChart(validChart);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual(validChart);
      expect(result.value.notes).toHaveLength(5);
      expect(result.value.lyrics?.[0]?.words).toHaveLength(3);
      expect(result.value.pitchCurve?.[0]?.hz).toBe(261.63);
    }
  });

  it('accepte une partition minimale sans sections optionnelles', () => {
    const result = validateChart(validMinimalChart);
    expect(result).toEqual({ ok: true, value: validMinimalChart });
  });

  it('conserve les temps en secondes flottantes sans arrondi', () => {
    const chart: Chart = {
      schemaVersion: 1,
      id: 'flottants',
      title: 'Flottants',
      duration: 3.123456,
      notes: [{ start: 0.123456, end: 2.987654, midi: 69 }],
      pitchCurve: [{ t: 1.234567, hz: 439.8765, confidence: 0.123 }],
    };
    const result = validateChart(chart);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.notes[0]?.start).toBe(0.123456);
      expect(result.value.notes[0]?.end).toBe(2.987654);
      expect(result.value.pitchCurve?.[0]?.t).toBe(1.234567);
    }
  });

  it('retourne la partition nettoyée (espaces de début et fin retirés)', () => {
    const result = validateChart({
      ...validMinimalChart,
      id: '  nettoyee  ',
      title: '  Titre propre  ',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.id).toBe('nettoyee');
      expect(result.value.title).toBe('Titre propre');
    }
  });

  describe.each(invalidChartFixtures)('$name — $rule', (fixture) => {
    it(`échoue avec un message français citant ${fixture.expectedPath}`, () => {
      const result = validateChart(fixture.chart);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        const match = result.errors.find((error) => error.path === fixture.expectedPath);
        expect(match, JSON.stringify(result.errors, null, 2)).toBeDefined();
        expect(match?.message).toMatch(fixture.expectedMessage);
        expect(match?.message).toContain(fixture.expectedPath);
      }
    });
  });

  it('accepte des notes triées qui se chevauchent légèrement', () => {
    const chart = {
      ...validChart,
      notes: [
        { start: 0.5, end: 2, midi: 60 },
        { start: 1, end: 2.5, midi: 62 },
      ],
    };
    const result = validateChart(chart);
    expect(result.ok).toBe(true);
  });
});

describe('assertValidChart', () => {
  it('retourne la partition valide', () => {
    expect(assertValidChart(validMinimalChart)).toEqual(validMinimalChart);
  });

  it('lève ChartValidationError avec le détail des problèmes', () => {
    expect(() =>
      assertValidChart({
        ...validMinimalChart,
        notes: [{ start: 2, end: 1, midi: 200 }],
      }),
    ).toThrow(ChartValidationError);

    try {
      assertValidChart({
        ...validMinimalChart,
        notes: [{ start: 2, end: 1, midi: 200 }],
      });
      expect.unreachable('La validation aurait dû échouer.');
    } catch (error) {
      expect(error).toBeInstanceOf(ChartValidationError);
      const validationError = error as ChartValidationError;
      expect(validationError.issues.map((issue) => issue.path)).toEqual(
        expect.arrayContaining(['notes[0].end', 'notes[0].midi']),
      );
      expect(validationError.message).toContain('Partition invalide');
      expect(validationError.message).toContain('notes[0].midi');
    }
  });
});

describe('formatFieldPath', () => {
  it('formate les chemins imbriqués avec index', () => {
    expect(formatFieldPath(['lyrics', 2, 'words', 0, 'start'])).toBe('lyrics[2].words[0].start');
    expect(formatFieldPath([])).toBe('chart');
  });
});
