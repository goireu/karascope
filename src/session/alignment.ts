import type { Alignment, AlignmentLine, AlignmentSyllable } from '../song/types';

export interface AlignmentSummary {
  lineCount: number;
  syllableCount: number;
  melismaCount: number;
  alignedSyllableCount: number;
  emptySyllableCount: number;
  meanConfidence: number;
}

/** Retourne la ligne alignée correspondant à une ligne de paroles, si elle existe. */
export function getAlignmentLine(
  alignment: Alignment | undefined,
  lyricIndex: number,
): AlignmentLine | undefined {
  if (!alignment) return undefined;
  return alignment.lines.find((line) => line.lyricIndex === lyricIndex);
}

/** Retourne les syllabes alignées d’une ligne de paroles. */
export function getAlignedSyllables(
  alignment: Alignment | undefined,
  lyricIndex: number,
): AlignmentSyllable[] {
  return getAlignmentLine(alignment, lyricIndex)?.syllables ?? [];
}

/** Résumé déterministe d’un alignement pour l’import, la session et les rapports. */
export function summarizeAlignment(alignment: Alignment | undefined): AlignmentSummary {
  if (!alignment) {
    return {
      lineCount: 0,
      syllableCount: 0,
      melismaCount: 0,
      alignedSyllableCount: 0,
      emptySyllableCount: 0,
      meanConfidence: 0,
    };
  }
  let syllableCount = 0;
  let melismaCount = 0;
  let alignedSyllableCount = 0;
  let emptySyllableCount = 0;
  let confidenceSum = 0;
  for (const line of alignment.lines) {
    for (const syllable of line.syllables) {
      syllableCount += 1;
      if (syllable.melisma) melismaCount += 1;
      if (syllable.noteIndices.length > 0) alignedSyllableCount += 1;
      else emptySyllableCount += 1;
      confidenceSum += Number.isFinite(syllable.confidence) ? syllable.confidence : 0;
    }
  }
  const meanConfidence =
    syllableCount > 0 ? Math.round((confidenceSum / syllableCount) * 10000) / 10000 : 0;
  return {
    lineCount: alignment.lines.length,
    syllableCount,
    melismaCount,
    alignedSyllableCount,
    emptySyllableCount,
    meanConfidence,
  };
}

/** Texte français lisible résumant un alignement pour l’interface. */
export function formatAlignmentSummary(alignment: Alignment | undefined): string {
  const summary = summarizeAlignment(alignment);
  if (summary.lineCount === 0) return 'Aucun alignement syllabique';
  return `${summary.lineCount} ligne(s), ${summary.syllableCount} syllabe(s), ${summary.melismaCount} mélisme(s)`;
}
