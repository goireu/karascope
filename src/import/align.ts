/**
 * Alignement déterministe syllabes ↔ notes par programme dynamique.
 * Port TypeScript local de `tools/chart/karascope_chart/align.py`.
 */

import type {
  Alignment,
  AlignmentLine,
  AlignmentSyllable,
  LyricsLine,
  TargetNote,
} from '../song/types';
import { syllabifyText, type SyllabifyLanguage, type Syllable } from './syllabify';

export const ENGINE_DETERMINISTIC = 'deterministic-dp-v1';
const MIN_SLOT_SECONDS = 0.001;

const SKIP_NOTE_COST = 0.6;
const MELISMA_EXTRA_NOTE_COST = 0.45;
const EMPTY_SYLLABLE_COST = 1.5;
const BALANCE_WEIGHT = 0.05;
const SHARED_NOTE_CONFIDENCE_FACTOR = 0.85;

export interface AlignmentOptions {
  language?: SyllabifyLanguage;
  lineToleranceSeconds?: number;
  maxMelismaGapSeconds?: number;
  minNoteConfidence?: number;
  shortNoteShareSeconds?: number;
  engine?: string;
  backend?: string;
  fallback?: boolean;
  fallbackReason?: string;
}

interface ResolvedAlignmentOptions {
  readonly language: SyllabifyLanguage;
  readonly lineToleranceSeconds: number;
  readonly maxMelismaGapSeconds: number;
  readonly minNoteConfidence: number;
  readonly shortNoteShareSeconds: number;
  readonly engine: string;
  readonly backend: string;
  readonly fallback: boolean;
  readonly fallbackReason?: string;
}

interface NormalizedNote {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly confidence: number;
}

interface CandidateNote extends NormalizedNote {
  readonly clipStart: number;
  readonly clipEnd: number;
}

interface Interval {
  start: number;
  end: number;
  shared?: boolean;
}

function resolveOptions(options: AlignmentOptions = {}): ResolvedAlignmentOptions {
  const resolved: ResolvedAlignmentOptions = {
    language: options.language ?? 'auto',
    lineToleranceSeconds: options.lineToleranceSeconds ?? 0.15,
    maxMelismaGapSeconds: options.maxMelismaGapSeconds ?? 0.2,
    minNoteConfidence: options.minNoteConfidence ?? 0.05,
    shortNoteShareSeconds: options.shortNoteShareSeconds ?? 0.25,
    engine: options.engine ?? ENGINE_DETERMINISTIC,
    backend: options.backend ?? 'deterministic',
    fallback: options.fallback ?? false,
    ...(options.fallbackReason !== undefined ? { fallbackReason: options.fallbackReason } : {}),
  };
  if (!Number.isFinite(resolved.lineToleranceSeconds) || resolved.lineToleranceSeconds < 0) {
    throw new Error('La tolérance de ligne doit être un nombre fini supérieur ou égal à 0.');
  }
  if (!Number.isFinite(resolved.maxMelismaGapSeconds) || resolved.maxMelismaGapSeconds < 0) {
    throw new Error('Le seuil de silence de mélisme doit être supérieur ou égal à 0.');
  }
  if (!(resolved.minNoteConfidence >= 0 && resolved.minNoteConfidence <= 1)) {
    throw new Error('La confiance minimale de note doit être comprise entre 0 et 1.');
  }
  if (!Number.isFinite(resolved.shortNoteShareSeconds) || resolved.shortNoteShareSeconds < 0) {
    throw new Error('Le seuil de note courte doit être supérieur ou égal à 0.');
  }
  return resolved;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function round4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

function normalizeNotes(notes: readonly TargetNote[] | undefined): NormalizedNote[] {
  const normalized: NormalizedNote[] = [];
  (notes ?? []).forEach((note, index) => {
    if (!note || typeof note !== 'object') return;
    if (!isFiniteNumber(note.start) || !isFiniteNumber(note.end)) return;
    if (note.end <= note.start) return;
    const confidence = isFiniteNumber(note.confidence)
      ? Math.max(0, Math.min(1, note.confidence))
      : 1;
    normalized.push({ index, start: note.start, end: note.end, confidence });
  });
  return normalized;
}

function lineBaseWindow(
  lines: readonly LyricsLine[],
  lineIndex: number,
  duration: number,
): [number, number] | null {
  const line = lines[lineIndex];
  if (!line || !isFiniteNumber(line.start)) return null;
  const start = Math.max(0, line.start);
  if (start >= duration) return null;
  let end: number | null = null;
  if (isFiniteNumber(line.end) && line.end > start) end = line.end;
  if (end === null) {
    for (let index = lineIndex + 1; index < lines.length; index += 1) {
      const following = lines[index];
      if (following && isFiniteNumber(following.start) && following.start > start) {
        end = following.start;
        break;
      }
    }
  }
  if (end === null) end = duration;
  end = Math.min(end, duration);
  if (end <= start) {
    end = Math.min(duration, start + Math.max(0.05, Math.min(0.25, duration / 4)));
  }
  if (end <= start) return null;
  return [start, end];
}

function clipInterval(
  start: number,
  end: number,
  windowStart: number,
  windowEnd: number,
): [number, number] | null {
  const clippedStart = Math.max(start, windowStart);
  const clippedEnd = Math.min(end, windowEnd);
  if (clippedEnd <= clippedStart + 1e-9) return null;
  return [clippedStart, clippedEnd];
}

interface DpParent {
  readonly fromI: number;
  readonly fromJ: number;
  readonly kind: 'skip' | 'empty' | 'block';
  readonly length: number;
}

function dpAlign(
  syllableCount: number,
  candidateNotes: readonly CandidateNote[],
  options: ResolvedAlignmentOptions,
): number[][] {
  const noteCount = candidateNotes.length;
  if (syllableCount <= 0) return [];
  if (noteCount <= 0) return Array.from({ length: syllableCount }, () => []);
  const target = noteCount / syllableCount;
  const costs: number[][] = Array.from({ length: syllableCount + 1 }, () =>
    Array.from({ length: noteCount + 1 }, () => Number.POSITIVE_INFINITY),
  );
  const parents: Array<Array<DpParent | null>> = Array.from({ length: syllableCount + 1 }, () =>
    Array.from({ length: noteCount + 1 }, () => null),
  );
  const setCost = (i: number, j: number, value: number) => {
    const row = costs[i];
    if (row) row[j] = value;
  };
  const getCost = (i: number, j: number): number => costs[i]?.[j] ?? Number.POSITIVE_INFINITY;
  setCost(0, 0, 0);

  const relax = (
    fromI: number,
    fromJ: number,
    toI: number,
    toJ: number,
    addedCost: number,
    kind: DpParent['kind'],
    length: number,
  ) => {
    const candidate = getCost(fromI, fromJ) + addedCost;
    if (candidate + 1e-12 < getCost(toI, toJ)) {
      setCost(toI, toJ, candidate);
      const row = parents[toI];
      if (row) row[toJ] = { fromI, fromJ, kind, length };
    }
  };

  for (let i = 0; i <= syllableCount; i += 1) {
    for (let j = 0; j <= noteCount; j += 1) {
      const baseCost = getCost(i, j);
      if (!Number.isFinite(baseCost)) continue;
      if (j < noteCount) {
        relax(i, j, i, j + 1, SKIP_NOTE_COST, 'skip', 0);
      }
      if (i < syllableCount) {
        relax(i, j, i + 1, j, EMPTY_SYLLABLE_COST, 'empty', 0);
        for (let length = 1; length <= noteCount - j; length += 1) {
          if (length > 1) {
            const previous = candidateNotes[j + length - 2];
            const current = candidateNotes[j + length - 1];
            if (!previous || !current) break;
            if (current.start - previous.end > options.maxMelismaGapSeconds + 1e-9) break;
          }
          const blockCost =
            MELISMA_EXTRA_NOTE_COST * (length - 1) + BALANCE_WEIGHT * Math.abs(length - target);
          relax(i, j, i + 1, j + length, blockCost, 'block', length);
        }
      }
    }
  }

  const assignments: number[][] = Array.from({ length: syllableCount }, () => []);
  let stateI = syllableCount;
  let stateJ = noteCount;
  const transitions: Array<{ parent: DpParent; targetI: number; targetJ: number }> = [];
  while (stateI !== 0 || stateJ !== 0) {
    const parent = parents[stateI]?.[stateJ] ?? null;
    if (!parent) break;
    transitions.push({ parent, targetI: stateI, targetJ: stateJ });
    stateI = parent.fromI;
    stateJ = parent.fromJ;
  }
  transitions.reverse();
  let sourceSyllable = 0;
  for (const transition of transitions) {
    const { parent, targetI } = transition;
    if (parent.kind === 'skip') continue;
    if (parent.kind === 'empty') {
      sourceSyllable += 1;
      continue;
    }
    if (parent.kind === 'block') {
      const indices: number[] = [];
      for (let offset = 0; offset < parent.length; offset += 1) {
        const note = candidateNotes[parent.fromJ + offset];
        if (note) indices.push(note.index);
      }
      if (sourceSyllable < assignments.length) assignments[sourceSyllable] = indices;
      sourceSyllable = Math.min(sourceSyllable + 1, targetI);
    }
  }
  return assignments;
}

function mergeSharing(
  vocalPositions: readonly number[],
  assignments: readonly number[][],
  notesByIndex: ReadonlyMap<number, NormalizedNote>,
  options: ResolvedAlignmentOptions,
): Map<number, number[]> {
  const result = new Map<number, number[]>();
  vocalPositions.forEach((position, index) => {
    result.set(position, [...(assignments[index] ?? [])]);
  });

  const canShare = (otherPosition: number, position: number): boolean => {
    if (Math.abs(otherPosition - position) !== 1) return false;
    const otherNotes = result.get(otherPosition) ?? [];
    if (otherNotes.length !== 1) return false;
    const noteIndex = otherNotes[0];
    if (noteIndex === undefined) return false;
    const note = notesByIndex.get(noteIndex);
    if (!note) return false;
    return note.end - note.start <= options.shortNoteShareSeconds + 1e-9;
  };

  for (let index = 0; index < vocalPositions.length; index += 1) {
    const position = vocalPositions[index];
    if (position === undefined) continue;
    if ((result.get(position) ?? []).length > 0) continue;
    const previousPosition = index > 0 ? vocalPositions[index - 1] : undefined;
    const nextPosition = index + 1 < vocalPositions.length ? vocalPositions[index + 1] : undefined;
    if (previousPosition !== undefined && canShare(previousPosition, position)) {
      result.set(position, [...(result.get(previousPosition) ?? [])]);
    } else if (nextPosition !== undefined && canShare(nextPosition, position)) {
      result.set(position, [...(result.get(nextPosition) ?? [])]);
    }
  }

  for (let index = 0; index < vocalPositions.length; index += 1) {
    const position = vocalPositions[index];
    if (position === undefined) continue;
    if ((result.get(position) ?? []).length > 0) continue;
    if (index > 0 && index + 1 < vocalPositions.length) {
      const previousPosition = vocalPositions[index - 1];
      const nextPosition = vocalPositions[index + 1];
      if (previousPosition === undefined || nextPosition === undefined) continue;
      const previousNotes = result.get(previousPosition) ?? [];
      const nextNotes = result.get(nextPosition) ?? [];
      if (
        previousNotes.length === 1 &&
        previousNotes.length === nextNotes.length &&
        previousNotes[0] === nextNotes[0]
      ) {
        const noteIndex = previousNotes[0];
        const note = noteIndex === undefined ? undefined : notesByIndex.get(noteIndex);
        if (
          note &&
          note.end - note.start <= options.shortNoteShareSeconds + 1e-9 &&
          Math.abs(nextPosition - previousPosition) <= 2 &&
          Math.abs(position - previousPosition) === 1 &&
          Math.abs(nextPosition - position) === 1
        ) {
          result.set(position, [...previousNotes]);
        }
      }
    }
  }
  return result;
}

function allocateUnassigned(
  intervals: Array<Interval | null>,
  windowStart: number,
  windowEnd: number,
): void {
  const count = intervals.length;
  let index = 0;
  while (index < count) {
    if (intervals[index] !== null) {
      index += 1;
      continue;
    }
    const runStart = index;
    while (index < count && intervals[index] === null) index += 1;
    const runEnd = index;
    const runLength = runEnd - runStart;
    const leftIndex = runStart - 1;
    const rightIndex = runEnd;
    const leftInterval = leftIndex >= 0 ? (intervals[leftIndex] ?? null) : null;
    const rightInterval = rightIndex < count ? (intervals[rightIndex] ?? null) : null;
    let leftBound = leftInterval ? leftInterval.end : windowStart;
    let rightBound = rightInterval ? rightInterval.start : windowEnd;
    let gap = rightBound - leftBound;
    if (gap < runLength * MIN_SLOT_SECONDS) {
      const desired = runLength * MIN_SLOT_SECONDS;
      let need = Math.max(0, desired - Math.max(0, gap));
      if (leftInterval && need > 0) {
        const capacity = Math.max(0, (leftInterval.end - leftInterval.start) * 0.9);
        const take = Math.min(need, capacity);
        leftInterval.end -= take;
        leftBound -= take;
        need -= take;
      }
      if (rightInterval && need > 0) {
        const capacity = Math.max(0, (rightInterval.end - rightInterval.start) * 0.9);
        const take = Math.min(need, capacity);
        rightInterval.start += take;
        rightBound += take;
      }
      gap = rightBound - leftBound;
      if (gap <= 0) {
        leftBound = windowStart;
        rightBound = windowEnd;
        gap = rightBound - leftBound;
      }
    }
    let slot = runLength > 0 ? gap / runLength : 0;
    if (slot <= 0) {
      slot = Math.max(1e-6, (windowEnd - windowStart) / Math.max(1, count));
      leftBound = windowStart;
    }
    for (let offset = 0; offset < runLength; offset += 1) {
      const start = leftBound + slot * offset;
      let end = leftBound + slot * (offset + 1);
      if (end <= start) end = start + 1e-6;
      intervals[runStart + offset] = { start, end };
    }
  }
  for (const item of intervals) {
    if (!item) continue;
    item.start = Math.min(Math.max(windowStart, item.start), windowEnd);
    item.end = Math.min(Math.max(item.start + 1e-6, item.end), windowEnd);
    if (item.end <= item.start) {
      item.end = Math.min(windowEnd, item.start + 1e-6);
      if (item.end <= item.start) item.start = Math.max(windowStart, item.end - 1e-6);
    }
  }
}

function hasLetter(text: string): boolean {
  return /\p{L}/u.test(text);
}

/**
 * Aligne les lignes de paroles sur les notes cibles. Le résultat respecte le
 * contrat `Alignment` (version 1) et est validable par `validateChart`.
 */
export function alignLyrics(
  lyrics: readonly LyricsLine[] | undefined,
  notes: readonly TargetNote[] | undefined,
  optionsIn: AlignmentOptions & { duration: number },
): Alignment {
  const { duration, ...partialOptions } = optionsIn;
  const options = resolveOptions(partialOptions);
  const lyricsList = (lyrics ?? []).filter((line): line is LyricsLine => Boolean(line));
  const notesList = normalizeNotes(notes);
  const notesByIndex = new Map<number, NormalizedNote>(notesList.map((note) => [note.index, note]));
  const alignmentLines: AlignmentLine[] = [];

  if (!isFiniteNumber(duration) || duration <= 0) {
    return {
      version: 1,
      engine: options.engine,
      backend: options.backend,
      fallback: options.fallback,
      ...(options.fallbackReason ? { fallbackReason: options.fallbackReason.slice(0, 500) } : {}),
      lines: [],
    };
  }

  const claimed = new Set<number>();
  let lastAssignedIndex = -1;

  for (let lineIndex = 0; lineIndex < lyricsList.length; lineIndex += 1) {
    const line = lyricsList[lineIndex];
    if (!line) continue;
    const baseWindow = lineBaseWindow(lyricsList, lineIndex, duration);
    if (!baseWindow) continue;
    const [baseStart, baseEnd] = baseWindow;
    const effectiveStart = Math.max(0, baseStart - options.lineToleranceSeconds);
    const effectiveEnd = Math.min(duration, baseEnd + options.lineToleranceSeconds);
    if (effectiveEnd <= effectiveStart) continue;
    const rawText = typeof line.text === 'string' ? line.text : '';
    const lineText = rawText.trim();
    if (!lineText) continue;
    let syllables: Syllable[];
    try {
      syllables = syllabifyText(lineText, { language: options.language });
    } catch {
      continue;
    }
    const fullSyllables = syllables;
    const vocalPositions = fullSyllables
      .map((syllable, position) => (hasLetter(syllable.text) ? position : -1))
      .filter((position) => position >= 0);

    let ownerEnd = effectiveEnd;
    for (
      let followingIndex = lineIndex + 1;
      followingIndex < lyricsList.length;
      followingIndex += 1
    ) {
      const following = lyricsList[followingIndex];
      if (following && isFiniteNumber(following.start) && following.start > baseStart) {
        ownerEnd = Math.min(ownerEnd, following.start);
        break;
      }
    }
    const candidateNotes: CandidateNote[] = [];
    for (const note of notesList) {
      if (note.index <= lastAssignedIndex || claimed.has(note.index)) continue;
      if (note.confidence < options.minNoteConfidence) continue;
      if (note.start < effectiveStart - 1e-9 || note.start >= ownerEnd - 1e-9) continue;
      const clipped = clipInterval(note.start, note.end, effectiveStart, effectiveEnd);
      if (!clipped) continue;
      candidateNotes.push({ ...note, clipStart: clipped[0], clipEnd: clipped[1] });
    }
    candidateNotes.sort((a, b) => a.start - b.start || a.index - b.index);

    const assignments = dpAlign(vocalPositions.length, candidateNotes, options);
    const assignmentByPosition = mergeSharing(vocalPositions, assignments, notesByIndex, options);

    const intervals: Array<Interval | null> = Array.from(
      { length: fullSyllables.length },
      () => null,
    );
    const sharedGroups = new Map<number, number[]>();
    for (let position = 0; position < fullSyllables.length; position += 1) {
      const assigned = assignmentByPosition.get(position) ?? [];
      if (assigned.length === 1) {
        const noteIndex = assigned[0];
        if (noteIndex === undefined) continue;
        const note = notesByIndex.get(noteIndex);
        if (!note) continue;
        let group = sharedGroups.get(noteIndex);
        if (!group) {
          group = [];
          sharedGroups.set(noteIndex, group);
        }
        const previousPosition = group[group.length - 1];
        if (
          group.length === 0 ||
          (previousPosition !== undefined && position === previousPosition + 1)
        ) {
          group.push(position);
        } else {
          group = [position];
          sharedGroups.set(noteIndex, group);
        }
      }
    }
    for (const [noteIndex, positions] of sharedGroups) {
      const note = notesByIndex.get(noteIndex);
      if (!note) continue;
      const clipped = clipInterval(note.start, note.end, effectiveStart, effectiveEnd);
      if (!clipped) continue;
      const [noteStart, noteEnd] = clipped;
      const shareCount = positions.length;
      positions.forEach((position, partIndex) => {
        const partStart = noteStart + ((noteEnd - noteStart) * partIndex) / shareCount;
        const partEnd = noteStart + ((noteEnd - noteStart) * (partIndex + 1)) / shareCount;
        intervals[position] = { start: partStart, end: partEnd, shared: shareCount > 1 };
      });
    }

    fullSyllables.forEach((_syllable, position) => {
      const assigned = assignmentByPosition.get(position) ?? [];
      if (assigned.length === 0) return;
      if (assigned.length === 1) {
        if (intervals[position] !== null) return;
        const noteIndex = assigned[0];
        if (noteIndex === undefined) return;
        const note = notesByIndex.get(noteIndex);
        if (!note) return;
        const clipped = clipInterval(note.start, note.end, effectiveStart, effectiveEnd);
        if (clipped) intervals[position] = { start: clipped[0], end: clipped[1], shared: false };
        return;
      }
      const notesForSyllable = assigned
        .map((noteIndex) => notesByIndex.get(noteIndex))
        .filter((note): note is NormalizedNote => note !== undefined);
      if (notesForSyllable.length === 0) return;
      const first = notesForSyllable[0];
      const last = notesForSyllable[notesForSyllable.length - 1];
      if (!first || !last) return;
      const clippedFirst = clipInterval(first.start, first.end, effectiveStart, effectiveEnd);
      const clippedLast = clipInterval(last.start, last.end, effectiveStart, effectiveEnd);
      if (clippedFirst && clippedLast) {
        intervals[position] = { start: clippedFirst[0], end: clippedLast[1], shared: false };
      }
    });
    allocateUnassigned(intervals, effectiveStart, effectiveEnd);

    const roundedStart = round6(effectiveStart);
    const roundedEnd = round6(effectiveEnd);
    const lineSyllables: AlignmentSyllable[] = [];
    fullSyllables.forEach((syllable, position) => {
      const assigned = assignmentByPosition.get(position) ?? [];
      const interval = intervals[position] ?? { start: effectiveStart, end: effectiveEnd };
      let startValue = round6(interval.start);
      let endValue = round6(interval.end);
      if (endValue <= startValue) endValue = round6(startValue + 0.001);
      if (startValue < roundedStart) startValue = roundedStart;
      if (startValue > roundedEnd) startValue = roundedEnd;
      if (endValue > roundedEnd) endValue = roundedEnd;
      if (endValue <= startValue) {
        startValue = Math.max(roundedStart, startValue - 0.001);
        endValue = Math.min(roundedEnd, startValue + 0.001);
        if (endValue <= startValue) {
          const fallbackStart = Math.max(effectiveStart, effectiveEnd - 0.001);
          startValue = round6(fallbackStart);
          endValue = roundedEnd;
        }
      }
      let confidence = 0;
      if (assigned.length > 0) {
        let confidenceSum = 0;
        for (const noteIndex of assigned) {
          const note = notesByIndex.get(noteIndex);
          if (note) confidenceSum += note.confidence;
        }
        const meanConfidence = confidenceSum / assigned.length;
        const span = Math.max(1e-9, interval.end - interval.start);
        let overlap = 0;
        for (const noteIndex of assigned) {
          const note = notesByIndex.get(noteIndex);
          if (!note) continue;
          overlap += Math.max(
            0,
            Math.min(interval.end, note.end) - Math.max(interval.start, note.start),
          );
        }
        const coverage = Math.min(1, overlap / span);
        const factor = interval.shared ? SHARED_NOTE_CONFIDENCE_FACTOR : 1;
        confidence = round4(
          Math.max(0, Math.min(1, meanConfidence * (0.7 + 0.3 * coverage) * factor)),
        );
      }
      const payload: AlignmentSyllable = {
        text: syllable.text,
        start: startValue,
        end: endValue,
        noteIndices: [...assigned],
        melisma: assigned.length > 1,
        confidence,
        textStart: syllable.start,
        textEnd: syllable.end,
      };
      lineSyllables.push(payload);
    });

    let previousEnd = roundedStart;
    for (const syllablePayload of lineSyllables) {
      if (syllablePayload.start < previousEnd - 0.02) {
        syllablePayload.start = previousEnd;
        if (syllablePayload.end <= syllablePayload.start) {
          syllablePayload.end = Math.min(roundedEnd, syllablePayload.start + 0.001);
        }
      }
      if (syllablePayload.end <= syllablePayload.start) {
        if (syllablePayload.start > roundedStart) {
          syllablePayload.start = Math.max(roundedStart, round6(syllablePayload.end - 0.001));
        }
        if (syllablePayload.end <= syllablePayload.start) {
          syllablePayload.end = Math.min(duration, round6(syllablePayload.start + 0.001));
        }
        if (syllablePayload.end <= syllablePayload.start && syllablePayload.start > 0) {
          syllablePayload.start = Math.max(0, round6(syllablePayload.end - 0.001));
        }
      }
      previousEnd = Math.max(previousEnd, syllablePayload.end);
    }

    const assignedNotes = new Set<number>();
    for (const assigned of assignmentByPosition.values()) {
      for (const noteIndex of assigned) assignedNotes.add(noteIndex);
    }
    for (const noteIndex of assignedNotes) claimed.add(noteIndex);
    if (assignedNotes.size > 0) {
      lastAssignedIndex = Math.max(lastAssignedIndex, ...assignedNotes);
    }

    alignmentLines.push({
      lyricIndex: lineIndex,
      text: lineText,
      start: roundedStart,
      end: roundedEnd,
      syllables: lineSyllables,
    });
  }

  return {
    version: 1,
    engine: options.engine,
    backend: options.backend,
    fallback: options.fallback,
    ...(options.fallbackReason ? { fallbackReason: options.fallbackReason.slice(0, 500) } : {}),
    lines: alignmentLines,
  };
}
