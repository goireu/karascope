import { describe, expect, it } from 'vitest';
import type { LyricsLine } from '../song/types';
import { validateChart } from '../song/validation';
import {
  AutoChartError,
  generateChartFromAudio,
  isAutoChartAbortError,
  resampleMono,
  type AutoChartProgress,
  type GenerateChartInput,
} from './autoChart';

const SAMPLE_RATE = 16000;

function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function sineSegment(
  frequency: number,
  durationSeconds: number,
  sampleRate = SAMPLE_RATE,
): Float32Array {
  const frames = Math.round(sampleRate * durationSeconds);
  const samples = new Float32Array(frames);
  const fadeFrames = Math.min(Math.round(sampleRate * 0.01), Math.floor(frames / 4));
  for (let index = 0; index < frames; index += 1) {
    let gain = 0.5;
    if (fadeFrames > 0) {
      if (index < fadeFrames) gain *= index / fadeFrames;
      if (index >= frames - fadeFrames) gain *= (frames - 1 - index) / fadeFrames;
    }
    samples[index] = gain * Math.sin((2 * Math.PI * frequency * index) / sampleRate);
  }
  return samples;
}

function concatSegments(segments: readonly Float32Array[]): Float32Array {
  const total = segments.reduce((sum, segment) => sum + segment.length, 0);
  const output = new Float32Array(total);
  let offset = 0;
  for (const segment of segments) {
    output.set(segment, offset);
    offset += segment.length;
  }
  return output;
}

function makeInput(
  samples: Float32Array,
  lyrics: readonly LyricsLine[],
  overrides: Partial<GenerateChartInput> = {},
): GenerateChartInput {
  const sampleRate = overrides.audio?.sampleRate ?? SAMPLE_RATE;
  return {
    title: 'Essai synthétique',
    audio: {
      samples,
      sampleRate,
      duration: samples.length / sampleRate,
    },
    lyrics,
    ...overrides,
  };
}

describe('génération automatique de partition dans le navigateur (#79)', () => {
  it('extrait une note tenue, aligne les paroles et produit un chart valide', async () => {
    const samples = sineSegment(midiToHz(69), 1.2);
    const lyrics: LyricsLine[] = [{ start: 0.1, text: 'La' }];
    const chart = await generateChartFromAudio(makeInput(samples, lyrics));

    expect(chart.schemaVersion).toBe(1);
    expect(chart.title).toBe('Essai synthétique');
    expect(chart.duration).toBe(1.2);
    expect(chart.notes.length).toBeGreaterThanOrEqual(1);
    expect(chart.notes.map((note) => note.midi)).toContain(69);
    for (const note of chart.notes) {
      expect(note.start).toBeGreaterThanOrEqual(0);
      expect(note.end).toBeLessThanOrEqual(chart.duration);
      expect(note.end).toBeGreaterThan(note.start);
    }
    expect(chart.lyrics).toEqual([{ start: 0.1, text: 'La' }]);
    expect(chart.alignment?.version).toBe(1);
    expect(chart.alignment?.engine).toBe('deterministic-dp-v1');
    expect(chart.alignment?.backend).toBe('deterministic');
    expect(chart.alignment?.fallback).toBe(false);
    expect(chart.alignment?.lines).toHaveLength(1);
    expect(chart.alignment?.lines[0]?.syllables.map((syllable) => syllable.text)).toEqual(['La']);
    expect(chart.alignment?.lines[0]?.syllables[0]?.noteIndices.length).toBeGreaterThan(0);
    expect(validateChart(chart)).toMatchObject({ ok: true });
  });

  it('segmente plusieurs notes successives et conserve un alignement cohérent', async () => {
    const silence = new Float32Array(Math.round(SAMPLE_RATE * 0.15));
    const samples = concatSegments([
      sineSegment(midiToHz(57), 0.6),
      silence,
      sineSegment(midiToHz(60), 0.6),
      silence,
      sineSegment(midiToHz(64), 0.6),
    ]);
    const lyrics: LyricsLine[] = [{ start: 0, text: 'Oh là' }];
    const chart = await generateChartFromAudio(makeInput(samples, lyrics));

    expect(chart.duration).toBeCloseTo(2.1, 3);
    expect(chart.notes.map((note) => note.midi)).toEqual(expect.arrayContaining([57, 60, 64]));
    const orderedMidis = chart.notes.map((note) => note.midi);
    expect(orderedMidis.indexOf(57)).toBeLessThan(orderedMidis.indexOf(60));
    expect(orderedMidis.indexOf(60)).toBeLessThan(orderedMidis.indexOf(64));
    expect(chart.notes.length).toBeGreaterThanOrEqual(3);
    expect(chart.notes.length).toBeLessThanOrEqual(5);

    const line = chart.alignment?.lines[0];
    expect(line?.text).toBe('Oh là');
    expect(line?.syllables.map((syllable) => syllable.text)).toEqual(['Oh', 'là']);
    expect(line?.syllables.some((syllable) => syllable.melisma)).toBe(true);
    expect(validateChart(chart)).toMatchObject({ ok: true });
    for (const syllable of line?.syllables ?? []) {
      for (const noteIndex of syllable.noteIndices) {
        expect(chart.notes[noteIndex]).toBeDefined();
      }
    }
  });

  it('rééchantillonne un audio 48 kHz et reste déterministe', async () => {
    const samples48k = sineSegment(midiToHz(69), 1.0, 48000);
    expect(resampleMono(samples48k, 48000, 16000).length).toBe(16000);
    const input = makeInput(samples48k, [{ start: 0, text: 'La' }], {
      audio: { samples: samples48k, sampleRate: 48000, duration: 1.0 },
    });
    const first = await generateChartFromAudio(input);
    const second = await generateChartFromAudio(input);
    expect(first.notes.map((note) => note.midi)).toContain(69);
    expect(first.duration).toBe(1);
    expect(validateChart(first)).toMatchObject({ ok: true });
    expect(second).toEqual(first);
  });

  it('signale un audio silencieux, trop court, sans voix ou inexploitable', async () => {
    await expect(
      generateChartFromAudio(makeInput(new Float32Array(SAMPLE_RATE), [{ start: 0, text: 'La' }])),
    ).rejects.toMatchObject({ name: 'AutoChartError', code: 'SILENT_AUDIO' });

    await expect(
      generateChartFromAudio(makeInput(sineSegment(440, 0.2), [{ start: 0, text: 'La' }])),
    ).rejects.toMatchObject({ name: 'AutoChartError', code: 'TOO_SHORT' });

    let state = 0x12345678;
    const noise = new Float32Array(SAMPLE_RATE);
    for (let index = 0; index < noise.length; index += 1) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      noise[index] = ((state / 0xffffffff) * 2 - 1) * 0.5;
    }
    await expect(
      generateChartFromAudio(makeInput(noise, [{ start: 0, text: 'La' }])),
    ).rejects.toMatchObject({ name: 'AutoChartError', code: 'NO_VOICE' });

    await expect(
      generateChartFromAudio({
        title: 'Vide',
        audio: { samples: new Float32Array(0), sampleRate: SAMPLE_RATE, duration: 1 },
        lyrics: [{ start: 0, text: 'La' }],
      }),
    ).rejects.toMatchObject({ code: 'AUDIO_UNUSABLE' });

    const invalidSamples = sineSegment(440, 1);
    invalidSamples[10] = Number.NaN;
    await expect(
      generateChartFromAudio(makeInput(invalidSamples, [{ start: 0, text: 'La' }])),
    ).rejects.toBeInstanceOf(AutoChartError);
  });

  it('signale des sous-titres vides ou hors durée', async () => {
    const samples = sineSegment(440, 1);
    await expect(generateChartFromAudio(makeInput(samples, []))).rejects.toMatchObject({
      code: 'NO_LYRICS',
    });
    await expect(
      generateChartFromAudio(makeInput(samples, [{ start: 2, text: 'Trop tard' }])),
    ).rejects.toMatchObject({ code: 'LYRICS_OUT_OF_RANGE' });
  });

  it('rapporte une progression croissante et s’annule proprement', async () => {
    const samples = sineSegment(midiToHz(62), 1.2);
    const progress: AutoChartProgress[] = [];
    const chart = await generateChartFromAudio(makeInput(samples, [{ start: 0, text: 'La' }]), {
      onProgress: (item) => progress.push(item),
      yieldEveryFrames: 4,
    });
    expect(validateChart(chart)).toMatchObject({ ok: true });
    expect(progress.length).toBeGreaterThan(2);
    expect(progress[0]?.ratio).toBeLessThan(progress[progress.length - 1]?.ratio ?? 0);
    expect(progress[progress.length - 1]?.ratio).toBe(1);
    for (let index = 1; index < progress.length; index += 1) {
      expect(progress[index]?.ratio ?? 0).toBeGreaterThanOrEqual(progress[index - 1]?.ratio ?? 0);
    }
    expect(progress.some((item) => item.phase === 'pitch')).toBe(true);
    expect(progress.some((item) => item.phase === 'alignment')).toBe(true);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      generateChartFromAudio(makeInput(samples, [{ start: 0, text: 'La' }]), {
        signal: preAborted.signal,
      }),
    ).rejects.toSatisfy(isAutoChartAbortError);

    const controller = new AbortController();
    await expect(
      generateChartFromAudio(makeInput(samples, [{ start: 0, text: 'La' }]), {
        signal: controller.signal,
        yieldEveryFrames: 2,
        onProgress: (item) => {
          if (item.phase === 'pitch') controller.abort();
        },
      }),
    ).rejects.toSatisfy(isAutoChartAbortError);
  });
});
