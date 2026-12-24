import { midiToPitch } from '../audio/pitchPostprocess';
import type { PitchState } from '../audio/pitchPostprocess';
import type { LyricsLine, TargetNote } from '../song/types';

/**
 * Moteur pur de score et de combo (#59).
 *
 * Échelle documentée :
 * - Chaque trame dont une note cible est active vaut au maximum 100 points.
 * - Une trame fiable dans la tolérance (|cents| ≤ tolérance) rapporte 100 points.
 * - Une trame fiable hors tolérance rapporte 0 point et casse le combo.
 * - Une trame sans cible ou sans voix fiable ne rapporte rien.
 * - Le score global et le score de phrase sont la moyenne des points des trames
 *   cibles (100 × trames justes / trames cibles).
 * - Une note est « manquée » si moins de la moitié de ses trames cibles sont justes
 *   à la fin de la note ; elle remet alors le combo à zéro.
 * - Le pourcentage de temps juste est le rapport entre la durée des trames justes et
 *   la durée des trames cibles (pondération par durée réelle entre trames).
 */

export const SCORING_FRAME_MAX_POINTS = 100;
export const SCORING_DEFAULT_TOLERANCE_CENTS = 35;
export const SCORING_MIN_TOLERANCE_CENTS = 10;
export const SCORING_MAX_TOLERANCE_CENTS = 50;
export const SCORING_DEFAULT_MIN_CLARITY = 0.55;
export const SCORING_DEFAULT_FRAME_SECONDS = 0.02;
export const SCORING_MAX_FRAME_SECONDS = 0.5;
export const SCORING_MISSED_NOTE_RATIO = 0.5;
export const SCORING_PHRASE_GAP_SECONDS = 1;
export const SCORING_PHRASE_WINDOW_SECONDS = 5;
export const HARD_PASSAGE_THRESHOLD = 70;
export const HARD_PASSAGE_MIN_VOICE_FRAMES = 2;
export const HARD_PASSAGE_LIMIT = 3;
export const SCORING_TRACE_MIN_INTERVAL_SECONDS = 0.1;
export const SCORING_TRACE_MAX_POINTS = 600;

export type ScoringFrameOutcome =
  'no-target' | 'missed-voice' | 'correct' | 'incorrect' | 'unscored';

export interface ScoringFrameInput {
  /** Instant de lecture aligné en secondes. */
  timestampSeconds: number;
  /** Index de la note cible active, ou -1/null sans cible. */
  activeNoteIndex?: number | null;
  /** MIDI de la note cible active (effectif, transposition comprise). */
  targetMidi?: number | null;
  /** MIDI flottant de la voix avant décalage d'octave. */
  voiceMidi?: number | null;
  /** Décalage d'octave appliqué à la voix uniquement. */
  octaveShift?: -12 | 0 | 12;
  /** État du tracker ; seules les trames `voice` sont fiables. */
  voiceState?: PitchState;
  /** Clarté dans [0, 1]. */
  clarity?: number;
  /** Forçage explicite de la fiabilité (tests). */
  voiceReliable?: boolean;
  /** Durée écoulée depuis la trame précédente (secondes), sinon calculée. */
  deltaSeconds?: number;
}

export interface ScoringFrameResult {
  outcome: ScoringFrameOutcome;
  /** Points gagnés sur cette trame (0 ou 100). */
  points: number;
  cents: number | null;
  combo: number;
  comboBroken: boolean;
  noteMissed: boolean;
  phraseIndex: number;
}

export interface ScoreTracePoint {
  timeSeconds: number;
  midi: number;
  /** Vrai si la voix est dans la tolérance, faux sinon, null sans cible active. */
  just: boolean | null;
  clarity: number;
}

export interface PhraseScoreSummary {
  index: number;
  start: number;
  end: number;
  /** Score 0–100, ou null si aucune trame cible n'a été évaluée. */
  score: number | null;
  targetFrames: number;
  correctFrames: number;
  voiceFrames: number;
  targetTimeSeconds: number;
  justTimeSeconds: number;
  justPercent: number;
  lyricText: string | null;
  noteCount: number;
  firstMidi: number | null;
  lastMidi: number | null;
  label: string;
}

export interface HardPassage {
  phraseIndex: number;
  start: number;
  end: number;
  score: number;
  label: string;
  positionLabel: string;
}

export interface SongScoreSummary {
  score: number;
  percentJustTime: number;
  bestCombo: number;
  currentCombo: number;
  targetFrames: number;
  correctFrames: number;
  errorFrames: number;
  missedNotes: number;
  reliableVoiceFrames: number;
  hasReliableVoice: boolean;
  phrases: PhraseScoreSummary[];
  hardPassages: HardPassage[];
  traceSummary: ScoreTracePoint[];
  durationSeconds: number;
}

export interface ScoreDisplay {
  score: number;
  targetFrames: number;
  percentJustTime: number;
  combo: number;
  bestCombo: number;
  currentPhraseScore: number | null;
  phraseIndex: number;
  outcome: ScoringFrameOutcome;
  hasReliableVoice: boolean;
  missedNotes: number;
}

export interface ScoringEngineOptions {
  notes: readonly TargetNote[];
  lyrics?: readonly LyricsLine[];
  toleranceCents?: number;
  minClarity?: number;
}

interface PhraseDefinition {
  index: number;
  start: number;
  end: number;
  noteIndexes: number[];
  lyricText: string | null;
}

interface MutablePhraseStats {
  targetFrames: number;
  correctFrames: number;
  voiceFrames: number;
  targetTimeSeconds: number;
  justTimeSeconds: number;
}

interface NoteStats {
  targetFrames: number;
  correctFrames: number;
  voiceFrames: number;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeTolerance(value: unknown): number {
  if (!finite(value)) return SCORING_DEFAULT_TOLERANCE_CENTS;
  return clamp(Math.round(value), SCORING_MIN_TOLERANCE_CENTS, SCORING_MAX_TOLERANCE_CENTS);
}

function sanitizeClarity(value: unknown): number {
  if (!finite(value)) return 1;
  return clamp(value, 0, 1);
}

function sanitizeTimestamp(value: unknown): number {
  if (!finite(value)) return 0;
  return Math.max(0, value);
}

function sanitizeShift(value: unknown): -12 | 0 | 12 {
  return value === -12 || value === 12 ? value : 0;
}

function noteLabel(midi: number | null): string {
  if (midi === null) return '—';
  return midiToPitch(midi)?.label ?? `MIDI ${Math.round(midi)}`;
}

function formatTime(seconds: number): string {
  const safe = finite(seconds) ? Math.max(0, seconds) : 0;
  const total = Math.floor(safe);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function rangeLabel(start: number, end: number): string {
  return `${formatTime(start)}–${formatTime(end)}`;
}

function findActiveNoteIndex(notes: readonly TargetNote[], time: number): number {
  for (let index = 0; index < notes.length; index += 1) {
    const note = notes[index];
    if (note && note.start <= time && time < note.end) return index;
  }
  return -1;
}

function buildPhraseDefinitions(
  notes: readonly TargetNote[],
  lyrics: readonly LyricsLine[],
): PhraseDefinition[] {
  if (notes.length === 0) return [];
  const sortedLyrics = [...lyrics]
    .filter((line) => finite(line.start) && line.text.trim().length > 0)
    .sort((a, b) => a.start - b.start);
  const definitions: PhraseDefinition[] = [];

  if (sortedLyrics.length > 0) {
    const buckets = new Map<number, number[]>();
    const order: number[] = [];
    notes.forEach((note, noteIndex) => {
      let lineIndex = -1;
      for (let index = sortedLyrics.length - 1; index >= 0; index -= 1) {
        const line = sortedLyrics[index];
        if (!line) continue;
        const end = finite(line.end)
          ? line.end
          : (sortedLyrics[index + 1]?.start ?? Number.POSITIVE_INFINITY);
        if (note.start >= line.start && note.start < end) {
          lineIndex = index;
          break;
        }
      }
      if (lineIndex < 0) {
        // Note hors des lignes : rattachée à la dernière ligne précédente, sinon à la première.
        for (let index = sortedLyrics.length - 1; index >= 0; index -= 1) {
          const line = sortedLyrics[index];
          if (line && line.start <= note.start) {
            lineIndex = index;
            break;
          }
        }
        if (lineIndex < 0) lineIndex = 0;
      }
      let bucket = buckets.get(lineIndex);
      if (!bucket) {
        bucket = [];
        buckets.set(lineIndex, bucket);
        order.push(lineIndex);
      }
      bucket.push(noteIndex);
    });
    order.sort((a, b) => a - b);
    for (const lineIndex of order) {
      const noteIndexes = buckets.get(lineIndex) ?? [];
      if (noteIndexes.length === 0) continue;
      const first = notes[noteIndexes[0]!]!;
      definitions.push({
        index: definitions.length,
        start: first.start,
        end: Math.max(...noteIndexes.map((index) => notes[index]?.end ?? first.end)),
        noteIndexes,
        lyricText: sortedLyrics[lineIndex]?.text.trim() ?? null,
      });
    }
    return definitions;
  }

  let current: number[] = [];
  const flush = () => {
    if (current.length === 0) return;
    const first = notes[current[0]!]!;
    definitions.push({
      index: definitions.length,
      start: first.start,
      end: Math.max(...current.map((index) => notes[index]?.end ?? first.end)),
      noteIndexes: current,
      lyricText: null,
    });
    current = [];
  };

  for (let noteIndex = 0; noteIndex < notes.length; noteIndex += 1) {
    const note = notes[noteIndex];
    if (!note) continue;
    if (current.length > 0) {
      const firstIndex = current[0]!;
      const first = notes[firstIndex]!;
      const previousIndex = current[current.length - 1]!;
      const previous = notes[previousIndex]!;
      const gap = note.start - previous.end;
      const span = note.start - first.start;
      if (gap > SCORING_PHRASE_GAP_SECONDS || span >= SCORING_PHRASE_WINDOW_SECONDS) {
        flush();
      }
    }
    current.push(noteIndex);
  }
  flush();
  return definitions;
}

/** Construit les phrases à partir des paroles si elles existent, sinon par fenêtres de 5 s. */
export function buildScorePhrases(
  notes: readonly TargetNote[],
  lyrics: readonly LyricsLine[] = [],
): PhraseDefinition[] {
  return buildPhraseDefinitions(notes, lyrics);
}

export class ScoringEngine {
  private readonly notes: TargetNote[];
  private readonly phrases: PhraseDefinition[];
  private readonly noteToPhrase: number[];
  private toleranceCents: number;
  private readonly minClarity: number;

  private targetFrames = 0;
  private correctFrames = 0;
  private errorFrames = 0;
  private missedNotes = 0;
  private targetTimeSeconds = 0;
  private justTimeSeconds = 0;
  private combo = 0;
  private bestCombo = 0;
  private reliableVoiceFrames = 0;
  private outcome: ScoringFrameOutcome = 'no-target';
  private currentPhraseIndex = -1;

  private readonly phraseStats: MutablePhraseStats[];
  private readonly noteStats = new Map<number, NoteStats>();
  private readonly missedReported = new Set<number>();
  private lastActiveNoteIndex = -1;
  private lastTimestamp: number | null = null;
  private lastTraceTime = Number.NEGATIVE_INFINITY;
  private readonly trace: ScoreTracePoint[] = [];

  constructor(options: ScoringEngineOptions) {
    this.notes = [...(options.notes ?? [])];
    this.phrases = buildPhraseDefinitions(this.notes, options.lyrics ?? []);
    this.noteToPhrase = new Array<number>(this.notes.length).fill(-1);
    for (const phrase of this.phrases) {
      for (const noteIndex of phrase.noteIndexes) {
        if (noteIndex >= 0 && noteIndex < this.noteToPhrase.length) {
          this.noteToPhrase[noteIndex] = phrase.index;
        }
      }
    }
    this.phraseStats = this.phrases.map(() => ({
      targetFrames: 0,
      correctFrames: 0,
      voiceFrames: 0,
      targetTimeSeconds: 0,
      justTimeSeconds: 0,
    }));
    this.toleranceCents = sanitizeTolerance(options.toleranceCents);
    const minClarity = options.minClarity;
    this.minClarity =
      finite(minClarity) && minClarity >= 0 && minClarity <= 1
        ? minClarity
        : SCORING_DEFAULT_MIN_CLARITY;
  }

  getToleranceCents(): number {
    return this.toleranceCents;
  }

  /** Modifie la tolérance pour les trames suivantes (les trames passées ne sont pas recalculées). */
  setToleranceCents(value: number): void {
    this.toleranceCents = sanitizeTolerance(value);
  }

  getPhrases(): readonly PhraseDefinition[] {
    return this.phrases;
  }

  private phraseIndexForNote(noteIndex: number): number {
    if (!Number.isInteger(noteIndex) || noteIndex < 0 || noteIndex >= this.noteToPhrase.length) {
      return -1;
    }
    return this.noteToPhrase[noteIndex] ?? -1;
  }

  private noteStatsFor(noteIndex: number): NoteStats {
    let stats = this.noteStats.get(noteIndex);
    if (!stats) {
      stats = { targetFrames: 0, correctFrames: 0, voiceFrames: 0 };
      this.noteStats.set(noteIndex, stats);
    }
    return stats;
  }

  /** Finalise une note quand la cible change ou à la fin de la chanson. */
  private finalizeNote(noteIndex: number): boolean {
    if (noteIndex < 0 || this.missedReported.has(noteIndex)) return false;
    const stats = this.noteStats.get(noteIndex);
    if (!stats || stats.targetFrames <= 0) return false;
    const ratio = stats.correctFrames / stats.targetFrames;
    if (ratio < SCORING_MISSED_NOTE_RATIO) {
      this.missedReported.add(noteIndex);
      this.missedNotes += 1;
      this.combo = 0;
      return true;
    }
    return false;
  }

  /**
   * Fait avancer l'horloge de score sans trame vocale : détecte les fins de note
   * manquées même quand le micro ne produit aucune trame.
   */
  advance(timestampSeconds: number, activeNoteIndex: number | null | undefined): boolean {
    const timestamp = sanitizeTimestamp(timestampSeconds);
    const active =
      typeof activeNoteIndex === 'number' && Number.isInteger(activeNoteIndex)
        ? activeNoteIndex >= 0 && activeNoteIndex < this.notes.length
          ? activeNoteIndex
          : -1
        : findActiveNoteIndex(this.notes, timestamp);
    this.currentPhraseIndex = active >= 0 ? this.phraseIndexForNote(active) : -1;
    if (active !== this.lastActiveNoteIndex) {
      const missed = this.finalizeNote(this.lastActiveNoteIndex);
      this.lastActiveNoteIndex = active;
      return missed;
    }
    return false;
  }

  /** Signale un déplacement du transport (boucle ou recherche) sans compter de note manquée. */
  notifySeek(timestampSeconds: number, activeNoteIndex: number | null | undefined): void {
    const timestamp = sanitizeTimestamp(timestampSeconds);
    this.lastTimestamp = timestamp;
    const active =
      typeof activeNoteIndex === 'number' && Number.isInteger(activeNoteIndex)
        ? activeNoteIndex >= 0 && activeNoteIndex < this.notes.length
          ? activeNoteIndex
          : -1
        : findActiveNoteIndex(this.notes, timestamp);
    this.lastActiveNoteIndex = active;
    this.currentPhraseIndex = active >= 0 ? this.phraseIndexForNote(active) : -1;
  }

  evaluateFrame(input: ScoringFrameInput): ScoringFrameResult {
    const timestamp = sanitizeTimestamp(input.timestampSeconds);
    const activeIndex =
      typeof input.activeNoteIndex === 'number' && Number.isInteger(input.activeNoteIndex)
        ? input.activeNoteIndex >= 0 && input.activeNoteIndex < this.notes.length
          ? input.activeNoteIndex
          : -1
        : findActiveNoteIndex(this.notes, timestamp);
    const activeNote = activeIndex >= 0 ? (this.notes[activeIndex] ?? null) : null;
    const targetMidi =
      finite(input.targetMidi) && input.targetMidi >= 0 && input.targetMidi <= 127
        ? input.targetMidi
        : (activeNote?.midi ?? null);

    const explicitDelta = finite(input.deltaSeconds) ? input.deltaSeconds : null;
    const delta =
      explicitDelta !== null
        ? clamp(explicitDelta, 0, SCORING_MAX_FRAME_SECONDS)
        : this.lastTimestamp !== null
          ? clamp(timestamp - this.lastTimestamp, 0, SCORING_MAX_FRAME_SECONDS)
          : SCORING_DEFAULT_FRAME_SECONDS;
    this.lastTimestamp = timestamp;

    const missedOnTransition = this.advance(timestamp, activeIndex);
    const phraseIndex = activeIndex >= 0 ? this.phraseIndexForNote(activeIndex) : -1;

    const voiceMidi = finite(input.voiceMidi) ? input.voiceMidi : null;
    const clarity = sanitizeClarity(input.clarity);
    const reliable =
      input.voiceReliable !== false &&
      voiceMidi !== null &&
      input.voiceState !== 'silence' &&
      input.voiceState !== 'uncertain' &&
      clarity >= this.minClarity;
    const shift = sanitizeShift(input.octaveShift);
    const shiftedMidi = reliable && voiceMidi !== null ? voiceMidi + shift : null;

    let outcome: ScoringFrameOutcome;
    let points = 0;
    let cents: number | null = null;
    let comboBroken = false;
    const noteMissed = missedOnTransition;

    if (targetMidi === null || activeIndex < 0) {
      outcome = 'no-target';
    } else if (!reliable || shiftedMidi === null) {
      outcome = 'missed-voice';
    } else {
      cents = (shiftedMidi - targetMidi) * 100;
      if (!Number.isFinite(cents)) cents = null;
      const just = cents !== null && Math.abs(cents) <= this.toleranceCents;
      if (just) {
        outcome = 'correct';
        points = SCORING_FRAME_MAX_POINTS;
      } else {
        outcome = 'incorrect';
        points = 0;
        if (this.combo !== 0) comboBroken = true;
        this.combo = 0;
        this.errorFrames += 1;
      }
    }

    if (activeIndex >= 0 && targetMidi !== null) {
      const noteStats = this.noteStatsFor(activeIndex);
      const phraseStat = phraseIndex >= 0 ? this.phraseStats[phraseIndex] : undefined;
      this.targetFrames += 1;
      this.targetTimeSeconds += delta;
      noteStats.targetFrames += 1;
      if (phraseStat) {
        phraseStat.targetFrames += 1;
        phraseStat.targetTimeSeconds += delta;
      }
      if (outcome === 'missed-voice') {
        // Trame cible sans voix fiable : 0 point, combo conservé jusqu'à la fin de note.
      } else if (outcome === 'correct') {
        this.correctFrames += 1;
        this.justTimeSeconds += delta;
        this.combo += 1;
        if (this.combo > this.bestCombo) this.bestCombo = this.combo;
        noteStats.correctFrames += 1;
        if (phraseStat) {
          phraseStat.correctFrames += 1;
          phraseStat.justTimeSeconds += delta;
        }
      }
      if (reliable) {
        noteStats.voiceFrames += 1;
        if (phraseStat) phraseStat.voiceFrames += 1;
      }
    }

    if (reliable && shiftedMidi !== null) {
      this.reliableVoiceFrames += 1;
      if (timestamp - this.lastTraceTime >= SCORING_TRACE_MIN_INTERVAL_SECONDS) {
        if (this.trace.length < SCORING_TRACE_MAX_POINTS) {
          const justForTrace =
            targetMidi !== null && activeIndex >= 0 && cents !== null
              ? Math.abs(cents) <= this.toleranceCents
              : null;
          this.trace.push({
            timeSeconds: timestamp,
            midi: shiftedMidi,
            just: justForTrace,
            clarity,
          });
        }
        this.lastTraceTime = timestamp;
      }
    }

    this.outcome = outcome;
    this.currentPhraseIndex = phraseIndex;
    return {
      outcome,
      points,
      cents,
      combo: this.combo,
      comboBroken,
      noteMissed,
      phraseIndex,
    };
  }

  /** Finalise la dernière note active (fin de chanson) et retourne si elle est manquée. */
  finish(timestampSeconds: number): boolean {
    const timestamp = sanitizeTimestamp(timestampSeconds);
    const missed = this.finalizeNote(this.lastActiveNoteIndex);
    this.lastActiveNoteIndex = -1;
    this.currentPhraseIndex = -1;
    this.lastTimestamp = timestamp;
    this.outcome = 'no-target';
    return missed;
  }

  private scorePercent(correct: number, total: number): number | null {
    if (total <= 0) return null;
    return Math.round(clamp((correct / total) * 100, 0, 100));
  }

  getDisplay(): ScoreDisplay {
    const currentPhrase = this.currentPhraseIndex;
    const stats = currentPhrase >= 0 ? this.phraseStats[currentPhrase] : undefined;
    return {
      score: this.scorePercent(this.correctFrames, this.targetFrames) ?? 0,
      targetFrames: this.targetFrames,
      percentJustTime:
        this.targetTimeSeconds > 0
          ? Math.round(clamp((this.justTimeSeconds / this.targetTimeSeconds) * 100, 0, 100))
          : 0,
      combo: this.combo,
      bestCombo: this.bestCombo,
      currentPhraseScore: stats ? this.scorePercent(stats.correctFrames, stats.targetFrames) : null,
      phraseIndex: currentPhrase,
      outcome: this.outcome,
      hasReliableVoice: this.reliableVoiceFrames > 0,
      missedNotes: this.missedNotes,
    };
  }

  getSummary(durationSeconds: number): SongScoreSummary {
    const duration = finite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0;
    const phrases: PhraseScoreSummary[] = this.phrases.map((phrase, index) => {
      const stats = this.phraseStats[index] ?? {
        targetFrames: 0,
        correctFrames: 0,
        voiceFrames: 0,
        targetTimeSeconds: 0,
        justTimeSeconds: 0,
      };
      const firstMidi = phrase.noteIndexes.length
        ? (this.notes[phrase.noteIndexes[0]!]?.midi ?? null)
        : null;
      const lastMidi = phrase.noteIndexes.length
        ? (this.notes[phrase.noteIndexes[phrase.noteIndexes.length - 1]!]?.midi ?? null)
        : null;
      const score = this.scorePercent(stats.correctFrames, stats.targetFrames);
      const parts: string[] = [`Phrase ${index + 1}`, `(${rangeLabel(phrase.start, phrase.end)})`];
      if (phrase.lyricText) {
        parts.push(`« ${phrase.lyricText} »`);
      } else {
        parts.push(`${noteLabel(firstMidi)} à ${noteLabel(lastMidi)}`);
      }
      if (score !== null) parts.push(`— ${score} % de justesse`);
      return {
        index,
        start: phrase.start,
        end: phrase.end,
        score,
        targetFrames: stats.targetFrames,
        correctFrames: stats.correctFrames,
        voiceFrames: stats.voiceFrames,
        targetTimeSeconds: stats.targetTimeSeconds,
        justTimeSeconds: stats.justTimeSeconds,
        justPercent:
          stats.targetTimeSeconds > 0
            ? Math.round(clamp((stats.justTimeSeconds / stats.targetTimeSeconds) * 100, 0, 100))
            : 0,
        lyricText: phrase.lyricText,
        noteCount: phrase.noteIndexes.length,
        firstMidi,
        lastMidi,
        label: parts.join(' '),
      };
    });

    const hardPassages: HardPassage[] = phrases
      .filter(
        (phrase) =>
          phrase.score !== null &&
          phrase.score < HARD_PASSAGE_THRESHOLD &&
          phrase.voiceFrames >= HARD_PASSAGE_MIN_VOICE_FRAMES,
      )
      .sort((a, b) => {
        if ((a.score ?? 0) !== (b.score ?? 0)) return (a.score ?? 0) - (b.score ?? 0);
        return a.start - b.start;
      })
      .slice(0, HARD_PASSAGE_LIMIT)
      .map((phrase) => ({
        phraseIndex: phrase.index,
        start: phrase.start,
        end: phrase.end,
        score: phrase.score ?? 0,
        label: phrase.label,
        positionLabel: rangeLabel(phrase.start, phrase.end),
      }));

    const score = this.scorePercent(this.correctFrames, this.targetFrames) ?? 0;
    return {
      score,
      percentJustTime:
        this.targetTimeSeconds > 0
          ? Math.round(clamp((this.justTimeSeconds / this.targetTimeSeconds) * 100, 0, 100))
          : 0,
      bestCombo: this.bestCombo,
      currentCombo: this.combo,
      targetFrames: this.targetFrames,
      correctFrames: this.correctFrames,
      errorFrames: this.errorFrames,
      missedNotes: this.missedNotes,
      reliableVoiceFrames: this.reliableVoiceFrames,
      hasReliableVoice: this.reliableVoiceFrames > 0,
      phrases,
      hardPassages,
      traceSummary: this.trace.map((point) => ({ ...point })),
      durationSeconds: duration,
    };
  }
}
