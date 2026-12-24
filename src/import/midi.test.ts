import { Midi } from '@tonejs/midi';
import { describe, expect, it } from 'vitest';
import { validMinimalChart } from '../song/__fixtures__/charts';
import {
  applyMidiNotesToChart,
  MAX_MIDI_BYTES,
  MidiImportError,
  parseMidiData,
  parseMidiFile,
  selectDefaultMelodyTrack,
  type MidiTrackInfo,
} from './midi';

interface TrackSpec {
  name?: string;
  channel?: number;
  program?: number;
  notes: { midi: number; ticks: number; durationTicks: number }[];
}

function buildMidi(options: {
  tempos?: { ticks: number; bpm: number }[];
  tracks: TrackSpec[];
}): Uint8Array {
  const midi = new Midi();
  const tempos = options.tempos ?? [{ ticks: 0, bpm: 120 }];
  midi.header.tempos = tempos;
  midi.header.update();
  for (const spec of options.tracks) {
    const track = midi.addTrack();
    track.name = spec.name ?? '';
    track.channel = spec.channel ?? 0;
    track.instrument.number = spec.program ?? 0;
    for (const note of spec.notes) track.addNote(note);
  }
  return midi.toArray();
}

function midiFile(bytes: Uint8Array | number[], name = 'melodie.mid'): File {
  return new File([bytes as BlobPart], name, { type: 'audio/midi' });
}

function trackInfo(overrides: Partial<MidiTrackInfo>): MidiTrackInfo {
  return {
    trackIndex: 0,
    name: 'Piste 1',
    channel: 0,
    instrument: 'Piano',
    noteCount: 10,
    minMidi: 60,
    maxMidi: 72,
    label: 'Piste 1',
    ...overrides,
  };
}

describe('import MIDI — conversion en secondes et mélodie (#39)', () => {
  it('convertit ticks et durée en secondes au tempo courant', () => {
    const bytes = buildMidi({
      tempos: [{ ticks: 0, bpm: 120 }],
      tracks: [
        {
          name: 'Piano',
          notes: [
            { midi: 60, ticks: 0, durationTicks: 480 },
            { midi: 62, ticks: 480, durationTicks: 240 },
          ],
        },
      ],
    });
    const parsed = parseMidiData(bytes, 'essai.mid');
    expect(parsed.tracks).toHaveLength(1);
    expect(parsed.defaultTrackIndex).toBe(0);
    // 480 ticks = un temps ; à 120 bpm un temps dure 0,5 s.
    expect(parsed.extractNotes(0)).toEqual([
      { start: 0, end: 0.5, midi: 60 },
      { start: 0.5, end: 0.75, midi: 62 },
    ]);
    expect(parsed.durationSeconds).toBeCloseTo(0.75, 5);
  });

  it('respecte les changements de tempo du fichier MIDI', () => {
    const bytes = buildMidi({
      tempos: [
        { ticks: 0, bpm: 120 },
        { ticks: 480, bpm: 60 },
      ],
      tracks: [
        {
          name: 'Lead',
          notes: [
            { midi: 60, ticks: 0, durationTicks: 480 },
            { midi: 64, ticks: 480, durationTicks: 480 },
          ],
        },
      ],
    });
    const parsed = parseMidiData(bytes);
    // 480 ticks à 120 bpm = 0,5 s ; 480 ticks à 60 bpm = 1 s.
    expect(parsed.extractNotes(0)).toEqual([
      { start: 0, end: 0.5, midi: 60 },
      { start: 0.5, end: 1.5, midi: 64 },
    ]);
  });

  it('exclut les percussions (canal 10) et présélectionne la piste mélodique nommée', () => {
    const bytes = buildMidi({
      tracks: [
        {
          name: 'Drums',
          channel: 9,
          notes: Array.from({ length: 30 }, (_, i) => ({
            midi: 36,
            ticks: i * 120,
            durationTicks: 60,
          })),
        },
        {
          name: 'Accompagnement',
          notes: Array.from({ length: 20 }, (_, i) => ({
            midi: 48,
            ticks: i * 240,
            durationTicks: 240,
          })),
        },
        {
          name: 'Voix principale',
          notes: [
            { midi: 69, ticks: 0, durationTicks: 480 },
            { midi: 71, ticks: 480, durationTicks: 480 },
          ],
        },
        {
          name: 'Lead solo',
          notes: [
            { midi: 72, ticks: 0, durationTicks: 240 },
            { midi: 74, ticks: 240, durationTicks: 240 },
            { midi: 76, ticks: 480, durationTicks: 240 },
          ],
        },
      ],
    });
    const parsed = parseMidiData(bytes, 'groupe.mid');
    expect(parsed.tracks.map((track) => track.name)).toEqual([
      'Accompagnement',
      'Voix principale',
      'Lead solo',
    ]);
    // Parmi les pistes nommées « voix » et « lead », « Lead solo » a plus de notes.
    expect(parsed.defaultTrackIndex).toBe(3);
    expect(parsed.extractNotes(3).map((note) => note.midi)).toEqual([72, 74, 76]);
  });

  it('sans nom mélodique, choisit la piste non percussive au plus grand nombre de notes (égalité = première)', () => {
    expect(
      selectDefaultMelodyTrack([
        trackInfo({ trackIndex: 0, name: 'Cordes', noteCount: 5 }),
        trackInfo({ trackIndex: 2, name: 'Basse', noteCount: 5 }),
        trackInfo({ trackIndex: 5, name: 'Flûte', noteCount: 3 }),
      ]),
    ).toBe(0);
    expect(
      selectDefaultMelodyTrack([
        trackInfo({ trackIndex: 0, name: 'Cordes', noteCount: 5 }),
        trackInfo({ trackIndex: 2, name: 'Basse', noteCount: 7 }),
      ]),
    ).toBe(2);
    expect(selectDefaultMelodyTrack([])).toBeNull();
  });

  it('fusionne les notes contiguës ou chevauchantes de même hauteur', () => {
    const bytes = buildMidi({
      tracks: [
        {
          name: 'Chant',
          notes: [
            { midi: 60, ticks: 0, durationTicks: 480 },
            { midi: 60, ticks: 480, durationTicks: 480 },
            { midi: 60, ticks: 720, durationTicks: 480 },
            { midi: 62, ticks: 480, durationTicks: 240 },
            { midi: 62, ticks: 1200, durationTicks: 240 },
          ],
        },
      ],
    });
    const notes = parseMidiData(bytes).extractNotes(0);
    expect(notes).toEqual([
      { start: 0, end: 1.25, midi: 60 },
      { start: 0.5, end: 0.75, midi: 62 },
      { start: 1.25, end: 1.5, midi: 62 },
    ]);
  });

  it('applique un offset positif ou négatif et refuse un offset non fini', () => {
    const bytes = buildMidi({
      tracks: [
        {
          name: 'Chant',
          notes: [
            { midi: 60, ticks: 480, durationTicks: 480 },
            { midi: 62, ticks: 960, durationTicks: 480 },
          ],
        },
      ],
    });
    const parsed = parseMidiData(bytes);
    expect(parsed.extractNotes(0, 0.5)).toEqual([
      { start: 1, end: 1.5, midi: 60 },
      { start: 1.5, end: 2, midi: 62 },
    ]);
    expect(parsed.extractNotes(0, -0.25)).toEqual([
      { start: 0.25, end: 0.75, midi: 60 },
      { start: 0.75, end: 1.25, midi: 62 },
    ]);
    expect(parsed.extractNotes(0, -0.75)).toEqual([
      { start: 0, end: 0.25, midi: 60 },
      { start: 0.25, end: 0.75, midi: 62 },
    ]);
    expect(() => parsed.extractNotes(0, -2)).toThrowError(/aucune note exploitable/);
    expect(() => parsed.extractNotes(0, Number.NaN)).toThrowError(MidiImportError);
    expect(() => parsed.extractNotes(0, Number.NaN)).toThrowError(
      /offset MIDI doit être un nombre fini/,
    );
  });

  it('signale en français fichier vide, corrompu, sans notes ou sans piste mélodique', async () => {
    expect(() => parseMidiData(new Uint8Array())).toThrowError(/fichier MIDI est vide/);
    expect(() => parseMidiData(new TextEncoder().encode('pas un midi'))).toThrowError(
      /corrompu ou illisible/,
    );
    expect(() =>
      parseMidiData(new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 0, 0x4d, 0x54, 0x72, 0x6b])),
    ).toThrowError(MidiImportError);

    const noNotes = buildMidi({
      tracks: [{ name: 'Piano', notes: [] }],
    });
    expect(() => parseMidiData(noNotes)).toThrowError(/aucune note/);

    const drumsOnly = buildMidi({
      tracks: [
        {
          name: 'Batterie',
          channel: 9,
          notes: [{ midi: 36, ticks: 0, durationTicks: 240 }],
        },
      ],
    });
    expect(() => parseMidiData(drumsOnly)).toThrowError(/Aucune piste mélodique non percussive/);

    await expect(
      parseMidiFile(
        new File([new Uint8Array(MAX_MIDI_BYTES + 1)], 'enorme.mid', { type: 'audio/midi' }),
      ),
    ).rejects.toMatchObject({ code: 'MIDI_TOO_LARGE' });
    await expect(
      parseMidiFile(new File([], 'vide.mid', { type: 'audio/midi' })),
    ).rejects.toMatchObject({ code: 'MIDI_EMPTY' });
  });

  it('refuse une piste percussive ou inconnue et une partition trop courte après application', () => {
    const bytes = buildMidi({
      tracks: [
        {
          name: 'Drums',
          channel: 9,
          notes: [{ midi: 36, ticks: 0, durationTicks: 240 }],
        },
        {
          name: 'Lead',
          notes: [{ midi: 72, ticks: 0, durationTicks: 480 }],
        },
      ],
    });
    const parsed = parseMidiData(bytes);
    // La piste percussive est exclue de la liste et refusée si indexée directement.
    expect(parsed.tracks.map((track) => track.name)).toEqual(['Lead']);
    expect(() => parsed.extractNotes(0)).toThrowError(/piste percussive/);
    expect(parsed.extractNotes(1)).toEqual([{ start: 0, end: 0.5, midi: 72 }]);
    expect(() => parsed.extractNotes(9)).toThrowError(/n'existe pas/);

    const notes = parsed.extractNotes(1);
    const applied = applyMidiNotesToChart(
      { ...validMinimalChart, duration: 5, notes: [{ start: 0, end: 1, midi: 60 }] },
      notes,
    );
    expect(applied.notes).toEqual(notes);
    expect(() =>
      applyMidiNotesToChart(
        { ...validMinimalChart, duration: 0.25, notes: [{ start: 0, end: 0.2, midi: 60 }] },
        notes,
      ),
    ).toThrowError(/ne tiennent pas dans la partition/);
    expect(() => applyMidiNotesToChart(validMinimalChart, [])).toThrowError(
      /aucune note exploitable/,
    );
  });

  it('lit un fichier .mid depuis un File local sans réseau', async () => {
    const bytes = buildMidi({
      tracks: [
        {
          name: 'Piste',
          notes: [{ midi: 60, ticks: 0, durationTicks: 480 }],
        },
      ],
    });
    const parsed = await parseMidiFile(midiFile(bytes, 'local.mid'));
    expect(parsed.fileName).toBe('local.mid');
    expect(parsed.size).toBe(bytes.byteLength);
    expect(parsed.extractNotes(0)).toEqual([{ start: 0, end: 0.5, midi: 60 }]);
  });
});
