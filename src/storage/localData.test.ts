import { describe, expect, it, vi } from 'vitest';
import {
  clearLocalData,
  DEVICE_ID_STORAGE_KEY,
  ONBOARDING_STORAGE_KEY,
  preferencesKey,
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

describe('effacement des données locales annoncées (#40)', () => {
  it('supprime la base, les préférences, l’onboarding et l’identifiant d’appareil', async () => {
    const storage = new MemoryStorage();
    storage.setItem(DEVICE_ID_STORAGE_KEY, 'appareil-a');
    storage.setItem(preferencesKey('appareil-a'), '{"musicVolume":0.2}');
    storage.setItem(ONBOARDING_STORAGE_KEY, '{"done":true}');
    storage.setItem('autre.cle', 'conservée');
    const deleteDatabase = vi.fn(async () => undefined);
    const resetPreferencesFn = vi.fn(() => {
      storage.removeItem(preferencesKey('appareil-a'));
    });

    await clearLocalData({ storage, deleteDatabase, resetPreferencesFn });

    expect(deleteDatabase).toHaveBeenCalledTimes(1);
    expect(resetPreferencesFn).toHaveBeenCalledTimes(1);
    expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(DEVICE_ID_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(preferencesKey('appareil-a'))).toBeNull();
    expect(storage.getItem('autre.cle')).toBe('conservée');
  });

  it('propage l’échec de suppression de la base sans effacer le reste', async () => {
    const storage = new MemoryStorage();
    storage.setItem(ONBOARDING_STORAGE_KEY, '{"done":true}');
    const resetPreferencesFn = vi.fn();
    await expect(
      clearLocalData({
        storage,
        deleteDatabase: async () => {
          throw new Error('base bloquée');
        },
        resetPreferencesFn,
      }),
    ).rejects.toThrow('base bloquée');
    expect(resetPreferencesFn).not.toHaveBeenCalled();
    expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBe('{"done":true}');
  });
});
