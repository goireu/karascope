import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Alignment, Chart } from './types';
import { validateChart } from './validation';

const validAlignedFixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'tools', 'chart', 'tests', 'fixtures', 'alignment-valid.json'),
    'utf8',
  ),
) as Chart;

function cloneFixture(): Chart {
  return JSON.parse(JSON.stringify(validAlignedFixture)) as Chart;
}

describe('modèle d’alignement syllabique rétrocompatible (#73)', () => {
  it('accepte la fixture partagée libre de droits avec le vrai validateChart', () => {
    const result = validateChart(validAlignedFixture);
    expect(result).toEqual({ ok: true, value: validAlignedFixture });
    if (result.ok) {
      expect(result.value.alignment?.lines).toHaveLength(2);
      expect(result.value.alignment?.lines[1]?.syllables[1]?.melisma).toBe(true);
      expect(result.value.alignment?.lines[1]?.syllables[1]?.noteIndices).toEqual([5, 6]);
    }
  });

  it('laisse valides à l’identique les partitions sans alignement et garde schemaVersion 1', () => {
    const minimal: Chart = {
      schemaVersion: 1,
      id: 'sans-alignement',
      title: 'Sans alignement',
      duration: 1,
      notes: [{ start: 0, end: 1, midi: 60 }],
    };
    const before = JSON.stringify(minimal);
    const result = validateChart(minimal);
    expect(result).toEqual({ ok: true, value: minimal });
    expect(JSON.stringify(minimal)).toBe(before);
    expect(validateChart({ ...minimal, schemaVersion: 2 })).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ path: 'schemaVersion' })],
    });
  });

  it('accepte le partage documenté d’une note courte entre syllabes consécutives', () => {
    const chart: Chart = {
      schemaVersion: 1,
      id: 'note-courte',
      title: 'Note courte',
      duration: 2,
      lyrics: [{ start: 1, end: 2, text: 'La la' }],
      notes: [{ start: 1, end: 2, midi: 60 }],
      alignment: {
        version: 1,
        engine: 'deterministic-dp-v1',
        lines: [
          {
            lyricIndex: 0,
            text: 'La la',
            start: 1,
            end: 2,
            syllables: [
              {
                text: 'La',
                start: 1,
                end: 1.5,
                noteIndices: [0],
                melisma: false,
                confidence: 0.6,
                textStart: 0,
                textEnd: 2,
              },
              {
                text: 'la',
                start: 1.5,
                end: 2,
                noteIndices: [0],
                melisma: false,
                confidence: 0.6,
                textStart: 3,
                textEnd: 5,
              },
            ],
          },
        ],
      },
    };
    expect(validateChart(chart)).toEqual({ ok: true, value: chart });
  });

  it.each([
    {
      name: 'bornes inverses',
      mutate: (chart: Chart) => {
        const syllable = chart.alignment!.lines[0]!.syllables[0]!;
        syllable.end = syllable.start;
      },
      path: 'alignment.lines[0].syllables[0].end',
      message: /strictement postérieure/,
    },
    {
      name: 'note inexistante',
      mutate: (chart: Chart) => {
        chart.alignment!.lines[0]!.syllables[0]!.noteIndices = [99];
      },
      path: 'alignment.lines[0].syllables[0].noteIndices[0]',
      message: /n'existe pas/,
    },
    {
      name: 'doublon de note',
      mutate: (chart: Chart) => {
        chart.alignment!.lines[0]!.syllables[0]!.noteIndices = [0, 0];
      },
      path: 'alignment.lines[0].syllables[0].noteIndices[1]',
      message: /uniques/,
    },
    {
      name: 'mélisme non consécutif',
      mutate: (chart: Chart) => {
        const syllable = chart.alignment!.lines[0]!.syllables[0]!;
        syllable.noteIndices = [0, 2];
        syllable.melisma = true;
      },
      path: 'alignment.lines[0].syllables[0].noteIndices[1]',
      message: /consécutives/,
    },
    {
      name: 'indicateur de mélisme incohérent',
      mutate: (chart: Chart) => {
        chart.alignment!.lines[0]!.syllables[0]!.melisma = true;
      },
      path: 'alignment.lines[0].syllables[0].melisma',
      message: /incohérent/,
    },
    {
      name: 'champ confiance manquant',
      mutate: (chart: Chart) => {
        delete (
          chart.alignment!.lines[0]!.syllables[0] as Partial<
            Alignment['lines'][number]['syllables'][number]
          >
        ).confidence;
      },
      path: 'alignment.lines[0].syllables[0].confidence',
      message: /compris entre 0 et 1|doit être un nombre/,
    },
    {
      name: 'champ noteIndices manquant',
      mutate: (chart: Chart) => {
        delete (
          chart.alignment!.lines[0]!.syllables[0] as Partial<
            Alignment['lines'][number]['syllables'][number]
          >
        ).noteIndices;
      },
      path: 'alignment.lines[0].syllables[0].noteIndices',
      message: /tableau d'index/,
    },
    {
      name: 'chevauchement incompatible',
      mutate: (chart: Chart) => {
        const syllable = chart.alignment!.lines[0]!.syllables[1]!;
        syllable.start = 0.2;
        syllable.end = 0.9;
      },
      path: 'alignment.lines[0].syllables[1].start',
      message: /chevauchement/,
    },
    {
      name: 'ligne de paroles inexistante',
      mutate: (chart: Chart) => {
        chart.alignment!.lines[0]!.lyricIndex = 5;
      },
      path: 'alignment.lines[0].lyricIndex',
      message: /n'existe pas/,
    },
    {
      name: 'texte différent de la ligne référencée',
      mutate: (chart: Chart) => {
        chart.alignment!.lines[0]!.text = 'Autre texte';
      },
      path: 'alignment.lines[0].text',
      message: /ne correspond pas/,
    },
    {
      name: 'bornes de texte incohérentes',
      mutate: (chart: Chart) => {
        chart.alignment!.lines[0]!.syllables[0]!.textEnd = 1;
      },
      path: 'alignment.lines[0].syllables[0].text',
      message: /bornes/,
    },
    {
      name: 'version d’alignement non prise en charge',
      mutate: (chart: Chart) => {
        (chart.alignment as { version: number }).version = 2;
      },
      path: 'alignment.version',
      message: /version d'alignement/,
    },
    {
      name: 'clé inconnue dans l’alignement',
      mutate: (chart: Chart) => {
        (chart.alignment as unknown as Record<string, unknown>).inconnu = true;
      },
      path: 'alignment',
      message: /clé inconnue/,
    },
    {
      name: 'note déjà partagée par un mélisme',
      mutate: (chart: Chart) => {
        const line = chart.alignment!.lines[1]!;
        line.syllables.push({
          text: 'é',
          start: 3.5,
          end: 3.9,
          noteIndices: [5],
          melisma: false,
          confidence: 0.5,
        });
      },
      path: 'alignment.lines[1].syllables[2].noteIndices',
      message: /déjà référencée/,
    },
  ])('rejette $name avec un message clair', ({ mutate, path, message }) => {
    const chart = cloneFixture();
    mutate(chart);
    const result = validateChart(chart);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const issue = result.errors.find((error) => error.path === path);
    expect(issue, JSON.stringify(result.errors, null, 2)).toBeDefined();
    expect(issue?.message).toMatch(message);
    expect(issue?.message).toContain(path);
  });
});
