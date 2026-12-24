export {
  InvalidSongDataError,
  isConstraintError,
  isQuotaExceededError,
  KarascopeStorageError,
  mapStorageError,
  PreferencesStorageError,
  SongAlreadyExistsError,
  SongNotFoundError,
  StorageCorruptionError,
  StorageQuotaError,
  StorageUnavailableError,
} from './errors';
export type { StorageErrorCode } from './errors';
export {
  DATABASE_NAME,
  DATABASE_VERSION,
  deleteKarascopeDatabase,
  openSongStorage,
  SONG_FILES_STORE,
  SONGS_STORE,
} from './songStorage';
export type { OrphanSongFile, SongStorage, SongStorageOptions } from './songStorage';
export {
  DEFAULT_PREFERENCES,
  DEVICE_ID_STORAGE_KEY,
  getOrCreateDeviceId,
  loadPreferences,
  notifyPreferencesChanged,
  PREFERENCES_KEY_PREFIX,
  preferencesKey,
  resetPreferences,
  sanitizePreferences,
  savePreferences,
  subscribePreferences,
  updatePreferences,
} from './preferences';
export type {
  OctaveShift,
  Preferences,
  PreferencesListener,
  PreferencesOptions,
} from './preferences';
export { clearLocalData } from './localData';
export type { ClearLocalDataOptions } from './localData';
export {
  completeOnboarding,
  DEFAULT_ONBOARDING_STATE,
  isOnboardingDone,
  loadOnboardingState,
  markOnboardingMicDenied,
  ONBOARDING_STORAGE_KEY,
  ONBOARDING_VERSION,
  resetOnboarding,
} from './onboarding';
export type { OnboardingOptions, OnboardingState } from './onboarding';
