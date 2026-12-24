import { describe, expect, it } from 'vitest';
import {
  INITIAL_SESSION_STATE,
  canPauseFromState,
  canPlayFromState,
  reduceSessionState,
  sessionStatusLabel,
  type SessionState,
  type SessionStatus,
} from './state';

function run(actions: Parameters<typeof reduceSessionState>[1][]): SessionState {
  return actions.reduce(reduceSessionState, INITIAL_SESSION_STATE);
}

describe('machine à états de la session', () => {
  it('suit le cycle normal loading → ready → countdown → playing → paused → playing → ended → ready', () => {
    let state = reduceSessionState(INITIAL_SESSION_STATE, { type: 'load-success' });
    expect(state).toEqual({ status: 'ready', error: null, countdown: null });

    state = reduceSessionState(state, { type: 'start-countdown', count: 3 });
    expect(state).toEqual({ status: 'countdown', error: null, countdown: 3 });

    state = reduceSessionState(state, { type: 'countdown-tick', value: 2 });
    expect(state.countdown).toBe(2);
    state = reduceSessionState(state, { type: 'countdown-tick', value: 1 });
    expect(state.countdown).toBe(1);
    state = reduceSessionState(state, { type: 'countdown-end' });
    expect(state).toEqual({ status: 'playing', error: null, countdown: null });

    state = reduceSessionState(state, { type: 'pause' });
    expect(state.status).toBe('paused');
    state = reduceSessionState(state, { type: 'resume' });
    expect(state.status).toBe('playing');

    state = reduceSessionState(state, { type: 'ended' });
    expect(state.status).toBe('ended');
    expect(state.countdown).toBeNull();

    state = reduceSessionState(state, { type: 'reset' });
    expect(state).toEqual({ status: 'ready', error: null, countdown: null });
  });

  it('exige une réinitialisation depuis ended avant de rejouer', () => {
    const ended = run([
      { type: 'load-success' },
      { type: 'start-countdown' },
      { type: 'countdown-end' },
      { type: 'ended' },
    ]);
    expect(reduceSessionState(ended, { type: 'start-countdown' })).toEqual(ended);
    expect(reduceSessionState(ended, { type: 'resume' })).toEqual(ended);
    expect(reduceSessionState(ended, { type: 'pause' })).toEqual(ended);
    const reset = reduceSessionState(ended, { type: 'reset' });
    expect(reset.status).toBe('ready');
    expect(reduceSessionState(reset, { type: 'start-countdown' }).status).toBe('countdown');
  });

  it('affiche l’état error sur échec de chargement et permet de réessayer', () => {
    const error = reduceSessionState(INITIAL_SESSION_STATE, {
      type: 'load-error',
      message: 'Impossible de charger la démo.',
    });
    expect(error).toEqual({
      status: 'error',
      error: 'Impossible de charger la démo.',
      countdown: null,
    });
    const retry = reduceSessionState(error, { type: 'retry' });
    expect(retry).toEqual({ status: 'loading', error: null, countdown: null });
    expect(reduceSessionState(retry, { type: 'load-success' }).status).toBe('ready');
  });

  it('ignore les transitions interdites sans lever d’exception', () => {
    expect(reduceSessionState(INITIAL_SESSION_STATE, { type: 'resume' })).toEqual(
      INITIAL_SESSION_STATE,
    );
    expect(reduceSessionState(INITIAL_SESSION_STATE, { type: 'pause' })).toEqual(
      INITIAL_SESSION_STATE,
    );
    expect(reduceSessionState(INITIAL_SESSION_STATE, { type: 'ended' })).toEqual(
      INITIAL_SESSION_STATE,
    );
    // On ne peut pas lancer le compte à rebours avant le chargement.
    expect(reduceSessionState(INITIAL_SESSION_STATE, { type: 'start-countdown' }).status).toBe(
      'loading',
    );
    const ready = reduceSessionState(INITIAL_SESSION_STATE, { type: 'load-success' });
    expect(reduceSessionState(ready, { type: 'countdown-end' })).toEqual(ready);
    expect(reduceSessionState(ready, { type: 'ended' })).toEqual(ready);
    const countdown = reduceSessionState(ready, { type: 'start-countdown', count: 0 });
    expect(countdown.countdown).toBe(1);
    expect(reduceSessionState(countdown, { type: 'fail', message: 'Erreur' }).status).toBe('error');
  });

  it('expose les libellés français et les prédicats de lecture', () => {
    const statuses: SessionStatus[] = [
      'loading',
      'ready',
      'countdown',
      'playing',
      'paused',
      'ended',
      'error',
    ];
    for (const status of statuses) {
      expect(sessionStatusLabel(status).length).toBeGreaterThan(0);
    }
    expect(canPlayFromState('playing')).toBe(true);
    expect(canPlayFromState('countdown')).toBe(true);
    expect(canPlayFromState('paused')).toBe(false);
    expect(canPauseFromState('playing')).toBe(true);
    expect(canPauseFromState('paused')).toBe(false);
  });
});
