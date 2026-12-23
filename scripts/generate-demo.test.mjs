// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLrc } from '../src/song/lrc';
import { validateChart } from '../src/song/validation';
import {
  buildDemoChart,
  DEMO_BPM,
  DEMO_CREDITS,
  DEMO_DURATION,
  DEMO_FILE_NAMES,
  DEMO_SAMPLE_RATE,
  DEMO_SONG_BARS,
  generateDemoAssets,
  writeDemoAssets,
} from './generate-demo.mjs';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function readPublicFile(name) {
  return readFileSync(new URL(`../public/demo/${name}`, import.meta.url));
}

function goertzelMagnitude(samples, sampleRate, frequency, startSample, length) {
  let real = 0;
  let imaginary = 0;
  const omega = (2 * Math.PI * frequency) / sampleRate;
  for (let i = 0; i < length; i += 1) {
    const sample = samples[startSample + i] ?? 0;
    real += sample * Math.cos(omega * i);
    imaginary += sample * Math.sin(omega * i);
  }
  return Math.hypot(real, imaginary) / length;
}

const assets = generateDemoAssets();

describe('génération de la démo', () => {
  it('est déterministe : deux générations produisent exactement les mêmes octets', () => {
    const second = generateDemoAssets();
    expect(second.manifestJson).toBe(assets.manifestJson);
    expect(second.lrcText).toBe(assets.lrcText);
    expect(second.chartJson).toBe(assets.chartJson);
    expect(second.credits).toBe(assets.credits);
    expect(Object.keys(second.files).sort()).toEqual(Object.keys(assets.files).sort());
    for (const [name, buffer] of Object.entries(assets.files)) {
      expect(Buffer.compare(second.files[name], buffer), name).toBe(0);
    }
  });

  it('produit un manifeste avec une somme SHA-256 exacte pour chaque fichier', () => {
    expect(assets.manifest.schemaVersion).toBe(1);
    expect(assets.manifest.songId).toBe('demo-au-clair-de-la-lune');
    expect(assets.manifest.duration).toBe(DEMO_DURATION);
    expect(assets.manifest).toMatchObject({
      audio: { sampleRate: 48000, bitsPerSample: 16, channels: 1, format: 'PCM' },
      timing: { bpm: 96, beatsPerBar: 4, introBars: 1, songBars: 16, outroBars: 1 },
    });

    const expectedNames = [
      DEMO_FILE_NAMES.wav,
      DEMO_FILE_NAMES.lrc,
      DEMO_FILE_NAMES.chart,
      DEMO_FILE_NAMES.credits,
    ].sort();
    expect(assets.manifest.files.map((file) => file.path).sort()).toEqual(expectedNames);
    for (const file of assets.manifest.files) {
      const buffer = assets.files[file.path];
      expect(buffer, file.path).toBeDefined();
      expect(file.bytes).toBe(buffer.length);
      expect(file.sha256).toBe(sha256(buffer));
    }
    expect(JSON.parse(assets.manifestJson)).toEqual(assets.manifest);
  });

  it('garde les fichiers versionnés dans public/demo synchronisés avec le script', () => {
    for (const [name, buffer] of Object.entries(assets.files)) {
      const onDisk = readPublicFile(name);
      expect(Buffer.compare(onDisk, buffer), name).toBe(0);
    }
  });

  it('écrit sur disque exactement les mêmes fichiers que la génération en mémoire', () => {
    const outputDir = mkdtempSync(join(tmpdir(), 'karascope-demo-'));
    try {
      const written = writeDemoAssets(outputDir);
      expect(written.outputDir).toBe(outputDir);
      expect(written.written.map((file) => file.name).sort()).toEqual(
        Object.keys(assets.files).sort(),
      );
      for (const file of written.written) {
        const onDisk = readFileSync(join(outputDir, file.name));
        expect(Buffer.compare(onDisk, assets.files[file.name]), file.name).toBe(0);
        expect(file.sha256).toBe(sha256(onDisk));
        expect(file.bytes).toBe(onDisk.length);
      }
    } finally {
      rmSync(outputDir, { recursive: true, force: true });
    }
  });

  it('génère une partition valide couvrant toute la mélodie', () => {
    const chartJson = JSON.parse(assets.chartJson);
    const result = validateChart(chartJson);
    expect(result.ok, result.ok ? '' : JSON.stringify(result.errors)).toBe(true);
    if (!result.ok) return;

    const chart = result.value;
    expect(chart.schemaVersion).toBe(1);
    expect(chart.id).toBe('demo-au-clair-de-la-lune');
    expect(chart.title).toBe('Au clair de la lune');
    expect(chart.artist).toBe('Traditionnel');
    expect(chart.duration).toBe(DEMO_DURATION);
    expect(DEMO_DURATION).toBe(45);
    expect(chart.notes).toHaveLength(44);
    expect(chart.lyrics).toHaveLength(8);
    expect(chart.notes[0]).toEqual({ start: 2.5, end: 3.125, midi: 60 });
    expect(chart.notes.at(-1)).toEqual({ start: 40, end: 42.5, midi: 60 });
    expect(chart.lyrics?.[0]).toMatchObject({ start: 2.5, end: 7.5, text: 'Au clair de la lune,' });
    expect(chart.lyrics?.at(-1)).toMatchObject({
      start: 37.5,
      end: 42.5,
      text: "Pour l'amour de Dieu.",
    });
    // 4 phrases de 16 temps, temps = 60/96 s, soit 40 s de mélodie après 2,5 s d'intro.
    const totalBeats = chart.notes.reduce(
      (sum, note) => sum + Math.round((note.end - note.start) / (60 / DEMO_BPM)),
      0,
    );
    expect(totalBeats).toBe(DEMO_SONG_BARS * 4);
    expect(chart.credits).toBe(DEMO_CREDITS);
  });

  it('produit un LRC valide aligné sur les paroles de la partition à 50 ms près', () => {
    const chart = validateChart(JSON.parse(assets.chartJson));
    expect(chart.ok).toBe(true);
    if (!chart.ok) return;

    const parsed = parseLrc(assets.lrcText);
    expect(parsed.metadata.title).toBe('Au clair de la lune');
    expect(parsed.metadata.artist).toBe('Traditionnel');
    expect(parsed.lines).toHaveLength(chart.value.lyrics?.length ?? 0);

    parsed.lines.forEach((line, index) => {
      const chartLine = chart.value.lyrics?.[index];
      expect(chartLine, `ligne ${index}`).toBeDefined();
      if (!chartLine) return;
      expect(line.text).toBe(chartLine.text);
      expect(Math.abs(line.start - chartLine.start)).toBeLessThanOrEqual(0.05);
    });
  });

  it('génère un WAV PCM 48 kHz mono 16 bits de la durée déclarée', () => {
    const wav = assets.wav;
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + wav.readUInt32LE(40));
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.subarray(12, 16).toString('ascii')).toBe('fmt ');
    expect(wav.readUInt32LE(16)).toBe(16);
    expect(wav.readUInt16LE(20)).toBe(1); // PCM entier
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(DEMO_SAMPLE_RATE);
    expect(wav.readUInt32LE(28)).toBe(DEMO_SAMPLE_RATE * 2);
    expect(wav.readUInt16LE(32)).toBe(2);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.subarray(36, 40).toString('ascii')).toBe('data');

    const dataSize = wav.readUInt32LE(40);
    expect(44 + dataSize).toBe(wav.length);
    expect(dataSize / (DEMO_SAMPLE_RATE * 2)).toBe(DEMO_DURATION);

    const samples = new Int16Array(dataSize / 2);
    let peak = 0;
    let nonZero = 0;
    let sumSquares = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const value = wav.readInt16LE(44 + i * 2);
      samples[i] = value;
      const absolute = Math.abs(value);
      if (absolute > peak) peak = absolute;
      if (absolute > 0) nonZero += 1;
      sumSquares += value * value;
    }
    expect(peak).toBeGreaterThan(4000);
    expect(nonZero / samples.length).toBeGreaterThan(0.5);
    const rms = Math.sqrt(sumSquares / samples.length);
    expect(rms).toBeGreaterThan(500);
    expect(rms).toBeLessThan(12000);
  });

  it('fait entendre la mélodie guide à la fréquence de la note cible', () => {
    const wav = assets.wav;
    const chart = buildDemoChart();
    // Première note D4 (midi 62) de la mélodie : absente de l’accord de Do majeur qui accompagne.
    const targetNote = chart.notes.find((note) => note.midi === 62);
    expect(targetNote).toBeDefined();
    if (!targetNote) return;

    const samples = new Int16Array((wav.length - 44) / 2);
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = wav.readInt16LE(44 + i * 2);
    }
    const startSample = Math.round((targetNote.start + 0.05) * DEMO_SAMPLE_RATE);
    const length = Math.round((targetNote.end - targetNote.start - 0.1) * DEMO_SAMPLE_RATE);
    const targetHz = 440 * 2 ** ((targetNote.midi - 69) / 12);
    const detunedHz = targetHz * 2 ** (1 / 12);
    const targetMagnitude = goertzelMagnitude(
      samples,
      DEMO_SAMPLE_RATE,
      targetHz,
      startSample,
      length,
    );
    const detunedMagnitude = goertzelMagnitude(
      samples,
      DEMO_SAMPLE_RATE,
      detunedHz,
      startSample,
      length,
    );
    expect(targetMagnitude).toBeGreaterThan(detunedMagnitude * 3);
    expect(targetMagnitude).toBeGreaterThan(500);
  });

  it('fournit des crédits explicites sur le domaine public et l’absence d’enregistrement', () => {
    const credits = assets.credits.toLowerCase();
    expect(credits).toContain('domaine public');
    expect(credits).toContain('synthétis');
    expect(credits).toContain('aucun enregistrement');
    expect(readPublicFile(DEMO_FILE_NAMES.credits).toString('utf8')).toBe(assets.credits);
    expect(assets.manifest.credits).toBe(DEMO_CREDITS);
  });
});
