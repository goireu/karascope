import { z } from 'zod';
import { CHART_SCHEMA_VERSION, type Chart } from './types';

/** Problème de validation d'une partition, avec un message français prêt à afficher. */
export interface ValidationIssue {
  /** Chemin du champ, par exemple `notes[3].end`. */
  path: string;
  /** Message complet, préfixé par le chemin du champ. */
  message: string;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: ValidationIssue[] };

/** Erreur levée par `assertValidChart` lorsqu'une partition est invalide. */
export class ChartValidationError extends Error {
  readonly issues: ValidationIssue[];

  constructor(issues: ValidationIssue[]) {
    super(`Partition invalide :\n${issues.map((issue) => `- ${issue.message}`).join('\n')}`);
    this.name = 'ChartValidationError';
    this.issues = issues;
  }
}

export function formatFieldPath(path: readonly PropertyKey[]): string {
  let result = '';
  for (const segment of path) {
    if (typeof segment === 'number') {
      result += `[${segment}]`;
    } else if (typeof segment === 'symbol') {
      result += result ? `.${String(segment)}` : String(segment);
    } else {
      result += result ? `.${segment}` : segment;
    }
  }
  return result.length > 0 ? result : 'chart';
}

function withPath(path: string, text: string): string {
  const clean = text.trim().replace(/\.+$/, '');
  return `${path} : ${clean}.`;
}

const nonEmptyText = (maxLength: number) =>
  z
    .string({ error: 'doit être un texte.' })
    .trim()
    .min(1, { error: 'ne doit pas être vide.' })
    .max(maxLength, { error: `ne doit pas dépasser ${maxLength} caractères.` });

const finiteNumber = (message = 'doit être un nombre fini.') =>
  z.number({ error: 'doit être un nombre.' }).refine(Number.isFinite, { error: message });

const nonNegativeSeconds = () =>
  finiteNumber().refine((value) => value >= 0, {
    error: 'doit être supérieur ou égal à 0 seconde.',
  });

const LyricWordSchema = z
  .strictObject(
    {
      start: nonNegativeSeconds(),
      end: nonNegativeSeconds().optional(),
      text: nonEmptyText(200),
    },
    { error: 'objet mot invalide.' },
  )
  .superRefine((word, ctx) => {
    if (word.end !== undefined && word.end <= word.start) {
      ctx.addIssue({
        code: 'custom',
        path: ['end'],
        message: 'la fin doit être strictement postérieure au début.',
      });
    }
  });

const LyricsLineSchema = z
  .strictObject(
    {
      start: nonNegativeSeconds(),
      end: nonNegativeSeconds().optional(),
      text: nonEmptyText(500),
      words: z.array(LyricWordSchema, { error: 'doit être un tableau de mots.' }).optional(),
    },
    { error: 'objet ligne de paroles invalide.' },
  )
  .superRefine((line, ctx) => {
    if (line.end !== undefined && line.end <= line.start) {
      ctx.addIssue({
        code: 'custom',
        path: ['end'],
        message: 'la fin doit être strictement postérieure au début.',
      });
    }
    const words = line.words;
    if (!words) return;
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      if (!word) continue;
      const previous = index > 0 ? words[index - 1] : undefined;
      if (previous && word.start < previous.start) {
        ctx.addIssue({
          code: 'custom',
          path: ['words', index, 'start'],
          message: 'les mots doivent être triés par heure de début croissante.',
        });
      }
      if (word.start < line.start) {
        ctx.addIssue({
          code: 'custom',
          path: ['words', index, 'start'],
          message: 'le mot commence avant le début de sa ligne.',
        });
      }
      if (line.end !== undefined && word.start > line.end) {
        ctx.addIssue({
          code: 'custom',
          path: ['words', index, 'start'],
          message: 'le mot commence après la fin de sa ligne.',
        });
      }
      if (line.end !== undefined && word.end !== undefined && word.end > line.end) {
        ctx.addIssue({
          code: 'custom',
          path: ['words', index, 'end'],
          message: 'le mot se termine après la fin de sa ligne.',
        });
      }
    }
  });

const TargetNoteSchema = z
  .strictObject(
    {
      start: nonNegativeSeconds(),
      end: nonNegativeSeconds(),
      midi: z
        .number({ error: 'doit être un nombre.' })
        .int({ error: 'doit être un entier MIDI.' })
        .min(0, { error: 'doit être compris entre 0 et 127.' })
        .max(127, { error: 'doit être compris entre 0 et 127.' }),
      confidence: z
        .number({ error: 'doit être un nombre.' })
        .min(0, { error: 'doit être compris entre 0 et 1.' })
        .max(1, { error: 'doit être compris entre 0 et 1.' })
        .optional(),
    },
    { error: 'objet note invalide.' },
  )
  .superRefine((note, ctx) => {
    if (note.end <= note.start) {
      ctx.addIssue({
        code: 'custom',
        path: ['end'],
        message: 'la fin doit être strictement postérieure au début.',
      });
    }
  });

const PitchPointSchema = z.strictObject(
  {
    t: nonNegativeSeconds(),
    hz: finiteNumber().refine((value) => value > 0, {
      error: 'doit être strictement positif.',
    }),
    confidence: z
      .number({ error: 'doit être un nombre.' })
      .min(0, { error: 'doit être compris entre 0 et 1.' })
      .max(1, { error: 'doit être compris entre 0 et 1.' })
      .optional(),
  },
  { error: 'objet point F0 invalide.' },
);

const ChartObjectSchema = z.strictObject(
  {
    schemaVersion: z.literal(CHART_SCHEMA_VERSION, {
      error: `version de schéma non prise en charge (attendu : ${CHART_SCHEMA_VERSION}).`,
    }),
    id: nonEmptyText(120),
    title: nonEmptyText(200),
    artist: nonEmptyText(200).optional(),
    duration: finiteNumber().refine((value) => value > 0, {
      error: 'doit être strictement supérieure à 0 seconde.',
    }),
    credits: nonEmptyText(2000).optional(),
    lyrics: z
      .array(LyricsLineSchema, { error: 'doit être un tableau de lignes de paroles.' })
      .optional(),
    notes: z.array(TargetNoteSchema, { error: 'doit être un tableau de notes.' }),
    pitchCurve: z
      .array(PitchPointSchema, { error: 'doit être un tableau de points F0.' })
      .optional(),
  },
  {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? `clé inconnue : ${issue.keys.map((key) => `« ${key} »`).join(', ')}.`
        : 'la partition doit être un objet JSON.',
  },
);

const ChartSchema = ChartObjectSchema.superRefine((chart, ctx) => {
  chart.notes.forEach((note, index) => {
    if (note.end > chart.duration) {
      ctx.addIssue({
        code: 'custom',
        path: ['notes', index, 'end'],
        message: `la note se termine après la durée de la chanson (${chart.duration} s).`,
      });
    }
    if (index > 0) {
      const previous = chart.notes[index - 1];
      if (previous && note.start < previous.start) {
        ctx.addIssue({
          code: 'custom',
          path: ['notes', index, 'start'],
          message: 'les notes cibles doivent être triées par temps de début croissant.',
        });
      }
    }
  });

  chart.lyrics?.forEach((line, lineIndex) => {
    if (line.start > chart.duration) {
      ctx.addIssue({
        code: 'custom',
        path: ['lyrics', lineIndex, 'start'],
        message: 'la ligne commence après la fin de la chanson.',
      });
    }
    if (line.end !== undefined && line.end > chart.duration) {
      ctx.addIssue({
        code: 'custom',
        path: ['lyrics', lineIndex, 'end'],
        message: 'la ligne se termine après la fin de la chanson.',
      });
    }
    line.words?.forEach((word, wordIndex) => {
      if (!line.end && word.end !== undefined && word.end > chart.duration) {
        ctx.addIssue({
          code: 'custom',
          path: ['lyrics', lineIndex, 'words', wordIndex, 'end'],
          message: 'le mot se termine après la fin de la chanson.',
        });
      }
    });
    if (lineIndex > 0) {
      const previous = chart.lyrics?.[lineIndex - 1];
      if (previous && line.start < previous.start) {
        ctx.addIssue({
          code: 'custom',
          path: ['lyrics', lineIndex, 'start'],
          message: 'les lignes de paroles doivent être triées par temps de début croissant.',
        });
      }
    }
  });

  chart.pitchCurve?.forEach((point, index) => {
    if (point.t > chart.duration) {
      ctx.addIssue({
        code: 'custom',
        path: ['pitchCurve', index, 't'],
        message: 'le point F0 se situe après la fin de la chanson.',
      });
    }
    if (index > 0) {
      const previous = chart.pitchCurve?.[index - 1];
      if (previous && point.t < previous.t) {
        ctx.addIssue({
          code: 'custom',
          path: ['pitchCurve', index, 't'],
          message: 'les points F0 doivent être triés par temps croissant.',
        });
      }
    }
  });
});

function describeValue(value: unknown): string {
  if (typeof value === 'string') return `« ${value} »`;
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value);
  }
  return 'valeur invalide';
}

function checkRoot(input: unknown): ValidationIssue[] {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return [
      {
        path: 'chart',
        message: 'chart : la partition doit être un objet JSON.',
      },
    ];
  }
  const record = input as Record<string, unknown>;
  if (!('schemaVersion' in record) || record.schemaVersion === undefined) {
    return [
      {
        path: 'schemaVersion',
        message: 'schemaVersion : version de schéma absente (attendu : 1).',
      },
    ];
  }
  if (record.schemaVersion !== CHART_SCHEMA_VERSION) {
    return [
      {
        path: 'schemaVersion',
        message: `schemaVersion : version de schéma non prise en charge (reçu : ${describeValue(record.schemaVersion)} ; attendu : 1).`,
      },
    ];
  }
  return [];
}

function mapZodIssues(issues: readonly z.core.$ZodIssue[]): ValidationIssue[] {
  return issues.map((issue) => {
    const path = formatFieldPath(issue.path);
    let text = issue.message;
    if (issue.code === 'unrecognized_keys') {
      text = `clé inconnue : ${issue.keys.map((key) => `« ${key} »`).join(', ')}`;
    }
    return { path, message: withPath(path, text) };
  });
}

/**
 * Valide une partition inconnue sans lever d'exception.
 * Retourne soit la partition typée, soit la liste complète des problèmes en français.
 */
export function validateChart(input: unknown): ValidationResult<Chart> {
  const rootIssues = checkRoot(input);
  if (rootIssues.length > 0) {
    return { ok: false, errors: rootIssues };
  }
  const parsed = ChartSchema.safeParse(input);
  if (parsed.success) {
    return { ok: true, value: parsed.data as Chart };
  }
  return { ok: false, errors: mapZodIssues(parsed.error.issues) };
}

/** Valide une partition et lève `ChartValidationError` si elle est invalide. */
export function assertValidChart(input: unknown): Chart {
  const result = validateChart(input);
  if (!result.ok) {
    throw new ChartValidationError(result.errors);
  }
  return result.value;
}
