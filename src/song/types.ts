export const CHART_SCHEMA_VERSION = 1 as const;

/** Un mot (ou groupe de mots) horodaté dans une ligne de paroles. */
export interface LyricWord {
  /** Début du mot, en secondes flottantes depuis le début de l'audio. */
  start: number;
  /** Fin optionnelle du mot, en secondes. */
  end?: number;
  text: string;
}

/** Une ligne de paroles affichée pendant la chanson. */
export interface LyricsLine {
  /** Début de la ligne, en secondes flottantes. */
  start: number;
  /** Fin optionnelle de la ligne, en secondes. */
  end?: number;
  text: string;
  /** Mots horodatés (LRC enrichi ou saisie manuelle). */
  words?: LyricWord[];
}

/** Une note de la mélodie cible. */
export interface TargetNote {
  /** Début de la note, en secondes flottantes. */
  start: number;
  /** Fin de la note, strictement postérieure au début, en secondes. */
  end: number;
  /** Hauteur MIDI entière, de 0 à 127 (60 = Do4, 69 = La4 = 440 Hz). */
  midi: number;
  /** Confiance optionnelle de la note extraite, entre 0 et 1 (ignorée à la lecture). */
  confidence?: number;
}

/** Un point de la courbe de fréquence fondamentale d'origine. */
export interface PitchPoint {
  /** Instant du point, en secondes flottantes. */
  t: number;
  /** Fréquence fondamentale en hertz, strictement positive. */
  hz: number;
  /** Confiance optionnelle entre 0 et 1. */
  confidence?: number;
}

/**
 * Contenu de `chart.json` : le contrat partagé entre le stockage, le moteur
 * audio, le couloir de hauteur, l'import et l'extraction.
 * Tous les temps sont des secondes flottantes, jamais des millisecondes.
 */
export interface Chart {
  schemaVersion: typeof CHART_SCHEMA_VERSION;
  id: string;
  title: string;
  artist?: string;
  /** Durée totale de l'audio en secondes, strictement positive. */
  duration: number;
  credits?: string;
  lyrics?: LyricsLine[];
  notes: TargetNote[];
  pitchCurve?: PitchPoint[];
}

/** Chanson prête à être enregistrée : partition + audio + paroles éventuelles. */
export interface SongDraft {
  chart: Chart;
  audio: Blob;
  audioFileName: string;
  lrcText?: string;
  /**
   * Lignes de paroles déjà analysées et filtrées (par exemple un import SRT
   * dont les fins de cue ne tiennent pas dans le format LRC).
   */
  lyricsLines?: LyricsLine[];
}

/** Chanson persistée dans le stockage local, telle que manipulée par l'application. */
export interface Song extends SongDraft {
  id: string;
  title: string;
  artist?: string;
  duration: number;
  audioMimeType: string;
  audioSize: number;
  createdAt: string;
  updatedAt: string;
}

/** Vue légère d'une chanson pour les listes, sans le Blob audio. */
export interface SongSummary {
  id: string;
  title: string;
  artist?: string;
  duration: number;
  hasLrc: boolean;
  audioFileName: string;
  audioMimeType: string;
  audioSize: number;
  createdAt: string;
  updatedAt: string;
}

/** Champs modifiables d'une chanson existante. `lrcText: null` efface les paroles. */
export interface SongPatch {
  chart?: Chart;
  audio?: Blob;
  audioFileName?: string;
  lrcText?: string | null;
  lyricsLines?: LyricsLine[] | null;
}
