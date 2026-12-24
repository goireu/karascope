import { Midi } from '@tonejs/midi';
import type { Chart, TargetNote } from '../song/types';
import { validateChart } from '../song/validation';

/** Taille maximale acceptée pour un fichier MIDI : 2 Mo. */
export const MAX_MIDI_BYTES = 2 * 1024 * 1024;

export type MidiImportErrorCode =
  | 'MIDI_TOO_LARGE'
  | 'MIDI_EMPTY'
  | 'MIDI_CORRUPTED'
  | 'MIDI_NO_NOTES'
  | 'MIDI_NO_MELODIC_TRACK'
  | 'MIDI_TRACK_NOT_FOUND'
  | 'MIDI_OFFSET_INVALID'
  | 'MIDI_NOTES_OUT_OF_ORDER'
  | 'MIDI_CHART_INVALID';

/** Erreur d'import MIDI avec message français prêt à afficher. */
export class MidiImportError extends Error {
  readonly code: MidiImportErrorCode;

  constructor(code: MidiImportErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MidiImportError';
    this.code = code;
  }
}

export interface MidiTrackInfo {
  /** Index d'origine de la piste dans le fichier MIDI. */
  trackIndex: number;
  name: string;
  channel: number;
  instrument: string;
  noteCount: number;
  minMidi: number;
  maxMidi: number;
  label: string;
}

export interface ParsedMidiFile {
  fileName: string;
  size: number;
  /** Pistes non percussives contenant au moins une note. */
  tracks: MidiTrackInfo[];
  /** Piste mélodique présélectionnée selon la règle documentée, ou null. */
  defaultTrackIndex: number | null;
  durationSeconds: number;
  /** Convertit une piste en notes cibles (secondes, offset appliqué, notes fusionnées). */
  extractNotes(trackIndex: number, offsetSeconds?: number): TargetNote[];
}

const MELODIC_NAME_PATTERN = /melod|melody|lead|voice|voix|vocal|chant|solo/i;
const MERGE_EPSILON_SECONDS = 0.001;

function roundSeconds(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function isPercussionTrack(channel: number, percussion: boolean): boolean {
  return channel === 9 || percussion;
}

function inspectTracks(midi: Midi): MidiTrackInfo[] {
  return midi.tracks
    .map((track, trackIndex) => ({ track, trackIndex }))
    .filter(
      ({ track }) =>
        !isPercussionTrack(track.channel, track.instrument.percussion) && track.notes.length > 0,
    )
    .map(({ track, trackIndex }) => {
      const midis = track.notes.map((note) => Math.round(note.midi));
      const minMidi = Math.min(...midis);
      const maxMidi = Math.max(...midis);
      const name = track.name.trim() || `Piste ${trackIndex + 1}`;
      const instrument = track.instrument.name || 'Instrument inconnu';
      return {
        trackIndex,
        name,
        channel: track.channel,
        instrument,
        noteCount: track.notes.length,
        minMidi,
        maxMidi,
        label: `Piste ${trackIndex + 1} — ${name} (${track.notes.length} note${track.notes.length > 1 ? 's' : ''}, ${instrument})`,
      };
    });
}

/**
 * Règle documentée de sélection de la mélodie :
 * 1. parmi les pistes non percussives avec notes, préférer celles dont le nom
 *    contient « melod », « melody », « lead », « voice », « voix », « vocal »,
 *    « chant » ou « solo » ;
 * 2. dans le groupe retenu, prendre la piste qui contient le plus de notes
 *    (puis la plus ancienne en cas d'égalité).
 */
export function selectDefaultMelodyTrack(tracks: readonly MidiTrackInfo[]): number | null {
  if (tracks.length === 0) return null;
  const named = tracks.filter((track) => MELODIC_NAME_PATTERN.test(track.name));
  const pool = named.length > 0 ? named : tracks;
  const sorted = [...pool].sort((a, b) => b.noteCount - a.noteCount || a.trackIndex - b.trackIndex);
  return sorted[0]?.trackIndex ?? null;
}

function convertTrackToNotes(midi: Midi, trackIndex: number, offsetSeconds: number): TargetNote[] {
  const track = midi.tracks[trackIndex];
  if (!track) {
    throw new MidiImportError(
      'MIDI_TRACK_NOT_FOUND',
      "La piste MIDI sélectionnée n'existe pas dans ce fichier.",
    );
  }
  const raw = [...track.notes]
    .sort((a, b) => a.ticks - b.ticks || a.midi - b.midi)
    .map((note) => {
      const startRaw = midi.header.ticksToSeconds(note.ticks) + offsetSeconds;
      const endRaw =
        midi.header.ticksToSeconds(note.ticks + Math.max(1, note.durationTicks)) + offsetSeconds;
      return {
        start: Math.max(0, startRaw),
        end: Math.max(0, endRaw),
        midi: Math.round(note.midi),
      };
    })
    .filter((note) => note.end > note.start && note.midi >= 0 && note.midi <= 127);

  const byPitch = new Map<number, TargetNote[]>();
  for (const note of raw) {
    const list = byPitch.get(note.midi) ?? [];
    const last = list[list.length - 1];
    if (last && note.start <= last.end + MERGE_EPSILON_SECONDS) {
      last.end = roundSeconds(Math.max(last.end, note.end));
    } else {
      list.push({
        start: roundSeconds(note.start),
        end: roundSeconds(note.end),
        midi: note.midi,
      });
      byPitch.set(note.midi, list);
    }
  }
  return [...byPitch.values()]
    .flat()
    .filter((note) => note.end > note.start)
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** Analyse les octets d'un fichier MIDI et expose les pistes non percussives. */
export function parseMidiData(
  data: ArrayBuffer | Uint8Array,
  fileName = 'melodie.mid',
): ParsedMidiFile {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length === 0) {
    throw new MidiImportError(
      'MIDI_EMPTY',
      'Le fichier MIDI est vide : aucune mélodie à importer.',
    );
  }
  const headerText =
    bytes.length >= 4
      ? String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0)
      : '';
  if (headerText !== 'MThd') {
    throw new MidiImportError(
      'MIDI_CORRUPTED',
      "Le fichier MIDI est corrompu ou illisible : l'en-tête MThd est absent. Vérifiez le fichier puis réessayez.",
    );
  }
  let midi: Midi;
  try {
    midi = new Midi(bytes);
  } catch (error) {
    throw new MidiImportError(
      'MIDI_CORRUPTED',
      "Le fichier MIDI est corrompu ou illisible. Vérifiez qu'il s'agit d'un vrai fichier .mid puis réessayez.",
      { cause: error },
    );
  }
  const allTracksHaveNotes = midi.tracks.some((track) => track.notes.length > 0);
  if (!allTracksHaveNotes) {
    throw new MidiImportError(
      'MIDI_NO_NOTES',
      'Le fichier MIDI ne contient aucune note. Ajoutez une piste de mélodie avec des notes puis réessayez.',
    );
  }
  const tracks = inspectTracks(midi);
  if (tracks.length === 0) {
    throw new MidiImportError(
      'MIDI_NO_MELODIC_TRACK',
      'Aucune piste mélodique non percussive trouvée dans ce fichier MIDI. Exportez la mélodie sur une piste autre que la percussion (canal 10) puis réessayez.',
    );
  }
  const defaultTrackIndex = selectDefaultMelodyTrack(tracks);
  return {
    fileName,
    size: bytes.byteLength,
    tracks,
    defaultTrackIndex,
    durationSeconds: Math.max(0, midi.duration),
    extractNotes(trackIndex: number, offsetSeconds = 0): TargetNote[] {
      if (typeof offsetSeconds !== 'number' || !Number.isFinite(offsetSeconds)) {
        throw new MidiImportError(
          'MIDI_OFFSET_INVALID',
          "L'offset MIDI doit être un nombre fini en secondes.",
        );
      }
      if (
        isPercussionTrack(
          midi.tracks[trackIndex]?.channel ?? 0,
          midi.tracks[trackIndex]?.instrument.percussion ?? false,
        )
      ) {
        throw new MidiImportError(
          'MIDI_TRACK_NOT_FOUND',
          'La piste percussive ne peut pas être utilisée comme mélodie.',
        );
      }
      const notes = convertTrackToNotes(midi, trackIndex, offsetSeconds);
      if (notes.length === 0) {
        throw new MidiImportError(
          'MIDI_NO_NOTES',
          'La piste MIDI sélectionnée ne contient aucune note exploitable avec cet offset.',
        );
      }
      return notes;
    },
  };
}

/** Lit un fichier .mid local et l'analyse sans l'envoyer sur le réseau. */
export async function parseMidiFile(file: File): Promise<ParsedMidiFile> {
  if (file.size > MAX_MIDI_BYTES) {
    throw new MidiImportError(
      'MIDI_TOO_LARGE',
      `Le fichier MIDI « ${file.name} » est trop volumineux. La taille maximale autorisée est de 2 Mo.`,
    );
  }
  if (file.size <= 0) {
    throw new MidiImportError(
      'MIDI_EMPTY',
      'Le fichier MIDI est vide : aucune mélodie à importer.',
    );
  }
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (error) {
    throw new MidiImportError(
      'MIDI_CORRUPTED',
      `Le fichier MIDI « ${file.name} » n'a pas pu être lu.`,
      { cause: error },
    );
  }
  return parseMidiData(buffer, file.name);
}

/** Remplace les notes cibles de la partition par celles du MIDI après validation. */
export function applyMidiNotesToChart(chart: Chart, notes: readonly TargetNote[]): Chart {
  if (notes.length === 0) {
    throw new MidiImportError(
      'MIDI_NO_NOTES',
      'La piste MIDI sélectionnée ne contient aucune note exploitable.',
    );
  }
  const result = validateChart({ ...chart, notes: [...notes] });
  if (!result.ok) {
    const details = result.errors
      .slice(0, 3)
      .map((issue) => issue.message)
      .join(' ; ');
    throw new MidiImportError(
      'MIDI_CHART_INVALID',
      `Les notes MIDI ne tiennent pas dans la partition : ${details} Ajustez l'offset MIDI ou la durée de la partition.`,
    );
  }
  return result.value;
}
