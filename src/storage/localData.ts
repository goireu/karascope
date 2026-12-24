import { deleteKarascopeDatabase } from './songStorage';
import { DEVICE_ID_STORAGE_KEY, resetPreferences } from './preferences';

/** Clé localStorage de l'état d'onboarding (version du parcours). */
export const ONBOARDING_STORAGE_KEY = 'karascope.onboarding.v1';

export interface ClearLocalDataOptions {
  /** Suppression IndexedDB remplaçable dans les tests. */
  deleteDatabase?: () => Promise<void>;
  /** Réinitialisation des préférences remplaçable dans les tests. */
  resetPreferencesFn?: () => void;
  /** Stockage local remplaçable dans les tests. */
  storage?: Storage;
}

/**
 * Efface uniquement les données annoncées : chansons et blobs IndexedDB
 * (démo stockée incluse), préférences de l'appareil et état d'onboarding.
 * Ne touche ni aux fichiers de l'utilisateur ni au cache de l'application.
 */
export async function clearLocalData(options: ClearLocalDataOptions = {}): Promise<void> {
  const deleteDatabase = options.deleteDatabase ?? (() => deleteKarascopeDatabase());
  const resetPrefs =
    options.resetPreferencesFn ?? (() => resetPreferences({ storage: options.storage }));
  await deleteDatabase();
  resetPrefs();
  let storage: Storage | null;
  try {
    storage = options.storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  } catch {
    return;
  }
  if (!storage) return;
  try {
    storage.removeItem(ONBOARDING_STORAGE_KEY);
    storage.removeItem(DEVICE_ID_STORAGE_KEY);
  } catch {
    // Le stockage local peut être indisponible après suppression.
  }
}
