import { describe, expect, it } from 'vitest';
import { RingBuffer } from './ringBuffer';
import { PitchWorkletCore } from './pitchWorkletCore';

describe('RingBuffer', () => {
  it('restitue exactement les échantillons continus sans perte ni duplication', () => {
    const ring = new RingBuffer(16);
    const input = Array.from({ length: 100 }, (_, index) => index);
    const output: number[] = [];
    for (let offset = 0; offset < input.length; offset += 7) {
      ring.push(input.slice(offset, offset + 7));
      while (ring.size >= 5) {
        const chunk = ring.drain(5);
        expect(chunk).not.toBeNull();
        output.push(...Array.from(chunk ?? []));
      }
    }
    expect(ring.drain(ring.size)).not.toBeNull();
    expect(output).toEqual(input.slice(0, output.length));
    expect(ring.droppedSamples).toBe(0);
    expect(ring.isEmpty).toBe(true);
  });

  it('écrase les plus anciens en cas de saturation et garde les derniers', () => {
    const ring = new RingBuffer(4);
    ring.push([1, 2, 3, 4, 5, 6]);
    expect(ring.size).toBe(4);
    expect(ring.droppedSamples).toBe(2);
    expect(Array.from(ring.toArray())).toEqual([3, 4, 5, 6]);
    expect(Array.from(ring.snapshotLast(2) ?? [])).toEqual([5, 6]);
    expect(Array.from(ring.drain(2) ?? [])).toEqual([3, 4]);
    expect(ring.drain(10)).toBeNull();
    ring.clear();
    expect(ring.size).toBe(0);
    expect(ring.droppedSamples).toBe(0);
  });

  it('sanitise les valeurs non finies et valide les arguments', () => {
    expect(() => new RingBuffer(0)).toThrow(RangeError);
    expect(() => new RingBuffer(2.5)).toThrow(RangeError);
    const ring = new RingBuffer(3);
    ring.push([Number.NaN, Number.POSITIVE_INFINITY, 2]);
    expect(Array.from(ring.toArray())).toEqual([0, 0, 2]);
    expect(() => ring.drain(-1)).toThrow(RangeError);
    expect(() => ring.snapshotLast(1.5)).toThrow(RangeError);
  });
});

describe('PitchWorkletCore — protocole de trames', () => {
  it('découpe des trames de 1024 échantillons à 48 kHz avec un horodatage monotone', () => {
    const core = new PitchWorkletCore({ sampleRate: 48000, hopSize: 1024, windowSize: 2048 });
    const total = 1024 * 10;
    const input = new Float32Array(total);
    for (let index = 0; index < total; index += 1) input[index] = Math.sin(index / 10);
    const frames = core.push(input);

    expect(frames).toHaveLength(10);
    const reconstructed = new Float32Array(total);
    frames.forEach((frame, index) => {
      expect(frame.type).toBe('frame');
      expect(frame.sequence).toBe(index + 1);
      expect(frame.sampleRate).toBe(48000);
      expect(frame.samples).toHaveLength(1024);
      expect(frame.timestamp).toBeCloseTo(((index + 1) * 1024) / 48000, 6);
      expect(frame.pitch.timestamp).toBe(frame.timestamp);
      if (index > 0) {
        expect(frame.timestamp).toBeGreaterThan(frames[index - 1]?.timestamp ?? 0);
      }
      reconstructed.set(frame.samples, index * 1024);
    });
    expect(Array.from(reconstructed)).toEqual(Array.from(input));
    expect(frames[0]?.pitch.hz).toBe(0);
    expect(frames[1]?.pitch.hz).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(frame.pitch.clarte).toBeGreaterThanOrEqual(0);
      expect(frame.pitch.rms).toBeGreaterThanOrEqual(0);
    }
  });

  it('ne perd ni ne duplique aucun échantillon avec des blocs irréguliers', () => {
    const core = new PitchWorkletCore({ sampleRate: 48000, hopSize: 1024, windowSize: 2048 });
    const total = 1024 * 7 + 333;
    const input = Array.from({ length: total }, (_, index) => index % 251);
    const chunks = [17, 1000, 1, 1024, 2048, 515, 900];
    const emitted: number[] = [];
    const timestamps: number[] = [];
    let offset = 0;
    let chunkIndex = 0;
    while (offset < total) {
      const length = Math.min(chunks[chunkIndex % chunks.length] ?? 1, total - offset);
      const frames = core.push(input.slice(offset, offset + length));
      for (const frame of frames) {
        emitted.push(...Array.from(frame.samples));
        timestamps.push(frame.timestamp);
      }
      offset += length;
      chunkIndex += 1;
    }
    const expectedFrames = Math.floor(total / 1024);
    expect(timestamps).toHaveLength(expectedFrames);
    expect(emitted.length).toBe(expectedFrames * 1024);
    expect(emitted).toEqual(input.slice(0, expectedFrames * 1024));
    expect(core.pendingSamples).toBe(total - expectedFrames * 1024);
    for (let index = 1; index < timestamps.length; index += 1) {
      expect(timestamps[index]).toBeGreaterThan(timestamps[index - 1] ?? 0);
    }
  });

  it('reset vide les tampons, la séquence et l’horodatage', () => {
    const core = new PitchWorkletCore({ sampleRate: 48000, hopSize: 1024, windowSize: 2048 });
    core.push(new Float32Array(2500));
    expect(core.frameCount).toBe(2);
    expect(core.pendingSamples).toBe(452);
    core.reset();
    expect(core.frameCount).toBe(0);
    expect(core.pendingSamples).toBe(0);
    const frames = core.push(new Float32Array(1024));
    expect(frames).toHaveLength(1);
    expect(frames[0]?.sequence).toBe(1);
    expect(frames[0]?.timestamp).toBeCloseTo(1024 / 48000, 6);
    expect(frames[0]?.pitch.hz).toBe(0);
  });
});
