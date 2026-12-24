/**
 * Tampon circulaire typé de la trace de voix.
 * Les tableaux sont préalloués : aucune allocation par trame pendant la session.
 */

export interface VoiceTraceInput {
  /** Instant de lecture aligné (secondes). */
  timeSeconds: number;
  /** Hauteur MIDI de la voix (déjà décalée de l’octave choisie), ou null. */
  midi: number | null;
  /** Clarté dans [0, 1]. */
  clarity?: number;
  /** Vrai si la trame est une voix fiable (état `voice`). */
  voice?: boolean;
}

export interface VoiceTracePoint {
  timeSeconds: number;
  midi: number;
  clarity: number;
  /** Opacité d’affichage dans [0, 1] (clarté × fondu de traînée). */
  opacity: number;
}

export interface VoiceTraceOptions {
  /** Nombre maximal de points conservés (défaut 600). */
  capacity?: number;
  /** Durée de la traînée visible, en secondes (défaut 2,5 s). */
  trailSeconds?: number;
  /** Clarté minimale pour qu’une trame soit valide (défaut 0,55). */
  minClarity?: number;
  /** Écart maximal entre deux points d’un même segment (défaut 0,12 s). */
  maxGapSeconds?: number;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class VoiceTraceBuffer {
  readonly capacity: number;
  readonly trailSeconds: number;
  readonly minClarity: number;
  readonly maxGapSeconds: number;

  private readonly times: Float64Array;
  private readonly midis: Float32Array;
  private readonly clarities: Float32Array;
  private readonly flags: Uint8Array;
  private writeIndex = 0;
  private count = 0;

  constructor(options: VoiceTraceOptions = {}) {
    const capacity =
      finite(options.capacity) && options.capacity >= 8 ? Math.floor(options.capacity) : 600;
    const trailSeconds =
      finite(options.trailSeconds) && options.trailSeconds > 0 ? options.trailSeconds : 2.5;
    const minClarity =
      finite(options.minClarity) && options.minClarity >= 0 && options.minClarity <= 1
        ? options.minClarity
        : 0.55;
    const maxGapSeconds =
      finite(options.maxGapSeconds) && options.maxGapSeconds > 0 ? options.maxGapSeconds : 0.12;
    this.capacity = capacity;
    this.trailSeconds = trailSeconds;
    this.minClarity = minClarity;
    this.maxGapSeconds = maxGapSeconds;
    this.times = new Float64Array(capacity);
    this.midis = new Float32Array(capacity);
    this.clarities = new Float32Array(capacity);
    this.flags = new Uint8Array(capacity);
  }

  get size(): number {
    return this.count;
  }

  get validCount(): number {
    let total = 0;
    for (let index = 0; index < this.count; index += 1) {
      if (this.flags[this.chronoIndex(index)] === 1) total += 1;
    }
    return total;
  }

  get latestTime(): number | null {
    if (this.count === 0) return null;
    return this.times[this.chronoIndex(this.count - 1)] ?? null;
  }

  get oldestTime(): number | null {
    if (this.count === 0) return null;
    return this.times[this.chronoIndex(0)] ?? null;
  }

  private chronoIndex(index: number): number {
    return (this.writeIndex - this.count + index + this.capacity) % this.capacity;
  }

  /**
   * Ajoute une trame. Une trame invalide (silence, clarté trop basse, `voice: false`,
   * MIDI non fini) est stockée comme coupure explicite : elle ne sera jamais dessinée
   * et coupera le segment courant.
   */
  push(input: VoiceTraceInput): boolean {
    if (!input || !finite(input.timeSeconds) || input.timeSeconds < 0) return false;
    const latest = this.latestTime;
    if (latest !== null && input.timeSeconds < latest) return false;

    const clarity = finite(input.clarity) ? clamp(input.clarity, 0, 1) : 0;
    const midi = finite(input.midi) ? input.midi : Number.NaN;
    const isValid = input.voice !== false && Number.isFinite(midi) && clarity >= this.minClarity;

    this.times[this.writeIndex] = input.timeSeconds;
    this.midis[this.writeIndex] = isValid ? midi : 0;
    this.clarities[this.writeIndex] = clarity;
    this.flags[this.writeIndex] = isValid ? 1 : 0;
    this.writeIndex = (this.writeIndex + 1) % this.capacity;
    this.count = Math.min(this.capacity, this.count + 1);
    this.prune(input.timeSeconds);
    return isValid;
  }

  /** Ajoute une coupure (silence) à un instant donné. */
  pushSilence(timeSeconds: number): boolean {
    return this.push({ timeSeconds, midi: null, clarity: 0, voice: false });
  }

  /** Retire les entrées plus anciennes que la traînée relativement à `nowSeconds`. */
  prune(nowSeconds: number): void {
    if (!finite(nowSeconds) || this.count === 0) return;
    const cutoff = nowSeconds - this.trailSeconds;
    while (this.count > 0) {
      const oldest = this.chronoIndex(0);
      if ((this.times[oldest] ?? 0) > cutoff) break;
      this.count -= 1;
    }
  }

  clear(): void {
    this.writeIndex = 0;
    this.count = 0;
  }

  private opacityFor(timeSeconds: number, clarity: number, nowSeconds: number): number {
    const age = Math.max(0, nowSeconds - timeSeconds);
    if (age >= this.trailSeconds) return 0;
    return clamp(clarity, 0, 1) * (1 - age / this.trailSeconds);
  }

  /**
   * Retourne les segments visibles à `nowSeconds`, sans relier deux points séparés
   * par une coupure, un silence ou un trou supérieur à `maxGapSeconds`.
   * Les points hors traînée ou d’opacité nulle sont exclus.
   */
  getSegments(nowSeconds: number): VoiceTracePoint[][] {
    if (!finite(nowSeconds) || this.count === 0) return [];
    this.prune(nowSeconds);
    if (this.count === 0) return [];
    const cutoff = nowSeconds - this.trailSeconds;
    const segments: VoiceTracePoint[][] = [];
    let current: VoiceTracePoint[] = [];
    let previousTime: number | null = null;

    const flush = () => {
      if (current.length > 0) segments.push(current);
      current = [];
    };

    for (let index = 0; index < this.count; index += 1) {
      const slot = this.chronoIndex(index);
      const time = this.times[slot];
      const valid = this.flags[slot] === 1;
      if (!finite(time) || time < cutoff) continue;
      if (!valid) {
        flush();
        previousTime = null;
        continue;
      }
      const clarity = clamp(this.clarities[slot] ?? 0, 0, 1);
      const midi = this.midis[slot] ?? 0;
      if (!Number.isFinite(midi) || !Number.isFinite(clarity)) {
        flush();
        previousTime = null;
        continue;
      }
      if (previousTime !== null && time - previousTime > this.maxGapSeconds) {
        flush();
      }
      const opacity = this.opacityFor(time, clarity, nowSeconds);
      if (opacity <= 0.001) {
        flush();
        previousTime = null;
        continue;
      }
      current.push({ timeSeconds: time, midi, clarity, opacity });
      previousTime = time;
    }
    flush();
    return segments;
  }

  /**
   * Échantillonne la trace à `nowSeconds` par interpolation linéaire entre deux points
   * consécutifs d’un même segment. Ne prolonge jamais un segment au-delà de son dernier
   * point de plus de `maxHoldSeconds` (pas d’invention de points après un silence).
   */
  sampleAt(nowSeconds: number, maxHoldSeconds = 0.06): VoiceTracePoint | null {
    if (!finite(nowSeconds)) return null;
    const segments = this.getSegments(nowSeconds);
    const segment = segments[segments.length - 1];
    if (!segment || segment.length === 0) return null;
    const first = segment[0]!;
    if (nowSeconds < first.timeSeconds) return null;
    for (let index = 0; index < segment.length - 1; index += 1) {
      const left = segment[index]!;
      const right = segment[index + 1]!;
      if (nowSeconds >= left.timeSeconds && nowSeconds <= right.timeSeconds) {
        const span = right.timeSeconds - left.timeSeconds;
        const ratio = span > 0 ? (nowSeconds - left.timeSeconds) / span : 0;
        if (!Number.isFinite(ratio)) return null;
        return {
          timeSeconds: nowSeconds,
          midi: left.midi + (right.midi - left.midi) * ratio,
          clarity: left.clarity + (right.clarity - left.clarity) * ratio,
          opacity: left.opacity + (right.opacity - left.opacity) * ratio,
        };
      }
    }
    const last = segment[segment.length - 1]!;
    if (nowSeconds - last.timeSeconds <= maxHoldSeconds) {
      return {
        timeSeconds: nowSeconds,
        midi: last.midi,
        clarity: last.clarity,
        opacity: this.opacityFor(last.timeSeconds, last.clarity, nowSeconds),
      };
    }
    return null;
  }
}
