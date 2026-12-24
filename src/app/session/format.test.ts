import { describe, expect, it } from 'vitest';
import {
  effectiveShiftLabel,
  formatCents,
  formatNeedlePercent,
  formatTime,
  noteLabel,
  octaveLabel,
} from './format';

describe('formatage de la session', () => {
  it('formate les durées en m:ss et gère les valeurs invalides', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(45)).toBe('0:45');
    expect(formatTime(125.9)).toBe('2:05');
    expect(formatTime(3661)).toBe('1:01:01');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(-5)).toBe('0:00');
  });

  it('formate les cents signés', () => {
    expect(formatCents(null)).toBe('—');
    expect(formatCents(0)).toBe('0 cent');
    expect(formatCents(20)).toBe('+20 cents');
    expect(formatCents(-40)).toBe('−40 cents');
    expect(formatCents(Number.NaN)).toBe('—');
  });

  it('formate l’aiguille, l’octave et les étiquettes de note', () => {
    expect(formatNeedlePercent(110)).toBe('110.0');
    expect(formatNeedlePercent(null)).toBe('');
    expect(octaveLabel('auto')).toContain('Automatique');
    expect(octaveLabel(-12)).toContain('−12');
    expect(octaveLabel(0)).toContain('0');
    expect(octaveLabel(12)).toContain('+12');
    expect(effectiveShiftLabel(12)).toContain('+12');
    expect(effectiveShiftLabel(0)).toContain('0');
    expect(effectiveShiftLabel(-12)).toContain('−12');
    expect(noteLabel('Do4')).toBe('Do4');
    expect(noteLabel(null)).toBe('—');
    expect(noteLabel('  ')).toBe('—');
  });
});
