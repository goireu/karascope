import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, preferencesKey, savePreferences } from '../storage/preferences';
import {
  alignFrameTime,
  buildCalibrationSchedule,
  clampLatencyOffsetMs,
  computeFramePlaybackTime,
  DESKTOP_LATENCY_BOUNDS,
  estimateLatencyCalibration,
  GuidedLatencyCalibration,
  isMobileLatencyDevice,
  latencyBoundsForDevice,
  latencyStepForDevice,
  loadLatencyOffsetMs,
  MOBILE_LATENCY_BOUNDS,
  MOBILE_LATENCY_STEP_MS,
  readBrowserLatency,
  roundLatencyOffsetMs,
  saveLatencyOffsetMs,
  type LatencyContextLike,
} from './latency';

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
  localStorage.clear();
});

describe('latence — bornes et valeurs', () => {
  it('borne le décalage manuel à −300/+300 ms sur desktop et −400/+400 ms sur mobile', () => {
    expect(clampLatencyOffsetMs(0)).toBe(0);
    expect(clampLatencyOffsetMs(150)).toBe(150);
    expect(clampLatencyOffsetMs(450)).toBe(300);
    expect(clampLatencyOffsetMs(-450)).toBe(-300);
    expect(clampLatencyOffsetMs(450, MOBILE_LATENCY_BOUNDS)).toBe(400);
    expect(clampLatencyOffsetMs(-450, MOBILE_LATENCY_BOUNDS)).toBe(-400);
    expect(clampLatencyOffsetMs(Number.NaN)).toBe(0);
    expect(clampLatencyOffsetMs(Number.POSITIVE_INFINITY)).toBe(0);
    expect(DESKTOP_LATENCY_BOUNDS).toEqual({ minMs: -300, maxMs: 300 });
    expect(MOBILE_LATENCY_BOUNDS).toEqual({ minMs: -400, maxMs: 400 });
  });

  it('détecte le mode mobile par média query et adapte bornes et pas', () => {
    expect(isMobileLatencyDevice()).toBe(false);
    expect(latencyBoundsForDevice()).toEqual(DESKTOP_LATENCY_BOUNDS);
    expect(latencyStepForDevice()).toBe(5);

    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 767px'),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      expect(isMobileLatencyDevice()).toBe(true);
      expect(latencyBoundsForDevice()).toEqual(MOBILE_LATENCY_BOUNDS);
      expect(latencyStepForDevice()).toBe(MOBILE_LATENCY_STEP_MS);
      expect(MOBILE_LATENCY_STEP_MS).toBeGreaterThanOrEqual(10);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('arrondit au pas de 5 ms sans dépasser les bornes', () => {
    expect(roundLatencyOffsetMs(147)).toBe(145);
    expect(roundLatencyOffsetMs(148)).toBe(150);
    expect(roundLatencyOffsetMs(299)).toBe(300);
    expect(roundLatencyOffsetMs(-299)).toBe(-300);
    expect(roundLatencyOffsetMs(407, 5, MOBILE_LATENCY_BOUNDS)).toBe(400);
    expect(roundLatencyOffsetMs(397, 5, MOBILE_LATENCY_BOUNDS)).toBe(395);
    expect(roundLatencyOffsetMs(123.4, 0)).toBe(123);
    expect(roundLatencyOffsetMs(Number.NaN)).toBe(0);
  });
});

describe('latence — lecture des latences navigateur', () => {
  it('retourne zéro sans erreur quand les latences sont absentes', () => {
    expect(readBrowserLatency(undefined)).toMatchObject({
      totalSeconds: 0,
      source: 'none',
      baseLatencySeconds: 0,
      outputLatencySeconds: 0,
    });
    expect(readBrowserLatency({})).toMatchObject({ totalSeconds: 0, source: 'none' });
    expect(
      readBrowserLatency({
        baseLatency: Number.NaN,
        outputLatency: -1,
      }),
    ).toMatchObject({ totalSeconds: 0, source: 'none' });
  });

  it('additionne baseLatency et outputLatency quand getOutputTimestamp manque', () => {
    const reading = readBrowserLatency({ baseLatency: 0.01, outputLatency: 0.025 });
    expect(reading.totalSeconds).toBeCloseTo(0.035, 6);
    expect(reading.source).toBe('context');
    expect(reading.outputTimestampLatencySeconds).toBeNull();
  });

  it('exploite getOutputTimestamp quand il est cohérent', () => {
    const context: LatencyContextLike = {
      currentTime: 10,
      baseLatency: 0.01,
      outputLatency: 0.02,
      getOutputTimestamp: () => ({ contextTime: 9.98, performanceTime: 100040 }),
    };
    const reading = readBrowserLatency(context, { performanceNowMs: 100000 });
    expect(reading.outputTimestampLatencySeconds).toBeCloseTo(0.06, 6);
    expect(reading.totalSeconds).toBeCloseTo(0.06, 6);
    expect(reading.source).toBe('timestamp');
  });

  it('borne à zéro un timestamp négatif et se replie si getOutputTimestamp échoue', () => {
    const negative = readBrowserLatency(
      {
        currentTime: 10,
        baseLatency: 0.01,
        outputLatency: 0.02,
        getOutputTimestamp: () => ({ contextTime: 10.2, performanceTime: 99000 }),
      },
      { performanceNowMs: 100000 },
    );
    expect(negative.totalSeconds).toBe(0);
    expect(negative.source).toBe('timestamp');

    const throwing = readBrowserLatency(
      {
        currentTime: 10,
        baseLatency: 0.01,
        outputLatency: 0.02,
        getOutputTimestamp: () => {
          throw new Error('non supporté');
        },
      },
      { performanceNowMs: 100000 },
    );
    expect(throwing.source).toBe('context');
    expect(throwing.totalSeconds).toBeCloseTo(0.03, 6);

    const invalid = readBrowserLatency(
      {
        currentTime: 10,
        getOutputTimestamp: () => ({ contextTime: Number.NaN, performanceTime: 100 }),
      },
      { performanceNowMs: 100000 },
    );
    expect(invalid.source).toBe('none');
    expect(invalid.totalSeconds).toBe(0);
  });

  it('ne lève pas d’exception si les propriétés du contexte échouent', () => {
    const context = {
      get baseLatency(): number {
        throw new Error('indisponible');
      },
      get outputLatency(): number {
        throw new Error('indisponible');
      },
      currentTime: 1,
    } as unknown as LatencyContextLike;
    expect(() => readBrowserLatency(context)).not.toThrow();
    expect(readBrowserLatency(context).totalSeconds).toBe(0);
  });
});

describe('latence — alignement des trames', () => {
  it('applique uniformément un décalage manuel de +150 ms en avançant la voix', () => {
    const timestamps = [0.5, 1.25, 4.4, 10];
    for (const timestamp of timestamps) {
      const withoutOffset = alignFrameTime(timestamp, { manualOffsetMs: 0 });
      const withOffset = alignFrameTime(timestamp, { manualOffsetMs: 150 });
      expect(withoutOffset).toBe(timestamp);
      expect(withOffset).toBeCloseTo(timestamp - 0.15, 10);
      expect(withOffset - withoutOffset).toBeCloseTo(-0.15, 10);
    }
    expect(alignFrameTime(2, { manualOffsetMs: -150 })).toBeCloseTo(2.15, 10);
    expect(alignFrameTime(2, { manualOffsetMs: 999 })).toBeCloseTo(1.7, 10);
    expect(alignFrameTime(2, { manualOffsetMs: 999, bounds: MOBILE_LATENCY_BOUNDS })).toBeCloseTo(
      1.6,
      10,
    );
  });

  it('retranche les latences navigateur et gère les valeurs absentes ou invalides', () => {
    expect(alignFrameTime(2, { browserLatencySeconds: 0.05, manualOffsetMs: 100 })).toBeCloseTo(
      1.85,
      10,
    );
    expect(alignFrameTime(2, { browserLatencySeconds: Number.NaN })).toBe(2);
    expect(alignFrameTime(Number.NaN, { manualOffsetMs: 150 })).toBe(-0.15);
    expect(alignFrameTime(2, { manualOffsetMs: Number.NaN })).toBe(2);
  });

  it('combine lecture navigateur et décalage manuel dans computeFramePlaybackTime', () => {
    const context: LatencyContextLike = {
      currentTime: 10,
      baseLatency: 0.01,
      outputLatency: 0.02,
    };
    expect(
      computeFramePlaybackTime(5, { context, manualOffsetMs: 120, performanceNowMs: 0 }),
    ).toBeCloseTo(5 - 0.03 - 0.12, 10);
    expect(
      computeFramePlaybackTime(5, {
        context,
        manualOffsetMs: 120,
        browserLatencySeconds: 0,
      }),
    ).toBeCloseTo(4.88, 10);
    expect(computeFramePlaybackTime(5, { manualOffsetMs: 100 })).toBeCloseTo(4.9, 10);
  });
});

describe('latence — persistance par appareil', () => {
  it('enregistre et restaure le décalage par appareil au lancement suivant', () => {
    const storage = new MemoryStorage();
    expect(saveLatencyOffsetMs(150, { storage, deviceId: 'appareil-a' })).toBe(150);
    expect(saveLatencyOffsetMs(-80, { storage, deviceId: 'appareil-b' })).toBe(-80);

    expect(loadLatencyOffsetMs({ storage, deviceId: 'appareil-a' })).toBe(150);
    expect(loadLatencyOffsetMs({ storage, deviceId: 'appareil-b' })).toBe(-80);
    // Un nouveau chargement simule le lancement suivant.
    expect(loadLatencyOffsetMs({ storage, deviceId: 'appareil-a' })).toBe(150);
  });

  it('persiste une valeur mobile ±400 ms et la relit après rechargement', () => {
    const storage = new MemoryStorage();
    const mobile = { bounds: MOBILE_LATENCY_BOUNDS };
    expect(saveLatencyOffsetMs(400, { storage, deviceId: 'phone', ...mobile })).toBe(400);
    expect(roundLatencyOffsetMs(397, MOBILE_LATENCY_STEP_MS, MOBILE_LATENCY_BOUNDS)).toBe(400);
    expect(loadLatencyOffsetMs({ storage, deviceId: 'phone', ...mobile })).toBe(400);
    expect(loadLatencyOffsetMs({ storage, deviceId: 'phone' })).toBe(300);
    expect(JSON.parse(storage.getItem(preferencesKey('phone')) ?? '{}')).toMatchObject({
      latencyOffsetMs: 400,
    });
  });

  it('borne à l’enregistrement et préserve les autres préférences', () => {
    const storage = new MemoryStorage();
    savePreferences(
      { ...DEFAULT_PREFERENCES, micSensitivity: 0.72, toleranceCents: 20 },
      { storage, deviceId: 'appareil-a' },
    );
    expect(saveLatencyOffsetMs(999, { storage, deviceId: 'appareil-a' })).toBe(300);
    expect(loadLatencyOffsetMs({ storage, deviceId: 'appareil-a' })).toBe(300);
    expect(JSON.parse(storage.getItem(preferencesKey('appareil-a')) ?? '{}')).toMatchObject({
      micSensitivity: 0.72,
      toleranceCents: 20,
      latencyOffsetMs: 300,
    });

    expect(
      saveLatencyOffsetMs(-999, {
        storage,
        deviceId: 'appareil-a',
        bounds: MOBILE_LATENCY_BOUNDS,
      }),
    ).toBe(-400);
    expect(loadLatencyOffsetMs({ storage, deviceId: 'appareil-a' })).toBe(-300);
    expect(
      loadLatencyOffsetMs({ storage, deviceId: 'appareil-a', bounds: MOBILE_LATENCY_BOUNDS }),
    ).toBe(-400);
  });

  it('retombe sur zéro si le stockage est corrompu ou indisponible', () => {
    const storage = new MemoryStorage();
    storage.setItem(preferencesKey('appareil-a'), 'corrompu');
    expect(loadLatencyOffsetMs({ storage, deviceId: 'appareil-a' })).toBe(0);
    expect(loadLatencyOffsetMs({ storage: undefined, deviceId: 'x' })).toBe(0);
  });
});

describe('calibration guidée de la latence', () => {
  it('construit un planning de bips réguliers après un court silence', () => {
    const schedule = buildCalibrationSchedule(2, { clickCount: 4 });
    expect(schedule.clickTimes).toEqual([2.6, 3.4, 4.2, 5]);
    expect(schedule.toneDurationSeconds).toBe(0.08);
    expect(
      buildCalibrationSchedule(0, { clickCount: 2, leadInMs: 100, intervalMs: 500 }),
    ).toMatchObject({
      clickTimes: [0.1, 0.6],
      leadInMs: 100,
      intervalMs: 500,
    });
    expect(buildCalibrationSchedule(Number.NaN).clickTimes.length).toBe(4);
    expect(buildCalibrationSchedule(1, { clickCount: 0 }).clickTimes.length).toBe(4);
  });

  it('mesure un décalage uniforme de +150 ms et le déclare acceptable', () => {
    const clicks = [1, 1.8, 2.6, 3.4];
    const result = estimateLatencyCalibration({
      clickTimesSeconds: clicks,
      onsetTimesSeconds: clicks.map((time) => time + 0.15),
    });
    expect(result.status).toBe('acceptable');
    expect(result.acceptable).toBe(true);
    expect(result.estimatedOffsetMs).toBe(150);
    expect(result.rawOffsetMs).toBeCloseTo(150, 6);
    expect(result.sampleCount).toBe(4);
    expect(result.spreadMs).toBeCloseTo(0, 6);
    expect(result.message).toContain('+150 ms');
    expect(result.message).toContain('acceptable');
  });

  it('retranche les latences navigateur connues', () => {
    const clicks = [1, 1.8, 2.6, 3.4];
    const result = estimateLatencyCalibration({
      clickTimesSeconds: clicks,
      onsetTimesSeconds: clicks.map((time) => time + 0.17),
      browserLatencySeconds: 0.02,
    });
    expect(result.estimatedOffsetMs).toBe(150);
    expect(result.browserLatencyMs).toBe(20);
  });

  it('classe les mesures dispersées comme ajustables et suggère la médiane', () => {
    const result = estimateLatencyCalibration({
      clickTimesSeconds: [1, 1.8, 2.6, 3.4],
      onsetTimesSeconds: [1.12, 1.85, 2.75, 3.5],
    });
    expect(result.status).toBe('adjustable');
    expect(result.acceptable).toBe(false);
    expect(result.rawOffsetMs).toBeCloseTo(110, 6);
    expect(result.estimatedOffsetMs).toBe(110);
    expect(result.spreadMs).toBeCloseTo(100, 6);
    expect(result.message).toContain('ajuster');
  });

  it('borne l’estimation et signale un décalage hors bornes comme ajustable', () => {
    const clicks = [1, 1.8, 2.6, 3.4];
    const desktop = estimateLatencyCalibration({
      clickTimesSeconds: clicks,
      onsetTimesSeconds: clicks.map((time) => time + 0.45),
    });
    expect(desktop.status).toBe('adjustable');
    expect(desktop.estimatedOffsetMs).toBe(300);
    expect(desktop.rawOffsetMs).toBeCloseTo(450, 6);

    const mobile = estimateLatencyCalibration({
      clickTimesSeconds: clicks,
      onsetTimesSeconds: clicks.map((time) => time + 0.45),
      bounds: MOBILE_LATENCY_BOUNDS,
    });
    expect(mobile.estimatedOffsetMs).toBe(400);
    expect(mobile.status).toBe('adjustable');
  });

  it('gère une anticipation légère et ignore les onsets hors fenêtre', () => {
    const clicks = [1, 1.8, 2.6, 3.4];
    const early = estimateLatencyCalibration({
      clickTimesSeconds: clicks,
      onsetTimesSeconds: clicks.map((time) => time - 0.06),
    });
    expect(early.status).toBe('acceptable');
    expect(early.estimatedOffsetMs).toBe(-60);

    const tooLate = estimateLatencyCalibration({
      clickTimesSeconds: clicks,
      onsetTimesSeconds: clicks.map((time) => time + 0.9),
      maxLateMs: 50,
    });
    expect(tooLate.status).toBe('insufficient');
    expect(tooLate.estimatedOffsetMs).toBeNull();
    expect(tooLate.sampleCount).toBe(0);
    expect(tooLate.message).toContain('assez de mesures');
  });

  it('demande un minimum de mesures cohérentes', () => {
    const clicks = [1, 1.8, 2.6, 3.4];
    const twoOnsets = estimateLatencyCalibration({
      clickTimesSeconds: clicks,
      onsetTimesSeconds: [1.1, 1.9],
    });
    expect(twoOnsets.status).toBe('insufficient');
    const acceptedWithTwo = estimateLatencyCalibration({
      clickTimesSeconds: clicks,
      onsetTimesSeconds: [1.1, 1.9],
      minSamples: 2,
    });
    expect(acceptedWithTwo.status).toBe('acceptable');
    expect(acceptedWithTwo.estimatedOffsetMs).toBe(100);
  });

  it('pilote une session guidée du démarrage au résultat', () => {
    const calibration = new GuidedLatencyCalibration();
    expect(calibration.isActive).toBe(false);
    calibration.noteOnset(0.5); // Ignoré avant begin().
    const schedule = calibration.begin(10, { clickCount: 3, leadInMs: 500, intervalMs: 700 });
    expect(calibration.isActive).toBe(true);
    expect(schedule.clickTimes).toEqual([10.5, 11.2, 11.9]);
    calibration.noteOnset(10.65);
    calibration.noteOnset(Number.NaN);
    calibration.noteOnset(11.35);
    calibration.noteOnset(12.05);
    expect(calibration.onsetCount).toBe(3);
    const result = calibration.finish({ toleranceMs: 50 });
    expect(calibration.isActive).toBe(false);
    expect(result.status).toBe('acceptable');
    expect(result.estimatedOffsetMs).toBe(150);
    expect(calibration.finish().status).toBe('insufficient');
    calibration.reset();
    expect(calibration.clicks).toEqual([]);
    expect(calibration.onsetCount).toBe(0);
  });
});
