/** Clé localStorage de l'état d'installation guidée (premier lancement). */
export const ONBOARDING_STORAGE_KEY = 'karascope.onboarding.v1';

/** Version du parcours : une version plus récente relance l'installation. */
export const ONBOARDING_VERSION = 1;

export interface OnboardingState {
  /** Indique que le parcours a été terminé ou passé. */
  onboardingDone: boolean;
  /** Version du parcours mémorisée. */
  version: number;
  /** Mémorise un refus d'accès au micro pour ne pas le redemander automatiquement. */
  micDenied: boolean;
}

export interface OnboardingOptions {
  storage?: Storage;
}

export const DEFAULT_ONBOARDING_STATE: OnboardingState = Object.freeze({
  onboardingDone: false,
  version: ONBOARDING_VERSION,
  micDenied: false,
});

function resolveStorage(options: OnboardingOptions = {}): Storage | null {
  if (options.storage) return options.storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function sanitizeOnboarding(value: unknown): OnboardingState {
  if (typeof value !== 'object' || value === null) return { ...DEFAULT_ONBOARDING_STATE };
  const record = value as Record<string, unknown>;
  return {
    onboardingDone: record.onboardingDone === true,
    version:
      typeof record.version === 'number' && Number.isFinite(record.version)
        ? Math.trunc(record.version)
        : 0,
    micDenied: record.micDenied === true,
  };
}

/** Lit l'état d'onboarding du stockage local, avec valeurs par défaut sûres. */
export function loadOnboardingState(options: OnboardingOptions = {}): OnboardingState {
  const storage = resolveStorage(options);
  if (!storage) return { ...DEFAULT_ONBOARDING_STATE };
  try {
    const raw = storage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ONBOARDING_STATE };
    return sanitizeOnboarding(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_ONBOARDING_STATE };
  }
}

function persistOnboardingState(state: OnboardingState, options: OnboardingOptions = {}): void {
  const storage = resolveStorage(options);
  if (!storage) return;
  try {
    storage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Un stockage local saturé ou bloqué ne doit pas empêcher de continuer vers la bibliothèque.
  }
}

/** Vrai si le parcours a été terminé (ou passé) pour la version courante. */
export function isOnboardingDone(options: OnboardingOptions = {}): boolean {
  const state = loadOnboardingState(options);
  return state.onboardingDone && state.version === ONBOARDING_VERSION;
}

/** Marque le parcours comme terminé ou passé, en conservant le refus micro mémorisé. */
export function completeOnboarding(options: OnboardingOptions = {}): OnboardingState {
  const current = loadOnboardingState(options);
  const next: OnboardingState = {
    ...current,
    onboardingDone: true,
    version: ONBOARDING_VERSION,
  };
  persistOnboardingState(next, options);
  return next;
}

/** Mémorise un refus du micro pour ne pas redemander l'autorisation à chaque lancement. */
export function markOnboardingMicDenied(
  denied = true,
  options: OnboardingOptions = {},
): OnboardingState {
  const current = loadOnboardingState(options);
  const next: OnboardingState = { ...current, micDenied: denied };
  persistOnboardingState(next, options);
  return next;
}

/** Réinitialise l'état d'onboarding (tests, nouvel appareil). */
export function resetOnboarding(options: OnboardingOptions = {}): void {
  const storage = resolveStorage(options);
  if (!storage) return;
  try {
    storage.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    // Rien à réinitialiser si le stockage est indisponible.
  }
}
