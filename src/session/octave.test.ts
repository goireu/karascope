import { describe, expect, it } from 'vitest';
import { applyOctaveShift, OctaveShiftTracker, selectAutoOctaveShift } from './octave';

describe('applyOctaveShift', () => {
  it('applique les modes manuels -12, 0 et +12 à la voix', () => {
    expect(applyOctaveShift(72, -12)).toBe(60);
    expect(applyOctaveShift(72, 0)).toBe(72);
    expect(applyOctaveShift(72, 12)).toBe(84);
    expect(applyOctaveShift(60.5, -12)).toBe(48.5);
    expect(applyOctaveShift(60.5, 12)).toBe(72.5);
  });

  it('utilise le décalage automatique fourni en mode auto, 0 par défaut', () => {
    expect(applyOctaveShift(72, 'auto')).toBe(72);
    expect(applyOctaveShift(72, 'auto', 0)).toBe(72);
    expect(applyOctaveShift(72, 'auto', -12)).toBe(60);
    expect(applyOctaveShift(72, 'auto', 12)).toBe(84);
  });

  it('retourne null pour un MIDI non fini', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(applyOctaveShift(value, 'auto', 12)).toBeNull();
      expect(applyOctaveShift(value, -12)).toBeNull();
      expect(applyOctaveShift(value, 0)).toBeNull();
      expect(applyOctaveShift(value, 12)).toBeNull();
    }
  });

  it('ne modifie jamais les notes cibles ni un chart', () => {
    const target = { midi: 60 };
    const chart = Object.freeze({
      notes: Object.freeze([target, Object.freeze({ midi: 62 })]),
    });
    expect(applyOctaveShift(72, -12)).toBe(60);
    expect(target.midi).toBe(60);
    expect(chart.notes.map((note) => note.midi)).toEqual([60, 62]);
  });
});

describe('selectAutoOctaveShift', () => {
  it('choisit 0 quand la voix est déjà à l’octave des cibles', () => {
    expect(
      selectAutoOctaveShift([
        { voiceMidi: 60, targetMidi: 60 },
        { voiceMidi: 64, targetMidi: 64 },
        { voiceMidi: 67.5, targetMidi: 67.5 },
      ]),
    ).toBe(0);
  });

  it('choisit -12 quand la voix est une octave au-dessus', () => {
    expect(
      selectAutoOctaveShift([
        { voiceMidi: 72, targetMidi: 60 },
        { voiceMidi: 74, targetMidi: 62 },
        { voiceMidi: 76, targetMidi: 64 },
        { voiceMidi: 79, targetMidi: 67 },
      ]),
    ).toBe(-12);
  });

  it('choisit +12 quand la voix est une octave en dessous', () => {
    expect(
      selectAutoOctaveShift([
        { voiceMidi: 48, targetMidi: 60 },
        { voiceMidi: 50, targetMidi: 62 },
        { voiceMidi: 53, targetMidi: 65 },
      ]),
    ).toBe(12);
  });

  it('utilise la médiane des écarts absolus, robuste à une valeur isolée', () => {
    expect(
      selectAutoOctaveShift([
        { voiceMidi: 48, targetMidi: 60 },
        { voiceMidi: 48, targetMidi: 60 },
        { voiceMidi: 72, targetMidi: 60 },
      ]),
    ).toBe(12);
  });

  it('préfère 0 en cas d’égalité avec -12 ou +12', () => {
    expect(selectAutoOctaveShift([{ voiceMidi: 66, targetMidi: 60 }])).toBe(0);
    expect(selectAutoOctaveShift([{ voiceMidi: 54, targetMidi: 60 }])).toBe(0);
  });

  it('ignore les paires non finies et retourne 0 sans paire valide', () => {
    expect(selectAutoOctaveShift([])).toBe(0);
    expect(
      selectAutoOctaveShift([
        { voiceMidi: Number.NaN, targetMidi: 60 },
        { voiceMidi: 72, targetMidi: Number.POSITIVE_INFINITY },
        { voiceMidi: Number.NEGATIVE_INFINITY, targetMidi: 60 },
      ]),
    ).toBe(0);
    expect(
      selectAutoOctaveShift([
        { voiceMidi: Number.NaN, targetMidi: 60 },
        { voiceMidi: 72, targetMidi: 60 },
        { voiceMidi: Number.POSITIVE_INFINITY, targetMidi: 60 },
      ]),
    ).toBe(-12);
  });

  it('ne mute jamais les paires fournies', () => {
    const first = Object.freeze({ voiceMidi: 72, targetMidi: 60 });
    const second = Object.freeze({ voiceMidi: 74, targetMidi: 62 });
    const pairs = Object.freeze([first, second]);
    const snapshot = pairs.map((pair) => ({ ...pair }));
    expect(selectAutoOctaveShift(pairs)).toBe(-12);
    expect(pairs).toEqual(snapshot);
  });
});

describe('OctaveShiftTracker — modes et valeurs par défaut', () => {
  it('démarre en mode auto avec un décalage effectif nul', () => {
    const tracker = new OctaveShiftTracker();
    expect(tracker.getMode()).toBe('auto');
    expect(tracker.getEffectiveShift()).toBe(0);
  });

  it('gère les modes explicites -12, 0 et +12', () => {
    const tracker = new OctaveShiftTracker();
    for (const mode of [-12, 0, 12] as const) {
      tracker.setMode(mode);
      expect(tracker.getMode()).toBe(mode);
      expect(tracker.getEffectiveShift()).toBe(mode);
    }
  });

  it('ignore les observations en mode explicite', () => {
    const tracker = new OctaveShiftTracker({ mode: 12 });
    for (let index = 0; index < 5; index += 1) {
      tracker.observe({
        voiceMidi: 72,
        targetMidi: 60,
        reliable: true,
        timestampSeconds: index,
      });
    }
    expect(tracker.getEffectiveShift()).toBe(12);
    expect(applyOctaveShift(72, tracker.getMode(), tracker.getEffectiveShift())).toBe(84);
  });

  it('retourne 0 en mode auto sans voix fiable', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: false, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: null, targetMidi: 60, reliable: true, timestampSeconds: 1 });
    tracker.observe({ voiceMidi: 72, targetMidi: null, reliable: true, timestampSeconds: 2 });
    tracker.observe({ voiceMidi: Number.NaN, targetMidi: 60, reliable: true, timestampSeconds: 3 });
    tracker.observe({
      voiceMidi: 72,
      targetMidi: Number.POSITIVE_INFINITY,
      reliable: true,
      timestampSeconds: 4,
    });
    expect(tracker.getEffectiveShift()).toBe(0);
    expect(applyOctaveShift(72, 'auto', tracker.getEffectiveShift())).toBe(72);
  });

  it('reste à 0 sans aucune observation (silence)', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    expect(tracker.getEffectiveShift()).toBe(0);
  });
});

describe('OctaveShiftTracker — détection automatique', () => {
  it('choisit -12 après confirmation sur deux observations cohérentes', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    expect(tracker.getEffectiveShift()).toBe(0);
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.1 });
    expect(tracker.getEffectiveShift()).toBe(-12);
  });

  it('choisit +12 après confirmation sur deux observations cohérentes', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    tracker.observe({ voiceMidi: 48, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: 49, targetMidi: 61, reliable: true, timestampSeconds: 0.1 });
    expect(tracker.getEffectiveShift()).toBe(12);
  });

  it('reste à 0 quand la voix suit déjà les cibles', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    for (let index = 0; index < 4; index += 1) {
      tracker.observe({
        voiceMidi: 60 + index,
        targetMidi: 60 + index,
        reliable: true,
        timestampSeconds: index * 0.1,
      });
    }
    expect(tracker.getEffectiveShift()).toBe(0);
  });

  it('choisit le bon k sur plusieurs cibles successives', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: 74, targetMidi: 62, reliable: true, timestampSeconds: 0.1 });
    tracker.observe({ voiceMidi: 76, targetMidi: 64, reliable: true, timestampSeconds: 0.2 });
    expect(tracker.getEffectiveShift()).toBe(-12);
  });

  it('ne change pas sur une observation isolée (lissage)', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto', windowSeconds: 5, now: () => 0 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.1 });
    expect(tracker.getEffectiveShift()).toBe(-12);

    tracker.observe({ voiceMidi: 60, targetMidi: 60, reliable: true, timestampSeconds: 0.2 });
    expect(tracker.getEffectiveShift()).toBe(-12);

    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.3 });
    expect(tracker.getEffectiveShift()).toBe(-12);
  });

  it('exige des observations consécutives cohérentes pour changer de k', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto', windowSeconds: 5, now: () => 0 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: 48, targetMidi: 60, reliable: true, timestampSeconds: 20 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 40 });
    expect(tracker.getEffectiveShift()).toBe(0);

    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 40.1 });
    expect(tracker.getEffectiveShift()).toBe(-12);
  });

  it("suit un changement d'octave de la voix via la fenêtre glissante", () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto', windowSeconds: 5, now: () => 0 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 1 });
    expect(tracker.getEffectiveShift()).toBe(-12);

    // La voix redescend à l'octave cible : les anciennes paires expirent après le saut.
    tracker.observe({ voiceMidi: 60, targetMidi: 60, reliable: true, timestampSeconds: 8 });
    expect(tracker.getEffectiveShift()).toBe(-12);
    tracker.observe({ voiceMidi: 60, targetMidi: 60, reliable: true, timestampSeconds: 8.1 });
    expect(tracker.getEffectiveShift()).toBe(0);
  });

  it('utilise l’horloge injectée quand timestampSeconds est absent', () => {
    let clock = 0;
    const tracker = new OctaveShiftTracker({
      mode: 'auto',
      windowSeconds: 5,
      now: () => clock,
    });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true });
    clock = 0.1;
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true });
    expect(tracker.getEffectiveShift()).toBe(-12);

    clock = 8;
    tracker.observe({ voiceMidi: 60, targetMidi: 60, reliable: true });
    expect(tracker.getEffectiveShift()).toBe(-12);
    clock = 8.1;
    tracker.observe({ voiceMidi: 60, targetMidi: 60, reliable: true });
    expect(tracker.getEffectiveShift()).toBe(0);
  });

  it('borne la fenêtre entre 5 et 10 secondes', () => {
    const shortWindow = new OctaveShiftTracker({
      mode: 'auto',
      windowSeconds: 1,
      now: () => 0,
    });
    shortWindow.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    shortWindow.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.1 });
    shortWindow.observe({ voiceMidi: 60, targetMidi: 60, reliable: true, timestampSeconds: 4.5 });
    shortWindow.observe({ voiceMidi: 60, targetMidi: 60, reliable: true, timestampSeconds: 4.6 });
    expect(shortWindow.getEffectiveShift()).toBe(-12);

    const longWindow = new OctaveShiftTracker({
      mode: 'auto',
      windowSeconds: 30,
      now: () => 0,
    });
    longWindow.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    longWindow.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.1 });
    longWindow.observe({ voiceMidi: 60, targetMidi: 60, reliable: true, timestampSeconds: 12 });
    longWindow.observe({ voiceMidi: 60, targetMidi: 60, reliable: true, timestampSeconds: 12.1 });
    expect(longWindow.getEffectiveShift()).toBe(0);
  });
});

describe('OctaveShiftTracker — réinitialisation, mutations et persistance', () => {
  it('reset vide la fenêtre et remet le décalage auto à 0', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.1 });
    expect(tracker.getEffectiveShift()).toBe(-12);

    tracker.reset();
    expect(tracker.getMode()).toBe('auto');
    expect(tracker.getEffectiveShift()).toBe(0);

    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.2 });
    expect(tracker.getEffectiveShift()).toBe(0);
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.3 });
    expect(tracker.getEffectiveShift()).toBe(-12);
  });

  it('réinitialise l’état auto lors d’un changement de mode', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.1 });
    expect(tracker.getEffectiveShift()).toBe(-12);

    tracker.setMode(12);
    expect(tracker.getEffectiveShift()).toBe(12);
    tracker.setMode('auto');
    expect(tracker.getEffectiveShift()).toBe(0);
  });

  it('ne mute jamais les échantillons observés', () => {
    const tracker = new OctaveShiftTracker({ mode: 'auto' });
    const sample = Object.freeze({
      voiceMidi: 72,
      targetMidi: 60,
      reliable: true,
      timestampSeconds: 0,
    });
    tracker.observe(sample);
    tracker.observe(sample);
    expect(tracker.getEffectiveShift()).toBe(-12);
    expect(sample).toEqual({
      voiceMidi: 72,
      targetMidi: 60,
      reliable: true,
      timestampSeconds: 0,
    });
  });

  it('ne gère pas la persistance : le réglage reste en mémoire', () => {
    localStorage.clear();
    const tracker = new OctaveShiftTracker();
    tracker.setMode(-12);
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0 });
    tracker.observe({ voiceMidi: 72, targetMidi: 60, reliable: true, timestampSeconds: 0.1 });
    expect(localStorage.length).toBe(0);
  });
});
