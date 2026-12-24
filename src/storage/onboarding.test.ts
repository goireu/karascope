import { beforeEach, describe, expect, it } from 'vitest';
import {
  completeOnboarding,
  DEFAULT_ONBOARDING_STATE,
  isOnboardingDone,
  loadOnboardingState,
  markOnboardingMicDenied,
  ONBOARDING_STORAGE_KEY,
  ONBOARDING_VERSION,
  resetOnboarding,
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

beforeEach(() => {
  window.localStorage.clear();
});

describe('onboarding — persistance et version (#41)', () => {
  it('démarre non terminé avec les valeurs par défaut', () => {
    expect(loadOnboardingState()).toEqual(DEFAULT_ONBOARDING_STATE);
    expect(isOnboardingDone()).toBe(false);
  });

  it('mémorise la fin du parcours et sa version dans localStorage', () => {
    const storage = new MemoryStorage();
    completeOnboarding({ storage });
    const raw = storage.getItem(ONBOARDING_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '{}')).toMatchObject({
      onboardingDone: true,
      version: ONBOARDING_VERSION,
      micDenied: false,
    });
    expect(isOnboardingDone({ storage })).toBe(true);

    // Une ancienne version du parcours est considérée comme à refaire.
    storage.setItem(
      ONBOARDING_STORAGE_KEY,
      JSON.stringify({ onboardingDone: true, version: ONBOARDING_VERSION - 1, micDenied: false }),
    );
    expect(isOnboardingDone({ storage })).toBe(false);
  });

  it('conserve le refus micro mémorisé après la fin du parcours', () => {
    const storage = new MemoryStorage();
    markOnboardingMicDenied(true, { storage });
    completeOnboarding({ storage });
    expect(loadOnboardingState({ storage })).toMatchObject({
      onboardingDone: true,
      version: ONBOARDING_VERSION,
      micDenied: true,
    });
    markOnboardingMicDenied(false, { storage });
    expect(loadOnboardingState({ storage }).micDenied).toBe(false);
  });

  it('tolère un contenu corrompu, un stockage en échec et la réinitialisation', () => {
    const storage = new MemoryStorage();
    storage.setItem(ONBOARDING_STORAGE_KEY, 'pas-du-json');
    expect(loadOnboardingState({ storage })).toEqual(DEFAULT_ONBOARDING_STATE);
    storage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ onboardingDone: 'oui' }));
    expect(loadOnboardingState({ storage })).toMatchObject({
      onboardingDone: false,
      version: 0,
      micDenied: false,
    });

    const failing = new MemoryStorage();
    failing.setItem = () => {
      throw new DOMException('Quota dépassé', 'QuotaExceededError');
    };
    expect(() => completeOnboarding({ storage: failing })).not.toThrow();
    expect(isOnboardingDone({ storage: failing })).toBe(false);

    completeOnboarding({ storage });
    resetOnboarding({ storage });
    expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBeNull();
    expect(isOnboardingDone({ storage })).toBe(false);
  });
});
