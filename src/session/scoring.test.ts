import { describe, expect, it } from 'vitest';
import type { LyricsLine, TargetNote } from '../song/types';
import {
  HARD_PASSAGE_LIMIT,
  SCORING_DEFAULT_TOLERANCE_CENTS,
  SCORING_FRAME_MAX_POINTS,
  SCORING_MAX_TOLERANCE_CENTS,
  SCORING_MIN_TOLERANCE_CENTS,
  ScoringEngine,
  buildScorePhrases,
} from './scoring';

const NOTES: TargetNote[] = [
  { start: 1, end: 2, midi: 60 },
  { start: 2, end: 3, midi: 62 },
  { start: 5, end: 6, midi: 64 },
];

const LYRICS: LyricsLine[] = [
  { start: 1, end: 3, text: 'Première phrase' },
  { start: 5, end: 6, text: 'Deuxième phrase' },
];

function frame(
  engine: ScoringEngine,
  timestampSeconds: number,
  voiceMidi: number | null,
  options: {
    activeNoteIndex?: number | null;
    targetMidi?: number | null;
    octaveShift?: -12 | 0 | 12;
    clarity?: number;
    voiceState?: 'voice' | 'silence' | 'uncertain';
    deltaSeconds?: number;
  } = {},
) {
  return engine.evaluateFrame({
    timestampSeconds,
    activeNoteIndex: options.activeNoteIndex,
    targetMidi: options.targetMidi,
    voiceMidi,
    octaveShift: options.octaveShift ?? 0,
    clarity: options.clarity ?? 0.9,
    voiceState: options.voiceState ?? (voiceMidi === null ? 'silence' : 'voice'),
    deltaSeconds: options.deltaSeconds ?? 0.05,
  });
}

describe('ScoringEngine — frames, score, combo et silences (#59)', () => {
  it('accorde 100 points par trame juste et ne compte rien sans cible ou sans voix fiable', () => {
    const engine = new ScoringEngine({ notes: NOTES, toleranceCents: 35 });
    const correct = frame(engine, 1.1, 60);
    expect(correct.outcome).toBe('correct');
    expect(correct.points).toBe(SCORING_FRAME_MAX_POINTS);
    expect(correct.combo).toBe(1);
    expect(engine.getDisplay()).toMatchObject({
      score: 100,
      combo: 1,
      bestCombo: 1,
      targetFrames: 1,
      hasReliableVoice: true,
    });

    const noTarget = frame(engine, 4, 60, { activeNoteIndex: -1, targetMidi: null });
    expect(noTarget.outcome).toBe('no-target');
    expect(noTarget.points).toBe(0);
    expect(noTarget.combo).toBe(1);

    const noVoice = frame(engine, 2.1, null, { activeNoteIndex: 1, targetMidi: 62 });
    expect(noVoice.outcome).toBe('missed-voice');
    expect(noVoice.points).toBe(0);
    expect(noVoice.combo).toBe(1);
    expect(engine.getDisplay().targetFrames).toBe(2);

    const uncertain = frame(engine, 2.2, 62.1, {
      activeNoteIndex: 1,
      targetMidi: 62,
      voiceState: 'uncertain',
      clarity: 0.95,
    });
    expect(uncertain.outcome).toBe('missed-voice');
    expect(uncertain.cents).toBeNull();

    const lowClarity = frame(engine, 2.3, 62.1, {
      activeNoteIndex: 1,
      targetMidi: 62,
      clarity: 0.2,
    });
    expect(lowClarity.outcome).toBe('missed-voice');
  });

  it('conserve le combo pendant les silences prévus et le casse sur erreur ou note manquée', () => {
    const engine = new ScoringEngine({ notes: NOTES, toleranceCents: 35 });
    frame(engine, 1.1, 60);
    frame(engine, 1.2, 60);
    // Silence prévu entre la note 0 et la note 2 : aucune cible active.
    const gap = frame(engine, 4, null, { activeNoteIndex: -1, targetMidi: null });
    expect(gap.combo).toBe(2);
    expect(gap.comboBroken).toBe(false);

    // Mauvaise note : rupture immédiate.
    const error = frame(engine, 2.1, 65, { activeNoteIndex: 1, targetMidi: 62 });
    expect(error.outcome).toBe('incorrect');
    expect(error.combo).toBe(0);
    expect(error.comboBroken).toBe(true);
    expect(error.points).toBe(0);

    // Note suivante entièrement silencieuse : note manquée à la transition.
    frame(engine, 5.1, null, { activeNoteIndex: 2, targetMidi: 64 });
    frame(engine, 5.2, null, { activeNoteIndex: 2, targetMidi: 64 });
    const transition = frame(engine, 7, null, { activeNoteIndex: -1, targetMidi: null });
    expect(transition.noteMissed).toBe(true);
    expect(transition.combo).toBe(0);
    expect(engine.getDisplay().missedNotes).toBe(2);

    const summary = engine.getSummary(10);
    expect(summary.missedNotes).toBe(2);
    expect(summary.bestCombo).toBe(2);
    expect(summary.errorFrames).toBe(1);
  });

  it('compte une note manquée à la fin quand moins de la moitié des trames sont justes', () => {
    const engine = new ScoringEngine({ notes: NOTES });
    frame(engine, 1.1, 60, { activeNoteIndex: 0, targetMidi: 60 });
    frame(engine, 1.2, 61, { activeNoteIndex: 0, targetMidi: 60 });
    frame(engine, 1.3, 61, { activeNoteIndex: 0, targetMidi: 60 });
    expect(engine.finish(2)).toBe(true);
    const display = engine.getDisplay();
    expect(display.missedNotes).toBe(1);
    expect(display.combo).toBe(0);
  });

  it('accepte un vibrato dans la tolérance et durcit le score quand la tolérance baisse', () => {
    const engine = new ScoringEngine({ notes: [NOTES[0]!], toleranceCents: 35 });
    const offsets = [0, 10, -15, 20, -25, 30, -30, 12];
    for (let index = 0; index < offsets.length; index += 1) {
      const result = frame(engine, 1 + index * 0.05, 60 + offsets[index]! / 100);
      expect(result.outcome).toBe('correct');
    }
    expect(engine.getDisplay().score).toBe(100);

    engine.setToleranceCents(10);
    const strict = frame(engine, 1.9, 60.2);
    expect(strict.outcome).toBe('incorrect');
    expect(strict.combo).toBe(0);

    engine.setToleranceCents(50);
    const wide = frame(engine, 1.95, 60.45);
    expect(wide.outcome).toBe('correct');
    expect(engine.getToleranceCents()).toBe(50);
  });

  it('applique le décalage d’octave à la voix sans modifier la cible', () => {
    const engine = new ScoringEngine({ notes: [NOTES[0]!], toleranceCents: 35 });
    const lowWithoutShift = frame(engine, 1.1, 48, { octaveShift: 0 });
    expect(lowWithoutShift.outcome).toBe('incorrect');
    const lowWithShift = frame(engine, 1.2, 48, { octaveShift: 12 });
    expect(lowWithShift.outcome).toBe('correct');
    expect(lowWithShift.cents).toBeCloseTo(0, 5);
    const highWithShift = frame(engine, 1.3, 72, { octaveShift: 12 });
    expect(highWithShift.outcome).toBe('incorrect');
  });

  it('borne la tolérance, la clarté et les pas de temps sans NaN', () => {
    const engine = new ScoringEngine({
      notes: [NOTES[0]!],
      toleranceCents: 999,
      minClarity: Number.NaN,
    });
    expect(engine.getToleranceCents()).toBe(SCORING_MAX_TOLERANCE_CENTS);
    engine.setToleranceCents(-500);
    expect(engine.getToleranceCents()).toBe(SCORING_MIN_TOLERANCE_CENTS);
    engine.setToleranceCents(Number.NaN);
    expect(engine.getToleranceCents()).toBe(SCORING_DEFAULT_TOLERANCE_CENTS);

    const weird = frame(engine, Number.NaN, 60, {
      activeNoteIndex: 0,
      targetMidi: 60,
      clarity: 5,
      deltaSeconds: 99,
    });
    expect(weird.outcome).toBe('correct');
    const summary = engine.getSummary(Number.NaN);
    expect(Number.isFinite(summary.score)).toBe(true);
    expect(summary.durationSeconds).toBe(0);
    expect(summary.percentJustTime).toBeGreaterThanOrEqual(0);
    expect(summary.percentJustTime).toBeLessThanOrEqual(100);
  });
});

describe('ScoringEngine — phrases, passages difficiles et résumé (#59, #60)', () => {
  it('regroupe les notes par ligne de paroles et calcule un score par phrase', () => {
    const phrases = buildScorePhrases(NOTES, LYRICS);
    expect(phrases).toHaveLength(2);
    expect(phrases[0]?.lyricText).toBe('Première phrase');
    expect(phrases[0]?.noteIndexes).toEqual([0, 1]);
    expect(phrases[1]?.noteIndexes).toEqual([2]);

    const engine = new ScoringEngine({ notes: NOTES, lyrics: LYRICS });
    frame(engine, 1.1, 60);
    frame(engine, 2.1, 62);
    // Deuxième phrase fausse avec voix fiable.
    frame(engine, 5.1, 65);
    frame(engine, 5.2, 65);
    const summary = engine.getSummary(10);
    expect(summary.phrases).toHaveLength(2);
    expect(summary.phrases[0]).toMatchObject({ score: 100, lyricText: 'Première phrase' });
    expect(summary.phrases[0]?.label).toContain('Phrase 1');
    expect(summary.phrases[0]?.label).toContain('(0:01–0:03)');
    expect(summary.phrases[0]?.label).toContain('« Première phrase »');
    expect(summary.phrases[1]?.score).toBe(0);
    expect(summary.hardPassages).toHaveLength(1);
    expect(summary.hardPassages[0]).toMatchObject({
      phraseIndex: 1,
      start: 5,
      end: 6,
      score: 0,
      positionLabel: '0:05–0:06',
    });
    expect(summary.hardPassages[0]?.label).toContain('Deuxième phrase');
  });

  it('limite les passages difficiles à trois, triés du plus faible au plus fort, avec minimum de voix', () => {
    const notes: TargetNote[] = Array.from({ length: 5 }, (_, index) => ({
      start: index * 2 + 1,
      end: index * 2 + 2,
      midi: 60,
    }));
    const lyrics: LyricsLine[] = notes.map((note, index) => ({
      start: note.start,
      end: note.end,
      text: `Ligne ${index + 1}`,
    }));
    const engine = new ScoringEngine({ notes, lyrics });
    const scores = [95, 10, 30, 50, 20];
    scores.forEach((score, index) => {
      // 10 trames par phrase : score % de trames justes.
      for (let step = 0; step < 10; step += 1) {
        const just = step < score / 10;
        frame(engine, notes[index]!.start + step * 0.05, just ? 60 : 65);
      }
    });
    // Une phrase sans aucune voix fiable n'est pas un passage difficile.
    const noVoiceEngine = new ScoringEngine({
      notes: [notes[0]!],
      lyrics: [lyrics[0]!],
    });
    frame(noVoiceEngine, 1.1, null);
    expect(noVoiceEngine.getSummary(10).hardPassages).toEqual([]);

    const summary = engine.getSummary(20);
    expect(summary.hardPassages).toHaveLength(HARD_PASSAGE_LIMIT);
    expect(summary.hardPassages.map((passage) => passage.score)).toEqual([10, 20, 30]);
    expect(summary.hardPassages.every((passage) => passage.label.includes('Ligne'))).toBe(true);
  });

  it('sépare les phrases sans paroles par silences ou fenêtres de 5 s et calcule le temps juste', () => {
    const notes: TargetNote[] = [
      { start: 1, end: 1.5, midi: 60 },
      { start: 1.5, end: 2, midi: 62 },
      { start: 4, end: 4.5, midi: 64 },
    ];
    const phrases = buildScorePhrases(notes, []);
    expect(phrases).toHaveLength(2);
    expect(phrases[0]?.noteIndexes).toEqual([0, 1]);
    expect(phrases[1]?.noteIndexes).toEqual([2]);

    const engine = new ScoringEngine({ notes });
    frame(engine, 1.1, 60, { deltaSeconds: 0.5 });
    frame(engine, 1.6, 62, { deltaSeconds: 0.5 });
    frame(engine, 4.1, 65, { deltaSeconds: 0.5 });
    const summary = engine.getSummary(5);
    expect(summary.score).toBe(67);
    expect(summary.percentJustTime).toBe(67);
    expect(summary.targetFrames).toBe(3);
    expect(summary.phrases[0]?.score).toBe(100);
    expect(summary.phrases[1]?.score).toBe(0);
    expect(summary.phrases[0]?.label).toContain('Do4');
    expect(summary.traceSummary.length).toBeGreaterThan(0);
  });

  it('signale l’absence de voix fiable sans inventer de score', () => {
    const engine = new ScoringEngine({ notes: NOTES, lyrics: LYRICS });
    frame(engine, 1.1, null);
    const summary = engine.getSummary(10);
    expect(summary.hasReliableVoice).toBe(false);
    expect(summary.reliableVoiceFrames).toBe(0);
    expect(summary.correctFrames).toBe(0);
    expect(summary.hardPassages).toEqual([]);
    expect(summary.traceSummary).toEqual([]);
    expect(engine.getDisplay().hasReliableVoice).toBe(false);
  });

  it('réinitialise la note active lors d’une recherche sans compter de note manquée', () => {
    const engine = new ScoringEngine({ notes: NOTES });
    frame(engine, 1.1, 60);
    expect(engine.finish(10)).toBe(false);
    engine.notifySeek(5.1, 2);
    const result = frame(engine, 5.2, 64, { activeNoteIndex: 2, targetMidi: 64 });
    expect(result.noteMissed).toBe(false);
    expect(result.outcome).toBe('correct');
  });
});
