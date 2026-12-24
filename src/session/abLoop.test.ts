import { describe, expect, it } from 'vitest';
import {
  AB_LOOP_MIN_SECTION_SECONDS,
  clearAbLoop,
  defineLoopPointA,
  defineLoopPointB,
  isAbLoopActive,
  shouldTriggerAbLoop,
} from './abLoop';

describe('Boucle A-B — règles pures (#63)', () => {
  it('définit A puis B, active la boucle et borne les positions à la durée', () => {
    const start = { a: null, b: null };
    expect(isAbLoopActive(start)).toBe(false);
    const a = defineLoopPointA(start, 5, 45);
    expect(a).toMatchObject({ ok: true, points: { a: 5, b: null }, active: false, error: null });
    const b = defineLoopPointB(a.points, 12.5, 45);
    expect(b).toMatchObject({ ok: true, points: { a: 5, b: 12.5 }, active: true, error: null });
    expect(isAbLoopActive(b.points)).toBe(true);
    expect(shouldTriggerAbLoop(b.points, 12.49)).toBe(false);
    expect(shouldTriggerAbLoop(b.points, 12.5)).toBe(true);
    expect(shouldTriggerAbLoop(b.points, 13, false)).toBe(false);
    expect(clearAbLoop()).toEqual({ a: null, b: null });
    expect(defineLoopPointB(clearAbLoop(), 9, 45).error).toMatch(/d’abord le point A/);
    const clampedA = defineLoopPointA(start, 99, 45);
    expect(clampedA.points.a).toBe(45);
  });

  it('refuse B avant A, B égal à A, A après B et les positions invalides', () => {
    const points = { a: 10, b: null };
    const beforeA = defineLoopPointB(points, 4, 45);
    expect(beforeA.ok).toBe(false);
    expect(beforeA.error).toMatch(/doit être placé après le point A/);
    expect(beforeA.points).toEqual({ a: 10, b: null });
    const nearlyEqual = defineLoopPointB(points, 10 + AB_LOOP_MIN_SECTION_SECONDS / 2, 45);
    expect(nearlyEqual.ok).toBe(false);
    expect(defineLoopPointA(points, Number.NaN, 45)).toMatchObject({
      ok: false,
      error: expect.stringContaining('invalide'),
    });
    const withB = { a: 10, b: 20 };
    const aAfterB = defineLoopPointA(withB, 21, 45);
    expect(aAfterB.ok).toBe(false);
    expect(aAfterB.error).toMatch(/doit précéder le point B/);
    expect(aAfterB.points).toEqual({ a: 10, b: 20 });
    expect(defineLoopPointB(points, Number.NaN, 45).ok).toBe(false);
  });
});
