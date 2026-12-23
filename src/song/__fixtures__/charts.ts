import type { Chart } from '../types';

/** Partition valide de référence, couvrant toutes les sections optionnelles. */
export const validChart: Chart = {
  schemaVersion: 1,
  id: 'chanson-test',
  title: 'Chanson test',
  artist: 'Artiste test',
  duration: 12.5,
  credits: 'Fixtures de test — aucun contenu réel.',
  lyrics: [
    {
      start: 0.5,
      end: 3.25,
      text: 'Bonjour le monde',
      words: [
        { start: 0.5, end: 1.25, text: 'Bonjour' },
        { start: 1.5, end: 2.5, text: 'le' },
        { start: 2.75, text: 'monde' },
      ],
    },
    { start: 4, end: 7.5, text: 'Encore une ligne' },
  ],
  notes: [
    { start: 0.5, end: 1.25, midi: 60 },
    { start: 1.5, end: 2.5, midi: 62 },
    { start: 2.75, end: 4, midi: 64 },
    { start: 4, end: 5.5, midi: 65 },
    { start: 6, end: 9.25, midi: 67 },
  ],
  pitchCurve: [
    { t: 0.5, hz: 261.63, confidence: 0.9 },
    { t: 1, hz: 262.1 },
    { t: 4.25, hz: 440, confidence: 1 },
  ],
};

/** Partition minimale valide : ni artiste, ni crédits, ni paroles, ni courbe F0. */
export const validMinimalChart: Chart = {
  schemaVersion: 1,
  id: 'minimale',
  title: 'Minimale',
  duration: 0.25,
  notes: [{ start: 0, end: 0.25, midi: 69 }],
};

export interface InvalidChartFixture {
  name: string;
  rule: string;
  chart: unknown;
  expectedPath: string;
  expectedMessage: RegExp;
}

function cloneValid(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(validChart)) as Record<string, unknown>;
}

function cloneWith(mutate: (draft: Record<string, unknown>) => void): unknown {
  const draft = cloneValid();
  mutate(draft);
  return draft;
}

function notesOf(draft: Record<string, unknown>): Array<Record<string, unknown>> {
  return draft.notes as Array<Record<string, unknown>>;
}

function lyricsOf(draft: Record<string, unknown>): Array<Record<string, unknown>> {
  return draft.lyrics as Array<Record<string, unknown>>;
}

function wordsOf(
  draft: Record<string, unknown>,
  lineIndex: number,
): Array<Record<string, unknown>> {
  return (lyricsOf(draft)[lineIndex] as { words: Array<Record<string, unknown>> }).words;
}

function pitchOf(draft: Record<string, unknown>): Array<Record<string, unknown>> {
  return draft.pitchCurve as Array<Record<string, unknown>>;
}

export const invalidChartFixtures: InvalidChartFixture[] = [
  {
    name: 'racine non objet',
    rule: 'la racine doit être un objet JSON',
    chart: null,
    expectedPath: 'chart',
    expectedMessage: /doit être un objet JSON/,
  },
  {
    name: 'schemaVersion absent',
    rule: 'schemaVersion est obligatoire',
    chart: cloneWith((draft) => {
      delete draft.schemaVersion;
    }),
    expectedPath: 'schemaVersion',
    expectedMessage: /version de schéma absente.*attendu : 1/,
  },
  {
    name: 'schemaVersion non supporté',
    rule: 'seule la version 1 est acceptée',
    chart: cloneWith((draft) => {
      draft.schemaVersion = 2;
    }),
    expectedPath: 'schemaVersion',
    expectedMessage: /non prise en charge.*reçu : 2.*attendu : 1/,
  },
  {
    name: 'schemaVersion textuel',
    rule: 'schemaVersion doit être un nombre',
    chart: cloneWith((draft) => {
      draft.schemaVersion = '1';
    }),
    expectedPath: 'schemaVersion',
    expectedMessage: /non prise en charge.*« 1 »/,
  },
  {
    name: 'titre vide',
    rule: 'le titre ne doit pas être vide',
    chart: cloneWith((draft) => {
      draft.title = '   ';
    }),
    expectedPath: 'title',
    expectedMessage: /ne doit pas être vide/,
  },
  {
    name: 'durée négative',
    rule: 'la durée doit être positive',
    chart: cloneWith((draft) => {
      draft.duration = -1;
    }),
    expectedPath: 'duration',
    expectedMessage: /strictement supérieure à 0 seconde/,
  },
  {
    name: 'durée nulle',
    rule: 'la durée ne peut pas être nulle',
    chart: cloneWith((draft) => {
      draft.duration = 0;
    }),
    expectedPath: 'duration',
    expectedMessage: /strictement supérieure à 0 seconde/,
  },
  {
    name: 'durée NaN',
    rule: 'NaN est refusé',
    chart: cloneWith((draft) => {
      draft.duration = Number.NaN;
    }),
    expectedPath: 'duration',
    expectedMessage: /doit être un nombre/,
  },
  {
    name: 'durée infinie',
    rule: 'Infinity est refusé',
    chart: cloneWith((draft) => {
      draft.duration = Number.POSITIVE_INFINITY;
    }),
    expectedPath: 'duration',
    expectedMessage: /doit être un nombre/,
  },
  {
    name: 'note sans midi',
    rule: 'le midi est obligatoire',
    chart: cloneWith((draft) => {
      delete notesOf(draft)[0]?.midi;
    }),
    expectedPath: 'notes[0].midi',
    expectedMessage: /doit être un nombre/,
  },
  {
    name: 'midi trop bas',
    rule: 'midi doit être compris entre 0 et 127',
    chart: cloneWith((draft) => {
      const note = notesOf(draft)[0];
      if (note) note.midi = -1;
    }),
    expectedPath: 'notes[0].midi',
    expectedMessage: /compris entre 0 et 127/,
  },
  {
    name: 'midi trop haut',
    rule: 'midi doit être compris entre 0 et 127',
    chart: cloneWith((draft) => {
      const note = notesOf(draft)[0];
      if (note) note.midi = 128;
    }),
    expectedPath: 'notes[0].midi',
    expectedMessage: /compris entre 0 et 127/,
  },
  {
    name: 'midi non entier',
    rule: 'midi doit être entier',
    chart: cloneWith((draft) => {
      const note = notesOf(draft)[0];
      if (note) note.midi = 60.5;
    }),
    expectedPath: 'notes[0].midi',
    expectedMessage: /entier MIDI/,
  },
  {
    name: 'note start égal à end',
    rule: 'start doit être strictement inférieur à end',
    chart: cloneWith((draft) => {
      const note = notesOf(draft)[0];
      if (note) note.end = note.start;
    }),
    expectedPath: 'notes[0].end',
    expectedMessage: /strictement postérieure au début/,
  },
  {
    name: 'note start après end',
    rule: 'start doit être strictement inférieur à end',
    chart: cloneWith((draft) => {
      const note = notesOf(draft)[0];
      if (note) note.end = 0.1;
    }),
    expectedPath: 'notes[0].end',
    expectedMessage: /strictement postérieure au début/,
  },
  {
    name: 'note start négatif',
    rule: 'les temps ne peuvent pas être négatifs',
    chart: cloneWith((draft) => {
      const note = notesOf(draft)[0];
      if (note) note.start = -0.5;
    }),
    expectedPath: 'notes[0].start',
    expectedMessage: /supérieur ou égal à 0 seconde/,
  },
  {
    name: 'note NaN',
    rule: 'NaN est refusé dans les notes',
    chart: cloneWith((draft) => {
      const note = notesOf(draft)[0];
      if (note) note.start = Number.NaN;
    }),
    expectedPath: 'notes[0].start',
    expectedMessage: /doit être un nombre/,
  },
  {
    name: 'note au-delà de la durée',
    rule: 'une note ne dépasse pas la durée',
    chart: cloneWith((draft) => {
      const note = notesOf(draft)[0];
      if (note) note.end = 13;
    }),
    expectedPath: 'notes[0].end',
    expectedMessage: /après la durée de la chanson/,
  },
  {
    name: 'notes non triées',
    rule: 'les notes sont triées par temps croissant',
    chart: cloneWith((draft) => {
      const notes = notesOf(draft);
      const first = notes[0];
      const second = notes[1];
      if (first && second) {
        notes[0] = second;
        notes[1] = first;
      }
    }),
    expectedPath: 'notes[1].start',
    expectedMessage: /triées par temps de début croissant/,
  },
  {
    name: 'hz nul',
    rule: 'hz doit être strictement positif',
    chart: cloneWith((draft) => {
      const point = pitchOf(draft)[0];
      if (point) point.hz = 0;
    }),
    expectedPath: 'pitchCurve[0].hz',
    expectedMessage: /strictement positif/,
  },
  {
    name: 'hz négatif',
    rule: 'hz doit être strictement positif',
    chart: cloneWith((draft) => {
      const point = pitchOf(draft)[1];
      if (point) point.hz = -220;
    }),
    expectedPath: 'pitchCurve[1].hz',
    expectedMessage: /strictement positif/,
  },
  {
    name: 'hz NaN',
    rule: 'NaN est refusé dans la courbe F0',
    chart: cloneWith((draft) => {
      const point = pitchOf(draft)[0];
      if (point) point.hz = Number.NaN;
    }),
    expectedPath: 'pitchCurve[0].hz',
    expectedMessage: /doit être un nombre/,
  },
  {
    name: 'courbe F0 non triée',
    rule: 'les points F0 sont triés par temps croissant',
    chart: cloneWith((draft) => {
      const curve = pitchOf(draft);
      const first = curve[0];
      const second = curve[1];
      if (first && second) {
        curve[0] = second;
        curve[1] = first;
      }
    }),
    expectedPath: 'pitchCurve[1].t',
    expectedMessage: /triés par temps croissant/,
  },
  {
    name: 'point F0 après la durée',
    rule: 'un point F0 ne dépasse pas la durée',
    chart: cloneWith((draft) => {
      const point = pitchOf(draft)[0];
      if (point) point.t = 13;
    }),
    expectedPath: 'pitchCurve[0].t',
    expectedMessage: /après la fin de la chanson/,
  },
  {
    name: 'confiance hors bornes',
    rule: 'la confiance est comprise entre 0 et 1',
    chart: cloneWith((draft) => {
      const point = pitchOf(draft)[0];
      if (point) point.confidence = 1.2;
    }),
    expectedPath: 'pitchCurve[0].confidence',
    expectedMessage: /compris entre 0 et 1/,
  },
  {
    name: 'parole avec fin avant début',
    rule: 'la fin d’une ligne suit son début',
    chart: cloneWith((draft) => {
      const line = lyricsOf(draft)[1];
      if (line) line.end = 3.5;
    }),
    expectedPath: 'lyrics[1].end',
    expectedMessage: /strictement postérieure au début/,
  },
  {
    name: 'paroles non triées',
    rule: 'les lignes de paroles sont triées',
    chart: cloneWith((draft) => {
      const lyrics = lyricsOf(draft);
      const first = lyrics[0];
      const second = lyrics[1];
      if (first && second) {
        lyrics[0] = second;
        lyrics[1] = first;
      }
    }),
    expectedPath: 'lyrics[1].start',
    expectedMessage: /triées par temps de début croissant/,
  },
  {
    name: 'mots non triés',
    rule: 'les mots d’une ligne sont triés',
    chart: cloneWith((draft) => {
      const words = wordsOf(draft, 0);
      const first = words[0];
      const second = words[1];
      if (first && second) {
        words[0] = second;
        words[1] = first;
      }
    }),
    expectedPath: 'lyrics[0].words[1].start',
    expectedMessage: /triés par heure de début croissante/,
  },
  {
    name: 'mot avant sa ligne',
    rule: 'un mot commence au plus tôt avec sa ligne',
    chart: cloneWith((draft) => {
      const word = wordsOf(draft, 0)[0];
      if (word) word.start = 0.1;
    }),
    expectedPath: 'lyrics[0].words[0].start',
    expectedMessage: /avant le début de sa ligne/,
  },
  {
    name: 'clé inconnue',
    rule: 'les clés inconnues sont refusées',
    chart: cloneWith((draft) => {
      draft.tempo = 120;
    }),
    expectedPath: 'chart',
    expectedMessage: /clé inconnue : « tempo »/,
  },
  {
    name: 'notes absentes',
    rule: 'notes est obligatoire',
    chart: cloneWith((draft) => {
      delete draft.notes;
    }),
    expectedPath: 'notes',
    expectedMessage: /tableau de notes/,
  },
];
