/**
 * Helpers Web Audio communs : détection du constructeur (y compris le préfixe
 * `webkitAudioContext` de Safari) et reprise d'un contexte suspendu ou interrompu.
 * Aucune détection d'agent utilisateur : seules les API disponibles sont testées.
 */

export type AudioContextConstructor = new () => AudioContext;

export interface AudioContextGlobalLike {
  AudioContext?: unknown;
  webkitAudioContext?: unknown;
}

export interface ResumableAudioContext {
  readonly state?: string;
  resume?(): Promise<void>;
}

/** Retourne le constructeur AudioContext disponible, avec repli sur `webkitAudioContext`. */
export function getAudioContextConstructor(
  scope: AudioContextGlobalLike = globalThis as unknown as AudioContextGlobalLike,
): AudioContextConstructor | null {
  const candidate =
    (typeof scope.AudioContext === 'function' ? scope.AudioContext : null) ??
    (typeof scope.webkitAudioContext === 'function' ? scope.webkitAudioContext : null);
  return candidate ? (candidate as AudioContextConstructor) : null;
}

/** États pour lesquels Safari et les navigateurs mobiles exigent une reprise explicite. */
export function isAudioContextSuspended(state: string | undefined): boolean {
  return state === 'suspended' || state === 'interrupted';
}

/**
 * Tente de reprendre un AudioContext suspendu ou interrompu (Safari iOS utilise
 * notamment `interrupted`). Retourne `true` si le contexte est déjà actif ou si la
 * reprise a abouti, `false` si elle échoue ou n'est pas disponible — sans jamais lever.
 */
export async function resumeAudioContext(
  context: ResumableAudioContext | null | undefined,
): Promise<boolean> {
  if (!context) return false;
  if (!isAudioContextSuspended(context.state)) return true;
  if (typeof context.resume !== 'function') return false;
  try {
    await context.resume();
    return true;
  } catch {
    return false;
  }
}

/** Crée un AudioContext en repli sur `webkitAudioContext`, ou `null` si absent. */
export function createAudioContext(
  scope: AudioContextGlobalLike = globalThis as unknown as AudioContextGlobalLike,
): AudioContext | null {
  const Constructor = getAudioContextConstructor(scope);
  if (!Constructor) return null;
  try {
    return new Constructor();
  } catch {
    return null;
  }
}
