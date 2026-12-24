import type { OctaveShift } from '../../storage/preferences';

/** Formate une durée en secondes au format m:ss (ou h:mm:ss au-delà d’une heure). */
export function formatTime(seconds: number): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const two = (value: number) => String(value).padStart(2, '0');
  if (hours > 0) return `${hours}:${two(minutes)}:${two(secs)}`;
  return `${minutes}:${two(secs)}`;
}

/** Formate un écart signé en cents avec le signe et l’unité française. */
export function formatCents(cents: number | null): string {
  if (cents === null || typeof cents !== 'number' || !Number.isFinite(cents)) return '—';
  const rounded = Math.round(cents);
  if (rounded === 0) return '0 cent';
  if (rounded > 0) return `+${rounded} cents`;
  return `−${Math.abs(rounded)} cents`;
}

/** Formate la position de l’aiguille sur la jauge −50…+50 en pourcentage brut. */
export function formatNeedlePercent(percent: number | null): string {
  if (percent === null || !Number.isFinite(percent)) return '';
  return percent.toFixed(1);
}

export function octaveLabel(mode: OctaveShift): string {
  switch (mode) {
    case -12:
      return '−12 (une octave en dessous)';
    case 0:
      return '0 (aucune transposition)';
    case 12:
      return '+12 (une octave au-dessus)';
    default:
      return 'Automatique';
  }
}

export function effectiveShiftLabel(shift: -12 | 0 | 12): string {
  if (shift === -12) return '−12 demi-tons';
  if (shift === 12) return '+12 demi-tons';
  return '0 demi-ton';
}

export function noteLabel(label: string | null | undefined): string {
  return typeof label === 'string' && label.trim().length > 0 ? label : '—';
}
