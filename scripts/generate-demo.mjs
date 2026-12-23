#!/usr/bin/env node
/**
 * Génère la chanson démo libre de droits « Au clair de la lune » :
 * audio WAV PCM 48 kHz (mélodie guide + accompagnement synthétisés),
 * paroles LRC synchronisées, partition chart.json et crédits.
 *
 * Le script est déterministe : aucune date, aucun hasard, aucun réseau.
 * Usage : npm run generate:demo
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
export const DEMO_OUTPUT_DIR = join(ROOT_DIR, 'public', 'demo');

export const DEMO_BPM = 96;
export const DEMO_SAMPLE_RATE = 48000;
export const DEMO_BEATS_PER_BAR = 4;
export const DEMO_INTRO_BARS = 1;
export const DEMO_OUTRO_BARS = 1;
export const DEMO_SONG_BARS = 16;
export const DEMO_BEAT_SECONDS = 60 / DEMO_BPM;
export const DEMO_DURATION =
  (DEMO_INTRO_BARS + DEMO_SONG_BARS + DEMO_OUTRO_BARS) * DEMO_BEATS_PER_BAR * DEMO_BEAT_SECONDS;

export const DEMO_SONG_ID = 'demo-au-clair-de-la-lune';
export const DEMO_TITLE = 'Au clair de la lune';
export const DEMO_ARTIST = 'Traditionnel';
export const DEMO_CREDITS =
  "Mélodie traditionnelle française « Au clair de la lune » (domaine public). Mélodie guide et accompagnement synthétisés par Karascope ; aucun enregistrement ni interprétation sous droit d'auteur.";

export const DEMO_FILE_NAMES = {
  wav: 'au-clair-de-la-lune.wav',
  lrc: 'au-clair-de-la-lune.lrc',
  chart: 'au-clair-de-la-lune.chart.json',
  credits: 'CREDITS.md',
  manifest: 'manifest.json',
};

/**
 * Mélodie complète du premier couplet, en 4 phrases de 4 mesures (4/4).
 * Chaque note est [midi, durée en temps]. Les mesures sont séparées par des tableaux.
 */
const MELODY_PHRASES = [
  [
    [
      [60, 1],
      [60, 1],
      [60, 1],
      [62, 1],
    ],
    [
      [64, 2],
      [62, 2],
    ],
    [
      [60, 1],
      [64, 1],
      [62, 1],
      [62, 1],
    ],
    [[60, 4]],
  ],
  [
    [
      [60, 1],
      [60, 1],
      [60, 1],
      [62, 1],
    ],
    [
      [64, 2],
      [62, 2],
    ],
    [
      [60, 1],
      [64, 1],
      [62, 1],
      [62, 1],
    ],
    [[60, 4]],
  ],
  [
    [
      [62, 1],
      [62, 1],
      [62, 1],
      [62, 1],
    ],
    [
      [57, 2],
      [57, 2],
    ],
    [
      [62, 1],
      [60, 1],
      [59, 1],
      [57, 1],
    ],
    [[55, 4]],
  ],
  [
    [
      [60, 1],
      [60, 1],
      [60, 1],
      [62, 1],
    ],
    [
      [64, 2],
      [62, 2],
    ],
    [
      [60, 1],
      [64, 1],
      [62, 1],
      [62, 1],
    ],
    [[60, 4]],
  ],
];

const DEMO_LYRICS = [
  'Au clair de la lune,',
  'Mon ami Pierrot,',
  'Prête-moi ta plume,',
  'Pour écrire un mot.',
  'Ma chandelle est morte,',
  "Je n'ai plus de feu.",
  'Ouvre-moi ta porte,',
  "Pour l'amour de Dieu.",
];

const BEATS_PER_LINE = 8;

const CHORD_NOTES = {
  C: [48, 52, 55],
  G: [55, 59, 62],
};

const CHORD_ROOTS = {
  C: 36,
  G: 43,
};

// Harmonisation simple des 16 mesures chantées (une lettre par mesure).
const SONG_BAR_CHORDS = [
  'C',
  'G',
  'C',
  'C',
  'C',
  'G',
  'C',
  'C',
  'G',
  'G',
  'G',
  'G',
  'C',
  'G',
  'C',
  'C',
];

function beatToSeconds(beat) {
  return beat * DEMO_BEAT_SECONDS;
}

function midiToHz(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

function roundSeconds(value) {
  // Les durées sont des multiples exacts de 1/8 de seconde à 96 BPM ;
  // l'arrondi évite les artefacts binaires dans le JSON et le LRC.
  return Math.round(value * 1e6) / 1e6;
}

function formatLrcTimestamp(seconds) {
  const totalCentiseconds = Math.round(seconds * 100);
  const minutes = Math.floor(totalCentiseconds / 6000);
  const remainder = totalCentiseconds % 6000;
  const secs = Math.floor(remainder / 100);
  const centiseconds = remainder % 100;
  return `[${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}]`;
}

/** Construit la liste ordonnée des notes cibles et la durée totale. */
export function buildMelodyNotes() {
  const notes = [];
  let beat = DEMO_INTRO_BARS * DEMO_BEATS_PER_BAR;
  for (const phrase of MELODY_PHRASES) {
    for (const bar of phrase) {
      for (const [midi, beats] of bar) {
        const startBeat = beat;
        const endBeat = beat + beats;
        notes.push({
          start: roundSeconds(beatToSeconds(startBeat)),
          end: roundSeconds(beatToSeconds(endBeat)),
          midi,
        });
        beat = endBeat;
      }
    }
  }
  return notes;
}

export function buildDemoChart() {
  const notes = buildMelodyNotes();
  const firstLineBeat = DEMO_INTRO_BARS * DEMO_BEATS_PER_BAR;
  const lyrics = DEMO_LYRICS.map((text, index) => ({
    start: roundSeconds(beatToSeconds(firstLineBeat + index * BEATS_PER_LINE)),
    end: roundSeconds(beatToSeconds(firstLineBeat + (index + 1) * BEATS_PER_LINE)),
    text,
  }));
  return {
    schemaVersion: 1,
    id: DEMO_SONG_ID,
    title: DEMO_TITLE,
    artist: DEMO_ARTIST,
    duration: roundSeconds(DEMO_DURATION),
    credits: DEMO_CREDITS,
    lyrics,
    notes,
  };
}

export function buildDemoLrc() {
  const firstLineBeat = DEMO_INTRO_BARS * DEMO_BEATS_PER_BAR;
  const lines = [
    `[ti:${DEMO_TITLE}]`,
    `[ar:${DEMO_ARTIST}]`,
    '[offset:0]',
    ...DEMO_LYRICS.map(
      (text, index) =>
        `${formatLrcTimestamp(beatToSeconds(firstLineBeat + index * BEATS_PER_LINE))}${text}`,
    ),
  ];
  return `${lines.join('\n')}\n`;
}

function buildCredits() {
  return [
    '# Crédits — Au clair de la lune',
    '',
    '- **Mélodie** : chanson traditionnelle française « Au clair de la lune » (XVIIIe siècle), du domaine public.',
    '- **Paroles** : version traditionnelle du domaine public (premier couplet).',
    '- **Mélodie guide et accompagnement** : synthétisés par le script `scripts/generate-demo.mjs` de Karascope.',
    "- **Enregistrements** : aucun. Ce dossier ne contient aucun enregistrement, échantillon ou interprétation sous droit d'auteur.",
    '',
    'Fichiers générés :',
    '',
    `- \`${DEMO_FILE_NAMES.wav}\` : audio PCM 48 kHz, 16 bits, mono (${DEMO_DURATION.toFixed(1)} s).`,
    `- \`${DEMO_FILE_NAMES.lrc}\` : paroles synchronisées.`,
    `- \`${DEMO_FILE_NAMES.chart}\` : partition (notes cibles, paroles, crédits).`,
    '',
  ].join('\n');
}

function envelope(t, duration, { attack, decay, sustain, release }) {
  let value;
  if (t < attack) {
    value = attack > 0 ? t / attack : 1;
  } else if (t < attack + decay) {
    value = 1 - ((1 - sustain) * (t - attack)) / decay;
  } else {
    value = sustain;
  }
  const remaining = duration - t;
  if (remaining < release) {
    value *= Math.max(0, remaining / release);
  }
  return Math.max(0, value);
}

/**
 * Ajoute une voix synthétique (somme d'harmoniques) au tampon mono.
 * `harmonics` contient les amplitudes relatives des harmoniques 1, 2, 3…
 */
function addVoice(buffer, sampleRate, startSeconds, durationSeconds, options) {
  const { frequency, amplitude, harmonics, attack, decay, sustain, release } = options;
  const total = harmonics.reduce((sum, value) => sum + Math.abs(value), 0) || 1;
  const startSample = Math.max(0, Math.round(startSeconds * sampleRate));
  const endSample = Math.min(
    buffer.length,
    Math.round((startSeconds + durationSeconds) * sampleRate),
  );
  const twoPi = 2 * Math.PI;
  const phases = harmonics.map(() => 0);

  for (let sample = startSample; sample < endSample; sample += 1) {
    const t = (sample - startSample) / sampleRate;
    const env = envelope(t, durationSeconds, { attack, decay, sustain, release });
    if (env <= 0) continue;
    let value = 0;
    for (let h = 0; h < harmonics.length; h += 1) {
      const weight = harmonics[h] ?? 0;
      if (weight === 0) continue;
      const harmonicNumber = h + 1;
      phases[h] = (phases[h] + (twoPi * frequency * harmonicNumber) / sampleRate) % twoPi;
      value += weight * Math.sin(phases[h]);
    }
    buffer[sample] += (amplitude * env * value) / total;
  }
}

function addGuideNote(buffer, sampleRate, note) {
  addVoice(buffer, sampleRate, note.start, note.end - note.start, {
    frequency: midiToHz(note.midi),
    amplitude: 0.27,
    harmonics: [1, 0.28, 0.14, 0.06, 0.03],
    attack: 0.015,
    decay: 0.07,
    sustain: 0.82,
    release: 0.06,
  });
}

function addClick(buffer, sampleRate, atSeconds, strong) {
  addVoice(buffer, sampleRate, atSeconds, 0.055, {
    frequency: strong ? 1320 : 880,
    amplitude: strong ? 0.24 : 0.17,
    harmonics: [1, 0.35],
    attack: 0.002,
    decay: 0.02,
    sustain: 0.35,
    release: 0.04,
  });
}

function addChordPad(buffer, sampleRate, startSeconds, chordName) {
  const tones = CHORD_NOTES[chordName];
  if (!tones) return;
  for (const midi of tones) {
    addVoice(buffer, sampleRate, startSeconds, DEMO_BEATS_PER_BAR * DEMO_BEAT_SECONDS, {
      frequency: midiToHz(midi),
      amplitude: 0.052,
      harmonics: [1, 0, 0.2, 0, 0.07],
      attack: 0.16,
      decay: 0.12,
      sustain: 0.82,
      release: 0.3,
    });
  }
}

function addBass(buffer, sampleRate, startSeconds, chordName) {
  const root = CHORD_ROOTS[chordName];
  if (root === undefined) return;
  for (const beatOffset of [0, 2]) {
    addVoice(
      buffer,
      sampleRate,
      startSeconds + beatOffset * DEMO_BEAT_SECONDS,
      1.7 * DEMO_BEAT_SECONDS,
      {
        frequency: midiToHz(root),
        amplitude: 0.11,
        harmonics: [1, 0.28, 0.08],
        attack: 0.012,
        decay: 0.15,
        sustain: 0.55,
        release: 0.22,
      },
    );
  }
}

function addArpeggio(buffer, sampleRate, barStartSeconds, chordName) {
  const tones = CHORD_NOTES[chordName];
  if (!tones) return;
  const pattern = [0, 1, 2, 1, 0, 1, 2, 1];
  const eighth = DEMO_BEAT_SECONDS / 2;
  for (let step = 0; step < 8; step += 1) {
    const toneIndex = pattern[step] ?? 0;
    const midi = (tones[toneIndex] ?? tones[0] ?? 60) + 12;
    addVoice(buffer, sampleRate, barStartSeconds + step * eighth, eighth * 0.86, {
      frequency: midiToHz(midi),
      amplitude: 0.032,
      harmonics: [1, 0.22, 0.08],
      attack: 0.008,
      decay: 0.1,
      sustain: 0.45,
      release: 0.12,
    });
  }
}

function renderDemoAudio() {
  const sampleRate = DEMO_SAMPLE_RATE;
  const totalSamples = Math.round(DEMO_DURATION * sampleRate);
  const mix = new Float64Array(totalSamples);
  const chart = buildDemoChart();
  const totalBars = DEMO_INTRO_BARS + DEMO_SONG_BARS + DEMO_OUTRO_BARS;

  for (let bar = 0; bar < totalBars; bar += 1) {
    const barStartBeat = bar * DEMO_BEATS_PER_BAR;
    const barStartSeconds = beatToSeconds(barStartBeat);
    let chord;
    if (bar < DEMO_INTRO_BARS) {
      chord = 'C';
    } else if (bar >= DEMO_INTRO_BARS + DEMO_SONG_BARS) {
      chord = 'C';
    } else {
      chord = SONG_BAR_CHORDS[bar - DEMO_INTRO_BARS];
    }
    if (chord) {
      addChordPad(mix, sampleRate, barStartSeconds, chord);
      addBass(mix, sampleRate, barStartSeconds, chord);
      addArpeggio(mix, sampleRate, barStartSeconds, chord);
    }
  }

  // Compte à rebours : un clic par temps de la mesure d'introduction.
  for (let beat = 0; beat < DEMO_INTRO_BARS * DEMO_BEATS_PER_BAR; beat += 1) {
    addClick(mix, sampleRate, beatToSeconds(beat), beat === 0);
  }

  // Mélodie guide : mêmes instants et mêmes hauteurs que les notes de la partition.
  for (const note of chart.notes) {
    addGuideNote(mix, sampleRate, note);
  }

  // Normalisation douce si nécessaire, puis quantification PCM 16 bits.
  let peak = 0;
  for (const sample of mix) {
    const absolute = Math.abs(sample);
    if (absolute > peak) peak = absolute;
  }
  const gain = peak > 0.89 ? 0.89 / peak : 1;

  const dataSize = totalSamples * 2;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28); // octets par seconde
  wav.writeUInt16LE(2, 32); // alignement de bloc
  wav.writeUInt16LE(16, 34); // bits par échantillon
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataSize, 40);
  for (let sample = 0; sample < totalSamples; sample += 1) {
    const value = Math.max(-1, Math.min(1, (mix[sample] ?? 0) * gain));
    wav.writeInt16LE(Math.round(value * 32767), 44 + sample * 2);
  }
  return wav;
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Produit tous les fichiers de la démo en mémoire, sans écrire sur le disque.
 * Deux appels successifs retournent des octets identiques.
 */
export function generateDemoAssets() {
  const chart = buildDemoChart();
  const chartJson = `${JSON.stringify(chart, null, 2)}\n`;
  const lrcText = buildDemoLrc();
  const credits = buildCredits();
  const wav = renderDemoAudio();

  const buffers = {
    [DEMO_FILE_NAMES.wav]: wav,
    [DEMO_FILE_NAMES.lrc]: Buffer.from(lrcText, 'utf8'),
    [DEMO_FILE_NAMES.chart]: Buffer.from(chartJson, 'utf8'),
    [DEMO_FILE_NAMES.credits]: Buffer.from(credits, 'utf8'),
  };

  const manifest = {
    schemaVersion: 1,
    songId: DEMO_SONG_ID,
    title: DEMO_TITLE,
    artist: DEMO_ARTIST,
    credits: DEMO_CREDITS,
    source: 'scripts/generate-demo.mjs',
    duration: roundSeconds(DEMO_DURATION),
    audio: {
      sampleRate: DEMO_SAMPLE_RATE,
      bitsPerSample: 16,
      channels: 1,
      format: 'PCM',
    },
    timing: {
      bpm: DEMO_BPM,
      beatsPerBar: DEMO_BEATS_PER_BAR,
      introBars: DEMO_INTRO_BARS,
      songBars: DEMO_SONG_BARS,
      outroBars: DEMO_OUTRO_BARS,
    },
    files: Object.entries(buffers).map(([name, buffer]) => ({
      path: name,
      bytes: buffer.length,
      sha256: sha256(buffer),
    })),
  };
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;

  return {
    chart,
    chartJson,
    lrcText,
    credits,
    wav,
    manifest,
    manifestJson,
    files: { ...buffers, [DEMO_FILE_NAMES.manifest]: Buffer.from(manifestJson, 'utf8') },
  };
}

/** Écrit les fichiers de la démo dans `public/demo` (ou dans `outputDir`). */
export function writeDemoAssets(outputDir = DEMO_OUTPUT_DIR) {
  const assets = generateDemoAssets();
  mkdirSync(outputDir, { recursive: true });
  const written = [];
  for (const [name, buffer] of Object.entries(assets.files)) {
    const target = join(outputDir, name);
    writeFileSync(target, buffer);
    written.push({ name, bytes: buffer.length, sha256: sha256(buffer) });
  }
  return { assets, written, outputDir };
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(resolve(entry)).href === import.meta.url;
}

if (isMainModule()) {
  const { written, outputDir } = writeDemoAssets();
  console.log(`Démo générée dans ${outputDir}`);
  for (const file of written) {
    console.log(`  ${file.name} — ${file.bytes} octets — sha256 ${file.sha256.slice(0, 12)}…`);
  }
}
