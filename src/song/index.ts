export { CHART_SCHEMA_VERSION } from './types';
export type {
  Chart,
  LyricsLine,
  LyricWord,
  PitchPoint,
  Song,
  SongDraft,
  SongPatch,
  SongSummary,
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
export {
  createDemoSongDraft,
  demoAssetUrl,
  DEMO_AUDIO_FILE,
  DEMO_CHART_FILE,
  DEMO_DIRECTORY,
  DEMO_LRC_FILE,
  DEMO_SONG_ID,
  fetchDemoSongDraft,
} from './demo';
export type { DemoSourceAssets } from './demo';
