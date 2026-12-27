/**
 * FFT/IFFT radix-2 déterministe en TypeScript pur (aucune dépendance).
 * Port local de `tools/chart/karascope_chart/fft.py` pour l'extraction F0
 * dans le navigateur.
 */

interface TwiddleStage {
  readonly cos: Float64Array;
  readonly sin: Float64Array;
}

const bitReverseCache = new Map<number, Uint32Array>();
const twiddleCache = new Map<number, TwiddleStage[]>();

function getBitReversal(n: number): Uint32Array {
  const cached = bitReverseCache.get(n);
  if (cached) return cached;
  const bits = Math.round(Math.log2(n));
  const order = new Uint32Array(n);
  for (let i = 1; i < n; i += 1) {
    order[i] = ((order[i >> 1] ?? 0) >> 1) | ((i & 1) << (bits - 1));
  }
  bitReverseCache.set(n, order);
  return order;
}

function getTwiddles(n: number): TwiddleStage[] {
  const cached = twiddleCache.get(n);
  if (cached) return cached;
  const stages: TwiddleStage[] = [];
  for (let length = 2; length <= n; length *= 2) {
    const half = length / 2;
    const cos = new Float64Array(half);
    const sin = new Float64Array(half);
    for (let k = 0; k < half; k += 1) {
      const angle = (-2 * Math.PI * k) / length;
      cos[k] = Math.cos(angle);
      sin[k] = Math.sin(angle);
    }
    stages.push({ cos, sin });
  }
  twiddleCache.set(n, stages);
  return stages;
}

/** Transformée de Fourier en place. `inverse` applique la normalisation 1/N. */
export function fftRadix2(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n < 1 || (n & (n - 1)) !== 0) {
    throw new Error('La taille FFT doit être une puissance de 2 non nulle.');
  }
  if (im.length !== n) {
    throw new Error('Les tableaux réels et imaginaires doivent avoir la même taille.');
  }
  const order = getBitReversal(n);
  for (let i = 0; i < n; i += 1) {
    const j = order[i] ?? 0;
    if (i < j) {
      const real = re[i] ?? 0;
      re[i] = re[j] ?? 0;
      re[j] = real;
      const imaginary = im[i] ?? 0;
      im[i] = im[j] ?? 0;
      im[j] = imaginary;
    }
  }
  const stages = getTwiddles(n);
  let length = 2;
  for (let stageIndex = 0; stageIndex < stages.length; stageIndex += 1) {
    const stage = stages[stageIndex];
    if (!stage) break;
    const half = length / 2;
    for (let start = 0; start < n; start += length) {
      for (let k = 0; k < half; k += 1) {
        const firstIndex = start + k;
        const secondIndex = firstIndex + half;
        const cos = stage.cos[k] ?? 1;
        const sinValue = stage.sin[k] ?? 0;
        const sin = inverse ? -sinValue : sinValue;
        const aReal = re[firstIndex] ?? 0;
        const aImag = im[firstIndex] ?? 0;
        const bReal = re[secondIndex] ?? 0;
        const bImag = im[secondIndex] ?? 0;
        const productReal = bReal * cos - bImag * sin;
        const productImag = bReal * sin + bImag * cos;
        re[firstIndex] = aReal + productReal;
        im[firstIndex] = aImag + productImag;
        re[secondIndex] = aReal - productReal;
        im[secondIndex] = aImag - productImag;
      }
    }
    length *= 2;
  }
  if (inverse) {
    const scale = 1 / n;
    for (let i = 0; i < n; i += 1) {
      re[i] = (re[i] ?? 0) * scale;
      im[i] = (im[i] ?? 0) * scale;
    }
  }
}
