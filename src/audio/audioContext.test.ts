import { describe, expect, it, vi } from 'vitest';
import {
  createAudioContext,
  getAudioContextConstructor,
  isAudioContextSuspended,
  resumeAudioContext,
} from './audioContext';

class FakeAudioContext {
  state = 'running';
  resume = vi.fn(async () => undefined);
}

describe('Web Audio — constructeur et reprise (Safari)', () => {
  it('préfère AudioContext puis retombe sur webkitAudioContext sans lever', () => {
    const Standard = class {};
    const Webkit = class {};
    expect(getAudioContextConstructor({ AudioContext: Standard, webkitAudioContext: Webkit })).toBe(
      Standard,
    );
    expect(getAudioContextConstructor({ webkitAudioContext: Webkit })).toBe(Webkit);
    expect(getAudioContextConstructor({ AudioContext: null, webkitAudioContext: Webkit })).toBe(
      Webkit,
    );
    expect(getAudioContextConstructor({})).toBeNull();
    expect(getAudioContextConstructor({ AudioContext: 'non-fonction' })).toBeNull();
  });

  it('crée un contexte avec le repli webkit et retourne null sur échec', () => {
    const context = createAudioContext({
      webkitAudioContext: FakeAudioContext as unknown as new () => AudioContext,
    });
    expect(context).toBeInstanceOf(FakeAudioContext);
    expect(
      createAudioContext({
        AudioContext: class {
          constructor() {
            throw new Error('bloqué');
          }
        } as unknown as new () => AudioContext,
      }),
    ).toBeNull();
    expect(createAudioContext({})).toBeNull();
  });

  it('reconnaît les états suspended et interrupted, pas running ou closed', () => {
    expect(isAudioContextSuspended('suspended')).toBe(true);
    expect(isAudioContextSuspended('interrupted')).toBe(true);
    expect(isAudioContextSuspended('running')).toBe(false);
    expect(isAudioContextSuspended('closed')).toBe(false);
    expect(isAudioContextSuspended(undefined)).toBe(false);
  });

  it('reprend un contexte suspendu ou interrompu et absorbe les échecs', async () => {
    const running = new FakeAudioContext();
    expect(await resumeAudioContext(running)).toBe(true);
    expect(running.resume).not.toHaveBeenCalled();

    const suspended = new FakeAudioContext();
    suspended.state = 'suspended';
    expect(await resumeAudioContext(suspended)).toBe(true);
    expect(suspended.resume).toHaveBeenCalledTimes(1);

    const interrupted = new FakeAudioContext();
    interrupted.state = 'interrupted';
    interrupted.resume.mockRejectedValueOnce(new Error('geste requis'));
    expect(await resumeAudioContext(interrupted)).toBe(false);

    const withoutResume = { state: 'suspended' } as { state: string; resume?: () => Promise<void> };
    expect(await resumeAudioContext(withoutResume)).toBe(false);
    expect(await resumeAudioContext(null)).toBe(false);
  });
});
