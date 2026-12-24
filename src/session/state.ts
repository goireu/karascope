export type SessionStatus =
  'loading' | 'ready' | 'countdown' | 'playing' | 'paused' | 'ended' | 'error';

export interface SessionState {
  status: SessionStatus;
  /** Message français de l’erreur bloquante courante, ou null. */
  error: string | null;
  /** Valeur affichée du compte à rebours (3, 2, 1), ou null hors compte à rebours. */
  countdown: number | null;
}

export type SessionAction =
  | { type: 'load-start' }
  | { type: 'load-success' }
  | { type: 'load-error'; message: string }
  | { type: 'start-countdown'; count?: number }
  | { type: 'countdown-tick'; value: number }
  | { type: 'countdown-end' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'seek' }
  | { type: 'ended' }
  | { type: 'reset' }
  | { type: 'fail'; message: string }
  | { type: 'retry' };

export const INITIAL_SESSION_STATE: Readonly<SessionState> = Object.freeze({
  status: 'loading',
  error: null,
  countdown: null,
});

function safeCountdown(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

/**
 * Réducteur pur de la session de chant.
 * Les transitions normales sont : loading → ready → countdown → playing ⇄ paused → ended,
 * avec un retour à ready uniquement via `reset` depuis `ended` (Rejouer exige une réinitialisation).
 */
export function reduceSessionState(
  state: Readonly<SessionState>,
  action: SessionAction,
): SessionState {
  switch (action.type) {
    case 'load-start':
      return { status: 'loading', error: null, countdown: null };
    case 'load-success':
      return state.status === 'loading' || state.status === 'error'
        ? { status: 'ready', error: null, countdown: null }
        : state;
    case 'load-error':
      return { status: 'error', error: action.message, countdown: null };
    case 'retry':
      return { status: 'loading', error: null, countdown: null };
    case 'start-countdown':
      if (state.status !== 'ready') return state;
      return {
        status: 'countdown',
        error: null,
        countdown: safeCountdown(action.count, 3),
      };
    case 'countdown-tick':
      if (state.status !== 'countdown') return state;
      return { ...state, countdown: Math.max(1, Math.floor(action.value)) };
    case 'countdown-end':
      if (state.status !== 'countdown') return state;
      return { status: 'playing', error: null, countdown: null };
    case 'pause':
      if (state.status !== 'playing' && state.status !== 'countdown') return state;
      return { status: 'paused', error: null, countdown: null };
    case 'resume':
      if (state.status !== 'paused') return state;
      return { status: 'playing', error: null, countdown: null };
    case 'seek':
      // La position est détenue par le transport ; le déplacement ne change pas l’état courant.
      return state;
    case 'ended':
      if (state.status !== 'playing') return state;
      return { status: 'ended', error: null, countdown: null };
    case 'reset':
      if (state.status !== 'ended' && state.status !== 'paused' && state.status !== 'error') {
        return state;
      }
      return { status: 'ready', error: null, countdown: null };
    case 'fail':
      return { status: 'error', error: action.message, countdown: null };
    default:
      return state;
  }
}

/** Vrai si l’état autorise la lecture (pour activer les boutons de transport). */
export function canPlayFromState(status: SessionStatus): boolean {
  return status === 'countdown' || status === 'playing';
}

/** Vrai si la session peut être mise en pause. */
export function canPauseFromState(status: SessionStatus): boolean {
  return status === 'playing' || status === 'countdown';
}

/** Libellé français accessible d’un état de session. */
export function sessionStatusLabel(status: SessionStatus): string {
  switch (status) {
    case 'loading':
      return 'Chargement de la chanson…';
    case 'ready':
      return 'Prêt à chanter';
    case 'countdown':
      return 'Compte à rebours';
    case 'playing':
      return 'Lecture en cours';
    case 'paused':
      return 'En pause';
    case 'ended':
      return 'Chanson terminée';
    case 'error':
      return 'Erreur de session';
  }
}
