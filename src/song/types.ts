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

/** Une syllabe alignée sur une ou plusieurs notes consécutives de la partition. */
export interface AlignmentSyllable {
  /** Texte exact de la syllabe (accents, apostrophes et ponctuation attachée). */
  text: string;
  /** Début de la syllabe en secondes flottantes. */
  start: number;
  /** Fin de la syllabe, strictement postérieure au début, en secondes. */
  end: number;
  /** Index des notes cibles couvertes, uniques et consécutifs (vide si aucune note fiable). */
  noteIndices: number[];
  /** Vrai si la syllabe est tenue sur plusieurs notes (mélisme). */
  melisma: boolean;
  /** Confiance de l’alignement entre 0 et 1. */
  confidence: number;
  /** Offset de début dans le texte de la ligne alignée (optionnel, fourni avec `textEnd`). */
  textStart?: number;
  /** Offset de fin exclusif dans le texte de la ligne alignée (optionnel, fourni avec `textStart`). */
  textEnd?: number;
}

/** Ligne de paroles alignée : fenêtre temporelle et syllabes ordonnées. */
export interface AlignmentLine {
  /** Index de la ligne référencée dans `chart.lyrics`. */
  lyricIndex: number;
  /** Texte de la ligne alignée, identique à `chart.lyrics[lyricIndex].text`. */
  text: string;
  /** Début de la fenêtre alignée, en secondes. */
  start: number;
  /** Fin optionnelle de la fenêtre alignée, en secondes. */
  end?: number;
  /** Syllabes ordonnées par début croissant, sans chevauchement incompatible. */
  syllables: AlignmentSyllable[];
}

/** Alignement syllabique optionnel stocké avec la partition (rétrocompatible schéma 1). */
export interface Alignment {
  /** Version du sous-schéma d’alignement (actuellement 1). */
  version: 1;
  /** Moteur d’alignement utilisé (par exemple `deterministic-dp-v1`). */
  engine: string;
  /** Backend demandé ou réellement utilisé (par exemple `deterministic` ou `local-ai`). */
  backend?: string;
  /** Vrai lorsque le moteur déterministe a remplacé un backend IA indisponible. */
  fallback?: boolean;
  /** Raison lisible du repli, absente si aucun repli. */
  fallbackReason?: string;
  /** Lignes alignées, référençant les lignes de `lyrics` par index croissant. */
  lines: AlignmentLine[];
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
  /** Alignement syllabique optionnel des paroles sur les notes. */
  alignment?: Alignment;
}

/**
 * Origine de la partition et des playbacks (#81).
 * - `separated` : stems voix et instrumental réellement fournis/séparés ;
 * - `fallback` : repli explicite sur le mix (aucune séparation neuronale prétendue) ;
 * - `mix` : chanson historique sans information de séparation.
 */
export type SeparationStatus = 'separated' | 'fallback' | 'mix';

/** Métadonnées de séparation voix / instrumental stockées avec la chanson. */
export interface SongSeparation {
  status: SeparationStatus;
  /** Moteur ayant produit les stems (ex. `demucs`, `simulated`, `imported`, `mix`). */
  engine?: string;
  /** Message français lisible décrivant le repli éventuel. */
  fallbackReason?: string;
  /** Origine de l'instrumental joué en session. */
  instrumentalSource?:
    'sum-accompaniment' | 'no_vocals' | 'imported' | 'complementary-filter' | 'source';
}

/** Chanson prête à être enregistrée : partition + audio + paroles éventuelles. */
export interface SongDraft {
  chart: Chart;
  /** Audio de lecture : instrumental s'il est fourni, sinon le mix importé. */
  audio: Blob;
  audioFileName: string;
  /** Stem voix isolé utilisé pour générer la partition et suivre les paroles (optionnel). */
  vocal?: Blob;
  vocalFileName?: string;
  /** Stem instrumental utilisé pour la lecture en session (optionnel). */
  instrumental?: Blob;
  instrumentalFileName?: string;
  /** Statut de séparation voix/instrumental, affiché honnêtement dans l'interface. */
  separation?: SongSeparation;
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
  /** Vrai si un stem voix isolé est stocké. */
  hasVocal?: boolean;
  /** Taille du stem voix stocké, en octets. */
  vocalSize?: number;
  /** Vrai si un stem instrumental distinct est stocké (lecture en session). */
  hasInstrumental?: boolean;
  /** Taille du stem instrumental stocké, en octets. */
  instrumentalSize?: number;
  /** Statut de séparation voix/instrumental. */
  separation?: SongSeparation;
  createdAt: string;
  updatedAt: string;
}

/** Champs modifiables d'une chanson existante. `lrcText: null` efface les paroles. */
export interface SongPatch {
  chart?: Chart;
  audio?: Blob;
  audioFileName?: string;
  /** `null` retire le stem voix ; `undefined` le conserve. */
  vocal?: Blob | null;
  vocalFileName?: string;
  /** `null` retire le stem instrumental ; `undefined` le conserve. */
  instrumental?: Blob | null;
  instrumentalFileName?: string;
  separation?: SongSeparation;
  lrcText?: string | null;
  lyricsLines?: LyricsLine[] | null;
}
