import { PreferencesStorageError } from './errors';

export type OctaveShift = 'auto' | -12 | 0 | 12;

/** Préférences persistées localement, par appareil (navigateur). */
export interface Preferences {
  /** Identifiant du périphérique d'entrée audio choisi, ou null pour le micro par défaut. */
  inputDeviceId: string | null;
  /** Volume de la musique, de 0 à 1. */
  musicVolume: number;
  /** Sensibilité du micro, de 0 à 1. */
  micSensitivity: number;
  /** Décalage manuel de latence en millisecondes, de −400 à +400. */
  latencyOffsetMs: number;
  /** Décalage d'octave pour comparer la voix aux notes cibles. */
  octaveShift: OctaveShift;
  /** Tolérance de la zone « juste », en cents (5 à 50). */
  toleranceCents: number;
  /** Afficher la courbe F0 d'origine en filigrane quand elle existe. */
  showOriginalPitchCurve: boolean;
  /** Réduire les animations, indépendamment du réglage système. */
  reducedMotion: boolean;
  /** Renforcer les contrastes et les repères non colorés. */
  highContrast: boolean;
}

export const DEFAULT_PREFERENCES: Readonly<Preferences> = Object.freeze({
  inputDeviceId: null,
  musicVolume: 0.8,
  micSensitivity: 0.5,
  latencyOffsetMs: 0,
  octaveShift: 'auto',
  toleranceCents: 35,
  showOriginalPitchCurve: true,
  reducedMotion: false,
  highContrast: false,
});

export const DEVICE_ID_STORAGE_KEY = 'karascope.deviceId';
export const PREFERENCES_KEY_PREFIX = 'karascope.preferences.v1:';

export interface PreferencesOptions {
  /** Stockage à utiliser (par défaut `localStorage`). */
  storage?: Storage;
  /** Identifiant d'appareil explicite (par défaut celui stocké ou généré). */
  deviceId?: string;
}

function resolveStorage(storage?: Storage): Storage | null {
  try {
    const candidate = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    return candidate;
  } catch {
    return null;
  }
}

function cloneDefaults(): Preferences {
  return { ...DEFAULT_PREFERENCES };
}

function generateDeviceId(): string {
  const cryptoObject = globalThis.crypto;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    return cryptoObject.randomUUID();
  }
  return `device-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Retourne l'identifiant stable de l'appareil (navigateur), stocké dans localStorage.
 * Si le stockage est indisponible, un identifiant éphémère est retourné sans être persisté.
 */
export function getOrCreateDeviceId(storage?: Storage): string {
  const resolved = resolveStorage(storage);
  if (!resolved) return generateDeviceId();
  try {
    const existing = resolved.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length > 0) return existing;
    const created = generateDeviceId();
    resolved.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return generateDeviceId();
  }
}

export function preferencesKey(deviceId: string): string {
  return `${PREFERENCES_KEY_PREFIX}${deviceId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function inRange(value: unknown, min: number, max: number): value is number {
  return isFiniteNumber(value) && value >= min && value <= max;
}

/**
 * Nettoie des préférences inconnues : chaque champ absent, corrompu ou hors bornes
 * reprend sa valeur par défaut, sans jamais lever d'exception.
 */
export function sanitizePreferences(value: unknown): Preferences {
  const defaults = cloneDefaults();
  if (!isRecord(value)) return defaults;

  const trimmedDeviceId = typeof value.inputDeviceId === 'string' ? value.inputDeviceId.trim() : '';
  const inputDeviceId = trimmedDeviceId.length > 0 ? trimmedDeviceId : defaults.inputDeviceId;
  const octaveShift: OctaveShift =
    value.octaveShift === 'auto' ||
    value.octaveShift === -12 ||
    value.octaveShift === 0 ||
    value.octaveShift === 12
      ? value.octaveShift
      : defaults.octaveShift;

  return {
    inputDeviceId,
    musicVolume: inRange(value.musicVolume, 0, 1) ? value.musicVolume : defaults.musicVolume,
    micSensitivity: inRange(value.micSensitivity, 0, 1)
      ? value.micSensitivity
      : defaults.micSensitivity,
    latencyOffsetMs: inRange(value.latencyOffsetMs, -400, 400)
      ? value.latencyOffsetMs
      : defaults.latencyOffsetMs,
    octaveShift,
    toleranceCents: inRange(value.toleranceCents, 5, 50)
      ? value.toleranceCents
      : defaults.toleranceCents,
    showOriginalPitchCurve:
      typeof value.showOriginalPitchCurve === 'boolean'
        ? value.showOriginalPitchCurve
        : defaults.showOriginalPitchCurve,
    reducedMotion:
      typeof value.reducedMotion === 'boolean' ? value.reducedMotion : defaults.reducedMotion,
    highContrast:
      typeof value.highContrast === 'boolean' ? value.highContrast : defaults.highContrast,
  };
}

/**
 * Lit les préférences de l'appareil.
 * Stockage vide, JSON corrompu ou champs invalides → valeurs par défaut (jamais d'exception).
 */
export function loadPreferences(options: PreferencesOptions = {}): Preferences {
  const storage = resolveStorage(options.storage);
  if (!storage) return cloneDefaults();
  try {
    const deviceId = options.deviceId ?? getOrCreateDeviceId(storage);
    const raw = storage.getItem(preferencesKey(deviceId));
    if (raw === null) return cloneDefaults();
    return sanitizePreferences(JSON.parse(raw) as unknown);
  } catch {
    return cloneDefaults();
  }
}

/**
 * Enregistre les préférences de l'appareil après nettoyage.
 * Lève `PreferencesStorageError` si le stockage refuse l'écriture (quota, mode privé strict…).
 */
export function savePreferences(
  preferences: Preferences,
  options: PreferencesOptions = {},
): Preferences {
  const storage = resolveStorage(options.storage);
  if (!storage) {
    throw new PreferencesStorageError(
      'Les préférences ne peuvent pas être enregistrées : le stockage local du navigateur est indisponible.',
    );
  }
  const sanitized = sanitizePreferences(preferences);
  try {
    const deviceId = options.deviceId ?? getOrCreateDeviceId(storage);
    storage.setItem(preferencesKey(deviceId), JSON.stringify(sanitized));
  } catch (error) {
    throw new PreferencesStorageError(
      "Les préférences n'ont pas pu être enregistrées dans le stockage local du navigateur.",
      { cause: error },
    );
  }
  return sanitized;
}

/** Fusionne une modification partielle avec les préférences actuelles puis enregistre. */
export function updatePreferences(
  patch: Partial<Preferences>,
  options: PreferencesOptions = {},
): Preferences {
  const current = loadPreferences(options);
  return savePreferences({ ...current, ...patch }, options);
}

/** Efface les préférences de l'appareil (les valeurs par défaut s'appliqueront ensuite). */
export function resetPreferences(options: PreferencesOptions = {}): void {
  const storage = resolveStorage(options.storage);
  if (!storage) return;
  try {
    const deviceId = options.deviceId ?? getOrCreateDeviceId(storage);
    storage.removeItem(preferencesKey(deviceId));
  } catch (error) {
    throw new PreferencesStorageError(
      "Les préférences n'ont pas pu être réinitialisées dans le stockage local du navigateur.",
      { cause: error },
    );
  }
}
