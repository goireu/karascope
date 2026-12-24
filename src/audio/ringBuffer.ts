/**
 * Tampon circulaire de nombres flottants.
 * Utilisé par le pipeline audio pour conserver les échantillons récents sans
 * réallocation pendant le traitement temps réel.
 */
export class RingBuffer {
  readonly capacity: number;
  private readonly storage: Float32Array;
  private writeIndex = 0;
  private readIndex = 0;
  private count = 0;
  private dropped = 0;

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError(
        'La capacité du tampon circulaire doit être un entier strictement positif.',
      );
    }
    this.capacity = capacity;
    this.storage = new Float32Array(capacity);
  }

  get size(): number {
    return this.count;
  }

  get isEmpty(): boolean {
    return this.count === 0;
  }

  /** Nombre d'échantillons écrasés faute de place depuis la dernière remise à zéro. */
  get droppedSamples(): number {
    return this.dropped;
  }

  /** Ajoute des échantillons ; en cas de saturation, les plus anciens sont écrasés. */
  push(samples: ArrayLike<number>): void {
    for (let index = 0; index < samples.length; index += 1) {
      const value = samples[index];
      const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
      if (this.count === this.capacity) {
        this.readIndex = (this.readIndex + 1) % this.capacity;
        this.count -= 1;
        this.dropped += 1;
      }
      this.storage[this.writeIndex] = safe;
      this.writeIndex = (this.writeIndex + 1) % this.capacity;
      this.count += 1;
    }
  }

  /** Lit et retire les `length` échantillons les plus anciens, ou `null` s'ils manquent. */
  drain(length: number): Float32Array | null {
    if (!Number.isInteger(length) || length < 0) {
      throw new RangeError('La longueur à lire doit être un entier positif ou nul.');
    }
    if (length > this.count) return null;
    const output = new Float32Array(length);
    for (let index = 0; index < length; index += 1) {
      output[index] = this.storage[this.readIndex] ?? 0;
      this.readIndex = (this.readIndex + 1) % this.capacity;
      this.count -= 1;
    }
    return output;
  }

  /** Retourne une copie des `length` derniers échantillons sans les retirer. */
  snapshotLast(length: number): Float32Array | null {
    if (!Number.isInteger(length) || length < 0) {
      throw new RangeError('La longueur à lire doit être un entier positif ou nul.');
    }
    if (length > this.count) return null;
    const output = new Float32Array(length);
    const start = (this.writeIndex - length + this.capacity * 2) % this.capacity;
    for (let index = 0; index < length; index += 1) {
      output[index] = this.storage[(start + index) % this.capacity] ?? 0;
    }
    return output;
  }

  /** Copie l'intégralité du contenu dans l'ordre chronologique. */
  toArray(): Float32Array {
    return this.snapshotLast(this.count) ?? new Float32Array(0);
  }

  /** Vide le tampon et remet les compteurs à zéro. */
  clear(): void {
    this.storage.fill(0);
    this.writeIndex = 0;
    this.readIndex = 0;
    this.count = 0;
    this.dropped = 0;
  }
}
