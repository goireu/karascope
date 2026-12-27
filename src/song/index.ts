export { CHART_SCHEMA_VERSION } from './types';
export type {
  Alignment,
  AlignmentLine,
  AlignmentSyllable,
  Chart,
  LyricsLine,
  LyricWord,
  PitchPoint,
  Song,
  SongDraft,
  SongPatch,
  SongSeparation,
  SongSummary,
  SeparationStatus,
  TargetNote,
} from './types';
export {
  assertValidChart,
  ChartValidationError,
  formatFieldPath,
  validateChart,
} from './validation';
export type { ValidationIssue, ValidationResult } from './validation';
export { LrcParseError, parseLrc } from './lrc';
export type { LrcMetadata, ParsedLrc } from './lrc';
export { SrtParseError, parseSrt, srtLinesToLrc } from './srt';
export type { ParsedSrt } from './srt';
export {
  decodeHtmlEntities,
  filterLyricsLines,
  filterLyricsText,
  filterLyricsTextLines,
  stripLyricsStyleTags,
} from './lyricsFilter';
export {
  createDemoSongDraft,
  demoAssetUrl,
  DEMO_AUDIO_FILE,
  DEMO_CHART_FILE,
  DEMO_DIRECTORY,
  DEMO_LRC_FILE,
  DEMO_SONG_ARTIST,
  DEMO_SONG_DURATION,
  DEMO_SONG_FILE_NAME,
  DEMO_SONG_ID,
  DEMO_SONG_TITLE,
  isDemoSongId,
  fetchDemoSongDraft,
} from './demo';
export type { DemoSourceAssets } from './demo';
