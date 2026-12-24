import { describe, expect, it, vi } from 'vitest';
import {
  createWebAudioCalibrationClock,
  InteractiveLatencyCalibration,
  type InteractiveCalibrationClock,
} from './interactiveCalibration';

function createClock(latencySeconds = 0) {
  const tones: Array<{ start: number; duration: number }> = [];
  const close = vi.fn();
  const clock: InteractiveCalibrationClock & { currentTime: number } = {
    currentTime: 0,
    latencySeconds,
    scheduleTone(start, duration) {
      tones.push({ start, duration });
    },
    close,
  };
  return { clock, tones, close };
}

describe('calibration interactive de l’onboarding (#41)', () => {
  it('planifie quatre bips et estime le décalage après quatre appuis', () => {
    const { clock, tones, close } = createClock(0.02);
    const calibration = new InteractiveLatencyCalibration();
    const schedule = calibration.start(clock);
    expect(schedule.clickTimes).toHaveLength(4);
    expect(calibration.isActive).toBe(true);
    expect(calibration.plannedClicks).toHaveLength(4);
    expect(tones).toHaveLength(4);
    expect(tones[0]).toEqual({ start: schedule.clickTimes[0], duration: 0.08 });

    for (let index = 0; index < 3; index += 1) {
      clock.currentTime = (schedule.clickTimes[index] ?? 0) + 0.12;
      const outcome = calibration.tap();
      expect(outcome.done).toBe(false);
      expect(outcome.tapCount).toBe(index + 1);
      expect(outcome.expectedTaps).toBe(4);
    }
    clock.currentTime = (schedule.clickTimes[3] ?? 0) + 0.12;
    const final = calibration.tap();
    expect(final.done).toBe(true);
    expect(final.tapCount).toBe(4);
    expect(final.result?.estimatedOffsetMs).toBe(100);
    expect(final.result?.sampleCount).toBe(4);
    expect(final.result?.acceptable).toBe(true);
    expect(calibration.isActive).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('retourne un résultat insuffisant sans appui et libère l’horloge', () => {
    const { clock, close } = createClock();
    const calibration = new InteractiveLatencyCalibration();
    calibration.start(clock);
    const result = calibration.finish();
    expect(result.status).toBe('insufficient');
    expect(result.estimatedOffsetMs).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
    expect(calibration.tap().done).toBe(false);
  });

  it('annule proprement et signale un planning audio impossible', () => {
    const { clock, close } = createClock();
    const calibration = new InteractiveLatencyCalibration();
    calibration.start(clock);
    expect(calibration.isActive).toBe(true);
    calibration.cancel();
    expect(calibration.isActive).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);

    const failing: InteractiveCalibrationClock = {
      currentTime: 0,
      scheduleTone: () => {
        throw new Error('audio bloqué');
      },
      close,
    };
    expect(() => calibration.start(failing)).toThrow(/planifier les bips/);
    expect(calibration.isActive).toBe(false);
  });

  it('explique en français l’absence d’API audio pour la calibration réelle', () => {
    expect(() => createWebAudioCalibrationClock()).toThrow(/réglage manuel/);
  });
});
