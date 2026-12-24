import { describe, expect, it } from 'vitest';
import { VoiceTraceBuffer } from './voiceTrace';

describe('trace de voix — tampon et segments', () => {
  it('ne relie pas deux segments séparés par un silence ou une clarté faible', () => {
    const buffer = new VoiceTraceBuffer({ trailSeconds: 3, maxGapSeconds: 0.12 });
    buffer.push({ timeSeconds: 1, midi: 60, clarity: 0.9 });
    buffer.push({ timeSeconds: 1.02, midi: 62, clarity: 0.9 });
    buffer.push({ timeSeconds: 1.04, midi: 64, clarity: 0.3, voice: true });
    buffer.push({ timeSeconds: 1.06, midi: 65, clarity: 0.9 });
    buffer.pushSilence(1.08);
    buffer.push({ timeSeconds: 1.1, midi: 67, clarity: 0.8 });
    const segments = buffer.getSegments(1.12);
    expect(segments).toHaveLength(3);
    expect(segments[0]?.map((point) => point.midi)).toEqual([60, 62]);
    expect(segments[1]?.map((point) => point.midi)).toEqual([65]);
    expect(segments[2]?.map((point) => point.midi)).toEqual([67]);
    expect(segments.flat().every((point) => Number.isFinite(point.midi))).toBe(true);
  });

  it('coupe aussi sur un trou supérieur à maxGapSeconds', () => {
    const buffer = new VoiceTraceBuffer({ trailSeconds: 3, maxGapSeconds: 0.1 });
    buffer.push({ timeSeconds: 1, midi: 60, clarity: 0.9 });
    buffer.push({ timeSeconds: 1.11, midi: 62, clarity: 0.9 });
    expect(buffer.getSegments(1.15)).toHaveLength(2);
  });

  it('estompe puis fait disparaître les points après la durée de traînée', () => {
    const buffer = new VoiceTraceBuffer({ trailSeconds: 2 });
    buffer.push({ timeSeconds: 1, midi: 60, clarity: 1 });
    buffer.push({ timeSeconds: 2, midi: 62, clarity: 1 });
    const at2 = buffer.getSegments(2).flat();
    expect(at2).toHaveLength(2);
    expect(at2[0]?.opacity).toBeCloseTo(0.5, 6);
    expect(at2[1]?.opacity).toBeCloseTo(1, 6);
    const at3 = buffer.getSegments(3).flat();
    expect(at3).toHaveLength(1);
    expect(at3[0]?.midi).toBe(62);
    expect(at3[0]?.opacity).toBeCloseTo(0.5, 6);
    const at4 = buffer.getSegments(4);
    expect(at4).toEqual([]);
    expect(buffer.size).toBe(0);
  });

  it('interpole linéairement à 60 fps sans inventer de point pendant un silence', () => {
    const buffer = new VoiceTraceBuffer({ trailSeconds: 3 });
    buffer.push({ timeSeconds: 1, midi: 60, clarity: 1 });
    buffer.push({ timeSeconds: 1.02, midi: 62, clarity: 1 });
    const sample = buffer.sampleAt(1.01);
    expect(sample?.midi).toBeCloseTo(61, 6);
    expect(sample?.timeSeconds).toBeCloseTo(1.01, 6);
    expect(sample?.opacity).toBeGreaterThan(0);
    // Juste après le dernier point, on tient brièvement la valeur…
    expect(buffer.sampleAt(1.04)?.midi).toBeCloseTo(62, 6);
    // …mais pas après un délai assimilable à un silence.
    expect(buffer.sampleAt(1.2)).toBeNull();
    buffer.pushSilence(1.06);
    expect(buffer.sampleAt(1.05)).not.toBeNull();
    expect(buffer.sampleAt(1.08)).toBeNull();
    const segments = buffer.getSegments(1.08);
    expect(segments.every((segment) => segment.every((point) => point.timeSeconds <= 1.04))).toBe(
      true,
    );
  });

  it('gère le tampon circulaire, les valeurs invalides et les horodatages décroissants', () => {
    const buffer = new VoiceTraceBuffer({ capacity: 8, trailSeconds: 10 });
    for (let index = 0; index < 20; index += 1) {
      buffer.push({ timeSeconds: index * 0.02, midi: 60 + (index % 5), clarity: 0.9 });
    }
    expect(buffer.size).toBe(8);
    expect(buffer.oldestTime).toBeCloseTo(12 * 0.02, 6);
    expect(buffer.latestTime).toBeCloseTo(19 * 0.02, 6);
    expect(buffer.getSegments(0.4).flat()).toHaveLength(8);

    expect(buffer.push({ timeSeconds: 0.1, midi: 60, clarity: 1 })).toBe(false);
    expect(buffer.push({ timeSeconds: Number.NaN, midi: 60, clarity: 1 })).toBe(false);
    expect(buffer.push({ timeSeconds: 0.5, midi: Number.NaN, clarity: 1 })).toBe(false);
    expect(buffer.push({ timeSeconds: 0.52, midi: 60, clarity: Number.NaN })).toBe(false);
    buffer.push({ timeSeconds: 0.54, midi: 61, clarity: 0.9 });
    expect(buffer.latestTime).toBeCloseTo(0.54, 6);
    buffer.clear();
    expect(buffer.size).toBe(0);
    expect(buffer.getSegments(1)).toEqual([]);
    expect(buffer.sampleAt(1)).toBeNull();
  });
});
