#!/usr/bin/env node
/**
 * Génère la fixture WAV du test E2E (#36) : une « voix » synthétique qui chante
 * exactement la mélodie de la démo « Au clair de la lune », avec un silence de
 * 3 s correspondant au compte à rebours 3-2-1 avant le début de la lecture.
 *
 * Le fichier est déterministe (aucune date, aucun hasard, aucun réseau) et
 * destiné au flag Chromium `--use-file-for-fake-audio-capture`.
 * Usage : npm run generate:e2e-fixture
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEMO_DURATION, DEMO_SAMPLE_RATE, buildDemoChart } from './generate-demo.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
export const E2E_FIXTURE_DIR = join(ROOT_DIR, 'e2e', 'fixtures');
export const E2E_FIXTURE_NAME = 'au-clair-de-la-lune-voix-factice.wav';
export const E2E_COUNTDOWN_LEAD_SECONDS = 3;
export const E2E_FIXTURE_AMPLITUDE = 0.45;

function midiToHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Écrit un WAV PCM 16 bits mono signé little-endian. */
function encodeWav(samples, sampleRate) {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const value = Math.round(clamped * 32767);
    buffer.writeInt16LE(value, 44 + i * 2);
  }
  return buffer;
}

/**
 * Construit la fixture E2E : silence de compte à rebours puis chaque note de la
 * partition, avec une enveloppe courte pour éviter les clics.
 */
export function buildE2eFixtureWav() {
  const chart = buildDemoChart();
  const sampleRate = DEMO_SAMPLE_RATE;
  const totalSeconds = E2E_COUNTDOWN_LEAD_SECONDS + DEMO_DURATION + 0.5;
  const totalSamples = Math.ceil(totalSeconds * sampleRate);
  const samples = new Float32Array(totalSamples);
  const fadeSamples = Math.round(0.012 * sampleRate);
  for (const note of chart.notes) {
    const startSample = Math.round((E2E_COUNTDOWN_LEAD_SECONDS + note.start) * sampleRate);
    const endSample = Math.round((E2E_COUNTDOWN_LEAD_SECONDS + note.end) * sampleRate);
    const frequency = midiToHz(note.midi);
    const length = endSample - startSample;
    for (let i = 0; i < length; i += 1) {
      const index = startSample + i;
      if (index < 0 || index >= totalSamples) continue;
      const t = i / sampleRate;
      const envelope = Math.min(1, i / fadeSamples, (length - 1 - i) / fadeSamples);
      const wave =
        0.7 * Math.sin(2 * Math.PI * frequency * t) +
        0.22 * Math.sin(2 * Math.PI * frequency * 2 * t) +
        0.08 * Math.sin(2 * Math.PI * frequency * 3 * t);
      samples[index] = E2E_FIXTURE_AMPLITUDE * Math.max(0, envelope) * wave;
    }
  }
  const wav = encodeWav(samples, sampleRate);
  return {
    wav,
    chart,
    durationSeconds: totalSeconds,
    sampleRate,
    noteStartsSeconds: chart.notes.map((note) => ({
      midi: note.midi,
      start: note.start + E2E_COUNTDOWN_LEAD_SECONDS,
      end: note.end + E2E_COUNTDOWN_LEAD_SECONDS,
    })),
  };
}

export function writeE2eFixture(outputDir = E2E_FIXTURE_DIR) {
  const fixture = buildE2eFixtureWav();
  mkdirSync(outputDir, { recursive: true });
  const target = join(outputDir, E2E_FIXTURE_NAME);
  writeFileSync(target, fixture.wav);
  return { ...fixture, path: target, bytes: fixture.wav.length };
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(resolve(entry)).href === import.meta.url;
}

if (isMainModule()) {
  const written = writeE2eFixture();
  console.log(`Fixture E2E générée : ${written.path} (${written.bytes} octets)`);
  console.log(`  ${written.noteStartsSeconds.length} notes, ${written.durationSeconds} s`);
}
