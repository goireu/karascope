import { describe, expect, it } from 'vitest';
import {
  JUSTESSE_STATE_META,
  JustesseEvaluator,
  centsToNeedlePercent,
  type JustesseState,
} from './justesse';

function evaluateAt(
  evaluator: JustesseEvaluator,
  voiceMidi: number | null,
  timestampMs: number,
  overrides: Partial<Parameters<JustesseEvaluator['evaluate']>[0]> = {},
) {
  return evaluator.evaluate({
    targetMidi: 69,
    voiceMidi,
    voiceState: voiceMidi === null ? 'silence' : 'voice',
    clarity: voiceMidi === null ? 0 : 0.95,
    timestampMs,
    ...overrides,
  });
}

describe('justesse — calcul cible, note chantée et cents', () => {
  it('affiche cible, note chantée et cents pour une voix fiable', () => {
    const evaluator = new JustesseEvaluator({ toleranceCents: 35 });
    const reading = evaluator.evaluate({
      targetMidi: 69,
      voiceMidi: 69.2,
      voiceState: 'voice',
      clarity: 0.9,
      timestampMs: 0,
    });
    expect(reading.state).toBe('juste');
    expect(reading.targetMidi).toBe(69);
    expect(reading.targetLabel).toBe('La4');
    expect(reading.voiceMidi).toBeCloseTo(69.2, 6);
    expect(reading.shiftedVoiceMidi).toBeCloseTo(69.2, 6);
    expect(reading.voiceLabel).toBe('La4');
    expect(reading.cents).toBeCloseTo(20, 6);
    expect(reading.toleranceCents).toBe(35);
    expect(reading.rawState).toBe('juste');
    expect(reading.pending).toBe(false);
  });

  it('distingue trop bas, trop haut et mauvaise note', () => {
    const evaluator = new JustesseEvaluator({ toleranceCents: 35, hysteresisMs: 0 });
    const low = evaluateAt(evaluator, 68.6, 0);
    expect(low.state).toBe('trop-bas');
    expect(low.cents).toBeCloseTo(-40, 6);
    const high = evaluateAt(evaluator, 69.4, 10);
    expect(high.state).toBe('trop-haut');
    expect(high.cents).toBeCloseTo(40, 6);
    const wrong = evaluateAt(evaluator, 70.0, 20);
    expect(wrong.state).toBe('mauvaise-note');
    expect(wrong.cents).toBeCloseTo(100, 6);
  });

  it('compare la classe de hauteur après décalage d’octave sans modifier la cible', () => {
    const evaluator = new JustesseEvaluator({ hysteresisMs: 0 });
    const octaveBelow = evaluator.evaluate({
      targetMidi: 69,
      voiceMidi: 57,
      octaveShift: 12,
      voiceState: 'voice',
      clarity: 0.9,
      timestampMs: 0,
    });
    expect(octaveBelow.state).toBe('juste');
    expect(octaveBelow.targetMidi).toBe(69);
    expect(octaveBelow.targetLabel).toBe('La4');
    expect(octaveBelow.shiftedVoiceMidi).toBe(69);
    expect(octaveBelow.voiceLabel).toBe('La4');
    expect(octaveBelow.cents).toBeCloseTo(0, 6);

    const shiftedDown = evaluator.evaluate({
      targetMidi: 69,
      voiceMidi: 69,
      octaveShift: -12,
      voiceState: 'voice',
      clarity: 0.9,
      timestampMs: 10,
    });
    expect(shiftedDown.state).toBe('trop-bas');
    expect(shiftedDown.targetMidi).toBe(69);
    expect(shiftedDown.cents).toBeCloseTo(-1200, 6);

    const wrongClass = evaluator.evaluate({
      targetMidi: 69,
      voiceMidi: 70,
      octaveShift: 0,
      voiceState: 'voice',
      clarity: 0.9,
      timestampMs: 20,
    });
    expect(wrongClass.state).toBe('mauvaise-note');
  });

  it('sans cible, sans voix ou sous le seuil de clarté, l’état n’est jamais juste', () => {
    const evaluator = new JustesseEvaluator({ hysteresisMs: 0 });
    const waiting = evaluator.evaluate({
      targetMidi: null,
      voiceMidi: 69,
      voiceState: 'voice',
      clarity: 0.9,
      timestampMs: 0,
    });
    expect(waiting.state).toBe('attente');
    expect(waiting.cents).toBeNull();
    expect(waiting.targetLabel).toBeNull();

    const silent = evaluateAt(evaluator, null, 10);
    expect(silent.state).toBe('silence');
    expect(silent.voiceMidi).toBeNull();
    expect(silent.cents).toBeNull();

    const lowClarity = evaluator.evaluate({
      targetMidi: 69,
      voiceMidi: 69,
      voiceState: 'voice',
      clarity: 0.2,
      timestampMs: 20,
    });
    expect(lowClarity.state).toBe('silence');
    expect(lowClarity.cents).toBeNull();

    const uncertain = evaluator.evaluate({
      targetMidi: 69,
      voiceMidi: 69,
      voiceState: 'silence',
      clarity: 0.95,
      timestampMs: 30,
    });
    expect(uncertain.state).toBe('silence');
    expect(uncertain.voiceLabel ?? null).toBeNull();
  });
});

describe('justesse — jauge, tolérance et hystérésis', () => {
  it('suit la jauge −50…+50 et déborde au-delà', () => {
    expect(centsToNeedlePercent(0)).toBe(50);
    expect(centsToNeedlePercent(-50)).toBe(0);
    expect(centsToNeedlePercent(50)).toBe(100);
    expect(centsToNeedlePercent(-80)).toBe(-30);
    expect(centsToNeedlePercent(80)).toBe(130);
    expect(centsToNeedlePercent(Number.NaN)).toBeNull();
  });

  it('règle la zone juste ±35 cents sans redémarrage', () => {
    const evaluator = new JustesseEvaluator({ toleranceCents: 35, hysteresisMs: 0 });
    const at30 = evaluateAt(evaluator, 69.3, 0);
    expect(at30.state).toBe('juste');
    expect(at30.toleranceCents).toBe(35);
    evaluator.setToleranceCents(10);
    const adjusted = evaluateAt(evaluator, 69.3, 10);
    expect(adjusted.state).toBe('trop-haut');
    expect(adjusted.toleranceCents).toBe(10);
    evaluator.setToleranceCents(999);
    expect(evaluator.getToleranceCents()).toBe(50);
    evaluator.setToleranceCents(Number.NaN);
    expect(evaluator.getToleranceCents()).toBe(35);
  });

  it('ne fait pas clignoter l’état pour un franchissement inférieur à 100 ms', () => {
    const evaluator = new JustesseEvaluator({ hysteresisMs: 100, toleranceCents: 35 });
    const initial = evaluateAt(evaluator, 69, 0);
    expect(initial.state).toBe('juste');

    const shortHigh = evaluateAt(evaluator, 69.4, 40);
    expect(shortHigh.state).toBe('juste');
    expect(shortHigh.rawState).toBe('trop-haut');
    expect(shortHigh.pending).toBe(true);
    expect(shortHigh.cents).toBeCloseTo(40, 6);

    const back = evaluateAt(evaluator, 69.1, 90);
    expect(back.state).toBe('juste');
    expect(back.pending).toBe(false);

    const sustainedStart = evaluateAt(evaluator, 69.4, 120);
    expect(sustainedStart.state).toBe('juste');
    expect(sustainedStart.pending).toBe(true);
    const stillPending = evaluateAt(evaluator, 69.4, 180);
    expect(stillPending.state).toBe('juste');
    expect(stillPending.pending).toBe(true);
    const confirmed = evaluateAt(evaluator, 69.4, 220);
    expect(confirmed.state).toBe('trop-haut');
    expect(confirmed.pending).toBe(false);
  });

  it('réinitialise l’état et garde des horodatages monotones', () => {
    const evaluator = new JustesseEvaluator({ hysteresisMs: 0 });
    expect(evaluateAt(evaluator, 69, 100).state).toBe('juste');
    const backwards = evaluateAt(evaluator, 69.4, 50);
    expect(backwards.state).toBe('trop-haut');
    evaluator.reset();
    const restarted = evaluateAt(evaluator, null, 0);
    expect(restarted.state).toBe('silence');
  });

  it('fournit un libellé et une icône non colorés pour chaque état', () => {
    const states: JustesseState[] = [
      'attente',
      'silence',
      'juste',
      'trop-bas',
      'trop-haut',
      'mauvaise-note',
    ];
    const labels = new Set<string>();
    const icons = new Set<string>();
    for (const state of states) {
      const meta = JUSTESSE_STATE_META[state];
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.icon.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeGreaterThan(0);
      labels.add(meta.label);
      icons.add(meta.icon);
    }
    expect(labels.size).toBe(states.length);
    expect(icons.size).toBe(states.length);
  });
});
