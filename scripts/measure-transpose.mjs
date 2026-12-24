#!/usr/bin/env node
/**
 * Mesure comparative avant/après de la transposition audio (#61).
 * Traite localement la démo WAV et un ton de référence, puis écrit
 * docs/transpose-validation.json. Aucun réseau, aucune dépendance externe.
 *
 * Usage : npm run measure:transpose
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_TRANSPOSE_SEMITONES,
  MIN_TRANSPOSE_SEMITONES,
  pitchShiftChannels,
} from '../src/audio/pitchShift.ts';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const DEMO_WAV = join(ROOT_DIR, 'public', 'demo', 'au-clair-de-la-lune.wav');
const OUTPUT = join(ROOT_DIR, 'docs', 'transpose-validation.json');

function parsePcmWav(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('WAV RIFF attendu');
  }
  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      audioFormat = bytes.readUInt16LE(body);
      channels = bytes.readUInt16LE(body + 2);
      sampleRate = bytes.readUInt32LE(body + 4);
      bitsPerSample = bytes.readUInt16LE(body + 14);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = size;
      break;
    }
    offset = body + size + (size % 2);
  }
  if (audioFormat !== 1 || bitsPerSample !== 16 || dataOffset < 0) {
    throw new Error('WAV PCM 16 bits attendu');
  }
  const frames = Math.floor(dataSize / (2 * channels));
  const result = [];
  for (let channel = 0; channel < channels; channel += 1) {
    const samples = new Float32Array(frames);
    for (let frame = 0; frame < frames; frame += 1) {
      const position = dataOffset + (frame * channels + channel) * 2;
      samples[frame] = bytes.readInt16LE(position) / 32768;
    }
    result.push(samples);
  }
  return { channels: result, sampleRate };
}

function rms(samples) {
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index] ?? 0;
    sum += value * value;
  }
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function peak(samples) {
  let maximum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    maximum = Math.max(maximum, Math.abs(samples[index] ?? 0));
  }
  return maximum;
}

function makeTone(frequency, sampleRate, seconds) {
  const length = Math.round(sampleRate * seconds);
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    samples[index] = 0.6 * Math.sin((2 * Math.PI * frequency * index) / sampleRate);
  }
  return samples;
}

function estimateFrequency(signal, sampleRate, minHz, maxHz) {
  const start = Math.floor(signal.length * 0.3);
  const size = Math.min(Math.floor(signal.length * 0.3), 8192);
  const minLag = Math.max(1, Math.floor(sampleRate / maxHz));
  const maxLag = Math.min(size - 2, Math.ceil(sampleRate / minHz));
  let bestLag = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    let energyA = 0;
    let energyB = 0;
    for (let index = 0; index < Math.min(2048, size - lag); index += 1) {
      const a = signal[start + index] ?? 0;
      const b = signal[start + index + lag] ?? 0;
      sum += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const denominator = Math.sqrt(energyA * energyB);
    const score = denominator > 1e-9 ? sum / denominator : 0;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  return sampleRate / bestLag;
}

const wav = parsePcmWav(readFileSync(DEMO_WAV));
const beforeRms = wav.channels.map(rms);
const beforePeak = wav.channels.map(peak);
const cases = [];
for (const semitones of [2, -3, MAX_TRANSPOSE_SEMITONES, MIN_TRANSPOSE_SEMITONES]) {
  const startedAt = performance.now();
  const shifted = pitchShiftChannels(wav.channels, wav.sampleRate, semitones);
  const processingMs = Math.max(0, performance.now() - startedAt);
  const durationBefore = wav.channels[0].length / wav.sampleRate;
  const durationAfter = shifted.durationSeconds;
  const afterChannels = shifted.channels;
  const accepted =
    Math.abs(durationBefore - durationAfter) < 1e-9 &&
    afterChannels.length === wav.channels.length &&
    afterChannels.every((channel) => channel.length === wav.channels[0].length) &&
    afterChannels.every((channel) => channel.every((value) => Number.isFinite(value))) &&
    rms(afterChannels[0]) > 0.005;
  cases.push({
    source: 'public/demo/au-clair-de-la-lune.wav',
    semitones,
    before: {
      durationSeconds: Number(durationBefore.toFixed(6)),
      sampleRate: wav.sampleRate,
      channels: wav.channels.length,
      rms: Number(beforeRms[0].toFixed(6)),
      peak: Number(beforePeak[0].toFixed(6)),
    },
    after: {
      durationSeconds: Number(durationAfter.toFixed(6)),
      sampleRate: shifted.sampleRate,
      channels: afterChannels.length,
      rms: Number(rms(afterChannels[0]).toFixed(6)),
      peak: Number(peak(afterChannels[0]).toFixed(6)),
    },
    processingMs: Number(processingMs.toFixed(2)),
    addedLatencyMs: 0,
    accepted,
  });
}

const sampleRate = 48000;
const referenceTone = makeTone(440, sampleRate, 0.45);
const toneCases = [2, -3, 6, -6].map((semitones) => {
  const startedAt = performance.now();
  const shifted = pitchShiftChannels([referenceTone], sampleRate, semitones).channels[0];
  const processingMs = Math.max(0, performance.now() - startedAt);
  const expectedHz = 440 * 2 ** (semitones / 12);
  const measuredHz = estimateFrequency(shifted, sampleRate, 150, maxHzFor(semitones));
  const centsError = Math.abs(1200 * Math.log2(measuredHz / expectedHz));
  return {
    semitones,
    inputHz: 440,
    expectedHz: Number(expectedHz.toFixed(3)),
    measuredHz: Number(measuredHz.toFixed(3)),
    centsError: Number(centsError.toFixed(2)),
    durationSeconds: Number((shifted.length / sampleRate).toFixed(6)),
    processingMs: Number(processingMs.toFixed(2)),
    accepted: centsError < 25 && shifted.length === referenceTone.length,
  };
});

function maxHzFor(semitones) {
  return semitones > 0 ? 1200 : 400;
}

const artifact = {
  schemaVersion: 1,
  date: '2026-12-24',
  method:
    'WSOLA (fenêtre de Hann, recouvrement 50 %, recherche de corrélation) + rééchantillonnage linéaire hors ligne',
  tempoPreserved: true,
  addedPlaybackLatencyMs: 0,
  compensation:
    'Calcul hors ligne avant activation ; lors d’un changement pendant la lecture, l’ancienne source est arrêtée avant de démarrer la nouvelle à la position courante (0 ms de latence ajoutée).',
  acceptedCriteria: {
    maxDurationDriftSeconds: 1e-9,
    maxPitchErrorCents: 25,
    maxAddedPlaybackLatencyMs: 0,
  },
  demoBefore: {
    source: 'public/demo/au-clair-de-la-lune.wav',
    sampleRate: wav.sampleRate,
    channels: wav.channels.length,
    durationSeconds: Number((wav.channels[0].length / wav.sampleRate).toFixed(6)),
    rms: Number(beforeRms[0].toFixed(6)),
    peak: Number(beforePeak[0].toFixed(6)),
  },
  cases,
  toneReference: toneCases,
  allAccepted: cases.every((item) => item.accepted) && toneCases.every((item) => item.accepted),
};

writeFileSync(OUTPUT, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
console.log(`Artefacts écrits : ${OUTPUT}`);
console.log(`Tous les cas acceptés : ${artifact.allAccepted}`);
if (!artifact.allAccepted) process.exitCode = 1;
