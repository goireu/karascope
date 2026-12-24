import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  DEVICE_ID_STORAGE_KEY,
  getOrCreateDeviceId,
  loadPreferences,
  PREFERENCES_KEY_PREFIX,
  preferencesKey,
  PreferencesStorageError,
  resetPreferences,
  sanitizePreferences,
  savePreferences,
  subscribePreferences,
  updatePreferences,
  type Preferences,
} from './index';

class MemoryStorage implements Storage {
  private readonly entries = new Map<string, string>();

  get length(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.entries.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.entries.delete(key);
  }

  setItem(key: string, value: string): void {
    this.entries.set(key, String(value));
  }
}

class FailingStorage extends MemoryStorage {
  override setItem(): void {
    throw new DOMException('Quota dépassé', 'QuotaExceededError');
  }
}

beforeEach(() => {
  localStorage.clear();
});

describe('préférences — valeurs par défaut et nettoyage', () => {
  it('retourne les valeurs par défaut quand localStorage est vide', () => {
    const preferences = loadPreferences();
    expect(preferences).toEqual(DEFAULT_PREFERENCES);
    expect(preferences).not.toBe(DEFAULT_PREFERENCES);
    expect(preferences).toMatchObject({
      inputDeviceId: null,
      musicVolume: 0.8,
      micSensitivity: 0.5,
      latencyOffsetMs: 0,
      octaveShift: 'auto',
      toleranceCents: 35,
      showOriginalPitchCurve: true,
      showScore: true,
      reducedMotion: false,
      highContrast: false,
    });
  });

  it('conserve showScore à false et retombe sur true si la valeur est absente ou invalide', () => {
    expect(DEFAULT_PREFERENCES.showScore).toBe(true);
    expect(sanitizePreferences({ ...DEFAULT_PREFERENCES, showScore: false }).showScore).toBe(false);
    expect(sanitizePreferences({ ...DEFAULT_PREFERENCES, showScore: 'non' }).showScore).toBe(true);
    expect(sanitizePreferences({ ...DEFAULT_PREFERENCES, showScore: 0 }).showScore).toBe(true);
    const withoutField: Record<string, unknown> = { ...DEFAULT_PREFERENCES };
    delete withoutField.showScore;
    expect(sanitizePreferences(withoutField).showScore).toBe(true);
  });

  it('retourne les valeurs par défaut quand le JSON stocké est corrompu', () => {
    const deviceId = getOrCreateDeviceId();
    localStorage.setItem(preferencesKey(deviceId), '{ ceci n’est pas du JSON');
    expect(() => loadPreferences()).not.toThrow();
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);

    localStorage.setItem(preferencesKey(deviceId), '"une chaîne"');
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);

    localStorage.setItem(preferencesKey(deviceId), 'null');
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  it('nettoie champ par champ sans rejeter toute la structure', () => {
    const sanitized = sanitizePreferences({
      inputDeviceId: '  micro-usb  ',
      musicVolume: 2,
      micSensitivity: 0.25,
      latencyOffsetMs: -500,
      octaveShift: -12,
      toleranceCents: 10,
      showOriginalPitchCurve: 'oui',
      showScore: false,
      reducedMotion: true,
      highContrast: 1,
      champInconnu: 'ignoré',
    });
    expect(sanitized).toEqual({
      inputDeviceId: 'micro-usb',
      musicVolume: DEFAULT_PREFERENCES.musicVolume,
      micSensitivity: 0.25,
      latencyOffsetMs: DEFAULT_PREFERENCES.latencyOffsetMs,
      octaveShift: -12,
      toleranceCents: 10,
      showOriginalPitchCurve: DEFAULT_PREFERENCES.showOriginalPitchCurve,
      showScore: false,
      reducedMotion: true,
      highContrast: DEFAULT_PREFERENCES.highContrast,
    });
  });

  it('applique les bornes de chaque champ numérique', () => {
    const base = { ...DEFAULT_PREFERENCES };
    expect(sanitizePreferences({ ...base, musicVolume: 0, micSensitivity: 1 })).toMatchObject({
      musicVolume: 0,
      micSensitivity: 1,
    });
    expect(
      sanitizePreferences({
        ...base,
        latencyOffsetMs: 400,
        toleranceCents: 50,
        octaveShift: 12,
      }),
    ).toMatchObject({ latencyOffsetMs: 400, toleranceCents: 50, octaveShift: 12 });
    expect(sanitizePreferences({ ...base, toleranceCents: 10 })).toMatchObject({
      toleranceCents: 10,
    });
    expect(sanitizePreferences({ ...base, latencyOffsetMs: 401 })).toMatchObject({
      latencyOffsetMs: 0,
    });
    expect(sanitizePreferences({ ...base, toleranceCents: 9 })).toMatchObject({
      toleranceCents: 35,
    });
    expect(sanitizePreferences({ ...base, toleranceCents: 51 })).toMatchObject({
      toleranceCents: 35,
    });
    expect(sanitizePreferences({ ...base, octaveShift: 3 })).toMatchObject({ octaveShift: 'auto' });
    expect(sanitizePreferences({ ...base, musicVolume: Number.NaN })).toMatchObject({
      musicVolume: 0.8,
    });
    expect(sanitizePreferences({ ...base, inputDeviceId: '   ' })).toMatchObject({
      inputDeviceId: null,
    });
  });

  it('ignore les valeurs qui ne sont pas un objet', () => {
    expect(sanitizePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(sanitizePreferences([])).toEqual(DEFAULT_PREFERENCES);
    expect(sanitizePreferences(42)).toEqual(DEFAULT_PREFERENCES);
    expect(sanitizePreferences('texte')).toEqual(DEFAULT_PREFERENCES);
  });
});

describe('préférences — persistance par appareil', () => {
  it('enregistre puis relit les préférences avec l’identifiant d’appareil généré', () => {
    const storage = new MemoryStorage();
    const preferences: Preferences = {
      ...DEFAULT_PREFERENCES,
      inputDeviceId: 'micro-1',
      musicVolume: 0.55,
      latencyOffsetMs: 80,
      octaveShift: 12,
      showScore: false,
      reducedMotion: true,
    };
    const saved = savePreferences(preferences, { storage });
    expect(saved).toEqual(preferences);

    const deviceId = getOrCreateDeviceId(storage);
    expect(deviceId.length).toBeGreaterThan(0);
    expect(storage.getItem(DEVICE_ID_STORAGE_KEY)).toBe(deviceId);
    expect(storage.getItem(preferencesKey(deviceId))).not.toBeNull();
    expect(storage.getItem(`${PREFERENCES_KEY_PREFIX}${deviceId}`)).not.toBeNull();
    expect(getOrCreateDeviceId(storage)).toBe(deviceId);
    expect(loadPreferences({ storage })).toEqual(preferences);
  });

  it('isole les préférences par appareil dans un même stockage', () => {
    const storage = new MemoryStorage();
    savePreferences(
      { ...DEFAULT_PREFERENCES, musicVolume: 0.2 },
      { storage, deviceId: 'appareil-a' },
    );
    savePreferences(
      { ...DEFAULT_PREFERENCES, musicVolume: 0.9 },
      { storage, deviceId: 'appareil-b' },
    );

    expect(loadPreferences({ storage, deviceId: 'appareil-a' }).musicVolume).toBe(0.2);
    expect(loadPreferences({ storage, deviceId: 'appareil-b' }).musicVolume).toBe(0.9);
    expect(loadPreferences({ storage, deviceId: 'appareil-inconnu' })).toEqual(DEFAULT_PREFERENCES);
    expect(preferencesKey('appareil-a')).toBe(`${PREFERENCES_KEY_PREFIX}appareil-a`);
  });

  it('fusionne une modification partielle et réinitialise les préférences', () => {
    const storage = new MemoryStorage();
    const options = { storage, deviceId: 'appareil-a' };

    const updated = updatePreferences({ toleranceCents: 20, highContrast: true }, options);
    expect(updated).toMatchObject({
      toleranceCents: 20,
      highContrast: true,
      musicVolume: DEFAULT_PREFERENCES.musicVolume,
    });
    expect(loadPreferences(options)).toEqual(updated);

    resetPreferences(options);
    expect(storage.getItem(preferencesKey('appareil-a'))).toBeNull();
    expect(loadPreferences(options)).toEqual(DEFAULT_PREFERENCES);
  });

  it('nettoie aussi les valeurs lors de l’enregistrement', () => {
    const storage = new MemoryStorage();
    const saved = savePreferences(
      { ...DEFAULT_PREFERENCES, musicVolume: 3, toleranceCents: 1 },
      { storage, deviceId: 'appareil-a' },
    );
    expect(saved.musicVolume).toBe(DEFAULT_PREFERENCES.musicVolume);
    expect(saved.toleranceCents).toBe(DEFAULT_PREFERENCES.toleranceCents);
    expect(loadPreferences({ storage, deviceId: 'appareil-a' })).toEqual(saved);
  });

  it('lève une erreur typée quand le stockage refuse l’écriture', () => {
    const storage = new FailingStorage();
    expect(() => savePreferences(DEFAULT_PREFERENCES, { storage, deviceId: 'appareil-a' })).toThrow(
      PreferencesStorageError,
    );
    try {
      savePreferences(DEFAULT_PREFERENCES, { storage, deviceId: 'appareil-a' });
      expect.unreachable('L’écriture aurait dû échouer.');
    } catch (error) {
      expect(error).toMatchObject({
        name: 'PreferencesStorageError',
        code: 'PREFERENCES_UNAVAILABLE',
      });
      expect((error as Error).message).toMatch(/préférences n'ont pas pu être enregistrées/);
    }
  });

  it('gère un identifiant d’appareil stocké mais vide', () => {
    const storage = new MemoryStorage();
    storage.setItem(DEVICE_ID_STORAGE_KEY, '   ');
    const deviceId = getOrCreateDeviceId(storage);
    expect(deviceId.trim().length).toBeGreaterThan(0);
    expect(storage.getItem(DEVICE_ID_STORAGE_KEY)).toBe(deviceId);
  });
});

describe('préférences — notifications de changement', () => {
  it('notifie les abonnés à l’enregistrement et à la réinitialisation puis se désabonne', () => {
    const storage = new MemoryStorage();
    const options = { storage, deviceId: 'appareil-a' };
    const received: Preferences[] = [];
    const unsubscribe = subscribePreferences((preferences) => received.push(preferences));

    const updated = updatePreferences({ musicVolume: 0.35, highContrast: true }, options);
    expect(received).toEqual([updated]);
    // L'instantané reçu est une copie défensive.
    expect(received[0]).not.toBe(updated);

    resetPreferences(options);
    expect(received).toHaveLength(2);
    expect(received[1]).toEqual(DEFAULT_PREFERENCES);

    unsubscribe();
    updatePreferences({ musicVolume: 0.5 }, options);
    expect(received).toHaveLength(2);
  });
});
