/**
 * Transposition audio hors ligne sans changement de tempo (#61).
 *
 * Algorithme maison, sans dépendance externe :
 * 1. étirement temporel WSOLA (Waveform Similarity Overlap-Add) du signal
 *    d'un facteur `r = 2^(demi-tons / 12)` : la durée est multipliée par `r`,
 *    la hauteur reste inchangée ;
 * 2. rééchantillonnage linéaire du signal étiré avec le pas `r` : la hauteur
 *    est multipliée par `r` et la durée revient exactement à la durée d'origine.
 *
 * Le traitement est déterministe et s'exécute entièrement en mémoire locale.
 */

export const MIN_TRANSPOSE_SEMITONES = -6;
export const MAX_TRANSPOSE_SEMITONES = 6;
export const TRANSPOSE_MAX_BUFFER_BYTES = 240 * 1024 * 1024;

export interface ShiftedChannels {
  channels: Float32Array[];
  length: number;
  sampleRate: number;
  durationSeconds: number;
  processingMs?: number;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Borne et arrondit une transposition en demi-tons entiers dans [−6, +6]. */
export function clampTransposeSemitones(value: unknown): number {
  if (!finite(value)) return 0;
  const rounded = Math.round(value);
  return Math.min(MAX_TRANSPOSE_SEMITONES, Math.max(MIN_TRANSPOSE_SEMITONES, rounded));
}

/** Facteur de fréquence (et de durée d'étirement) pour une transposition donnée. */
export function transposeRatio(semitones: number): number {
  return 2 ** (clampTransposeSemitones(semitones) / 12);
}

/** Décale une hauteur MIDI entière en la bornant à [0, 127]. */
export function transposeMidi(midi: number, semitones: number): number {
  if (!finite(midi)) return 0;
  return Math.min(127, Math.max(0, Math.round(midi) + clampTransposeSemitones(semitones)));
}

function hannWindow(size: number): Float32Array {
  const window = new Float32Array(size);
  for (let index = 0; index < size; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / size);
  }
  return window;
}

function chooseFrameSize(sampleRate: number): number {
  if (sampleRate >= 44100) return 2048;
  if (sampleRate >= 22050) return 1024;
  return 512;
}

/**
 * Étire un canal d'un facteur `factor` (durée × factor) sans changer sa hauteur.
 * Retourne un tableau de longueur `round(input.length * factor)`.
 */
export function timeStretchChannel(
  input: Float32Array,
  factor: number,
  sampleRate: number,
): Float32Array {
  const length = input.length;
  if (length === 0) return new Float32Array(0);
  if (!finite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-9) {
    return new Float32Array(input);
  }

  const targetLength = Math.max(1, Math.round(length * factor));
  const frameSize = chooseFrameSize(sampleRate);
  const effectiveFrame = Math.min(frameSize, Math.max(64, length));
  const hopOut = Math.max(1, Math.floor(effectiveFrame / 2));
  const hopIn = hopOut / factor;
  const searchRadius = Math.max(8, Math.floor(effectiveFrame / 8));
  const correlationLength = Math.max(16, Math.min(96, effectiveFrame - hopOut));
  const searchStep = searchRadius > 128 ? 4 : 2;
  const window = hannWindow(effectiveFrame);
  const paddedLength = targetLength + effectiveFrame;
  const output = new Float32Array(paddedLength);
  const weights = new Float32Array(paddedLength);

  let previousIn = 0;
  let frameIndex = 0;
  for (let outPos = 0; outPos < targetLength; outPos += hopOut, frameIndex += 1) {
    let inPos: number;
    if (frameIndex === 0) {
      inPos = 0;
    } else {
      const ideal = previousIn + hopIn;
      const targetStart = previousIn + hopOut;
      const canCorrelate = targetStart + correlationLength <= length;
      let bestIn = Math.round(ideal);
      let bestScore = -Infinity;
      if (canCorrelate) {
        const minCandidate = Math.max(0, Math.round(ideal - searchRadius));
        const maxCandidate = Math.min(Math.max(0, length - 1), Math.round(ideal + searchRadius));
        for (let candidate = minCandidate; candidate <= maxCandidate; candidate += searchStep) {
          if (candidate + correlationLength > length) break;
          let dot = 0;
          let energyCandidate = 0;
          let energyTarget = 0;
          for (let offset = 0; offset < correlationLength; offset += 2) {
            const target = input[targetStart + offset] ?? 0;
            const value = input[candidate + offset] ?? 0;
            dot += target * value;
            energyCandidate += value * value;
            energyTarget += target * target;
          }
          const denominator = Math.sqrt(energyCandidate * energyTarget);
          const score = denominator > 1e-9 ? dot / denominator : -Math.abs(candidate - ideal);
          if (score > bestScore) {
            bestScore = score;
            bestIn = candidate;
          }
        }
      }
      inPos = bestIn;
    }

    for (let offset = 0; offset < effectiveFrame; offset += 1) {
      const sourceIndex = inPos + offset;
      if (sourceIndex < 0 || sourceIndex >= length) continue;
      const targetIndex = outPos + offset;
      if (targetIndex >= paddedLength) break;
      const value = (input[sourceIndex] ?? 0) * (window[offset] ?? 0);
      output[targetIndex] = (output[targetIndex] ?? 0) + value;
      weights[targetIndex] = (weights[targetIndex] ?? 0) + (window[offset] ?? 0);
    }
    previousIn = inPos;
    if (inPos >= length - 1) break;
  }

  const result = new Float32Array(targetLength);
  for (let index = 0; index < targetLength; index += 1) {
    const weight = weights[index] ?? 0;
    const value = output[index] ?? 0;
    result[index] = weight > 1e-4 ? value / weight : 0;
  }
  return result;
}

/** Rééchantillonne un canal avec le pas `ratio` pour revenir à la longueur cible. */
export function resampleChannel(
  input: Float32Array,
  ratio: number,
  targetLength: number,
): Float32Array {
  const output = new Float32Array(Math.max(0, targetLength));
  if (input.length === 0 || output.length === 0) return output;
  for (let index = 0; index < output.length; index += 1) {
    const position = index * ratio;
    const leftIndex = Math.floor(position);
    const fraction = position - leftIndex;
    const left = input[leftIndex] ?? 0;
    const right = input[leftIndex + 1] ?? left;
    output[index] = left + (right - left) * fraction;
  }
  return output;
}

/**
 * Transpose tous les canaux d'un signal d'un nombre entier de demi-tons dans [−6, +6].
 * La durée et la fréquence d'échantillonnage restent identiques.
 */
export function pitchShiftChannels(
  channels: readonly Float32Array[],
  sampleRate: number,
  semitones: number,
): ShiftedChannels {
  const shift = clampTransposeSemitones(semitones);
  const safeRate = finite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const validChannels = channels.filter((channel) => channel instanceof Float32Array);
  if (validChannels.length === 0) {
    return { channels: [], length: 0, sampleRate: safeRate, durationSeconds: 0 };
  }
  const length = validChannels[0]?.length ?? 0;
  const ratio = transposeRatio(shift);
  const shifted = validChannels.map((channel) => {
    if (shift === 0) return new Float32Array(channel);
    const normalized = channel.length === length ? channel : channel.subarray(0, length);
    const stretched = timeStretchChannel(normalized, ratio, safeRate);
    return resampleChannel(stretched, ratio, length);
  });
  return {
    channels: shifted,
    length,
    sampleRate: safeRate,
    durationSeconds: length / safeRate,
  };
}

/** Estime si un tampon décodé expose les échantillons nécessaires à la transposition. */
export function isTransposableBuffer(buffer: unknown): boolean {
  if (!buffer || typeof buffer !== 'object') return false;
  const candidate = buffer as {
    sampleRate?: unknown;
    numberOfChannels?: unknown;
    length?: unknown;
    getChannelData?: unknown;
  };
  return (
    finite(candidate.sampleRate) &&
    candidate.sampleRate > 0 &&
    finite(candidate.numberOfChannels) &&
    candidate.numberOfChannels > 0 &&
    finite(candidate.length) &&
    candidate.length > 0 &&
    typeof candidate.getChannelData === 'function'
  );
}

/** Vérifie que le volume de travail reste raisonnable avant de lancer le calcul. */
export function estimateTransposeWorkBytes(length: number, channelCount: number): number {
  const safeLength = finite(length) && length > 0 ? length : 0;
  const safeChannels = finite(channelCount) && channelCount > 0 ? channelCount : 0;
  return safeLength * Math.max(1, safeChannels) * 4 * 4;
}
