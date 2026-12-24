/**
 * Règles pures de la boucle A-B (#63).
 * Les points sont exprimés en secondes de lecture, bornés à [0, durée].
 */

export interface AbLoopPoints {
  a: number | null;
  b: number | null;
}

export type AbLoopPointResult =
  | { ok: true; points: AbLoopPoints; active: boolean; error: null }
  | { ok: false; points: AbLoopPoints; active: boolean; error: string };

export const AB_LOOP_MIN_SECTION_SECONDS = 0.05;
export const AB_LOOP_FADE_MS = 12;

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : null;
}

function clampToDuration(value: number, duration: number): number {
  const max = finiteNonNegative(duration) ?? 0;
  return Math.min(max, Math.max(0, value));
}

export function isAbLoopActive(points: AbLoopPoints): boolean {
  return (
    typeof points.a === 'number' &&
    typeof points.b === 'number' &&
    Number.isFinite(points.a) &&
    Number.isFinite(points.b) &&
    points.b - points.a >= AB_LOOP_MIN_SECTION_SECONDS
  );
}

/** Définit A à la position courante ; refuse un A situé après ou sur B. */
export function defineLoopPointA(
  points: AbLoopPoints,
  positionSeconds: number,
  duration: number,
): AbLoopPointResult {
  const raw = finiteNonNegative(positionSeconds);
  if (raw === null) {
    return {
      ok: false,
      points: { ...points },
      active: isAbLoopActive(points),
      error: 'Position courante invalide pour définir le point A.',
    };
  }
  const a = clampToDuration(raw, duration);
  if (points.b !== null && points.b - a < AB_LOOP_MIN_SECTION_SECONDS) {
    return {
      ok: false,
      points: { ...points },
      active: isAbLoopActive(points),
      error:
        'Impossible de définir A : le point A doit précéder le point B. Effacez la boucle ou choisissez une position avant B.',
    };
  }
  const next = { a, b: points.b };
  return { ok: true, points: next, active: isAbLoopActive(next), error: null };
}

/** Définit B à la position courante ; exige un A défini strictement avant B. */
export function defineLoopPointB(
  points: AbLoopPoints,
  positionSeconds: number,
  duration: number,
): AbLoopPointResult {
  const raw = finiteNonNegative(positionSeconds);
  if (raw === null) {
    return {
      ok: false,
      points: { ...points },
      active: isAbLoopActive(points),
      error: 'Position courante invalide pour définir le point B.',
    };
  }
  if (points.a === null) {
    return {
      ok: false,
      points: { ...points },
      active: false,
      error: 'Définissez d’abord le point A avant de définir le point B.',
    };
  }
  const b = clampToDuration(raw, duration);
  if (b - points.a < AB_LOOP_MIN_SECTION_SECONDS) {
    return {
      ok: false,
      points: { ...points },
      active: isAbLoopActive(points),
      error: 'Le point B doit être placé après le point A (section trop courte ou inversée).',
    };
  }
  const next = { a: points.a, b };
  return { ok: true, points: next, active: true, error: null };
}

export function clearAbLoop(): AbLoopPoints {
  return { a: null, b: null };
}

/**
 * Vrai si la lecture courante a atteint B et doit déclencher le retour vers A.
 * Tolérance nulle : dès que position >= B en lecture active.
 */
export function shouldTriggerAbLoop(
  points: AbLoopPoints,
  positionSeconds: number,
  active = true,
): boolean {
  if (!active || !isAbLoopActive(points)) return false;
  return positionSeconds >= (points.b ?? Number.POSITIVE_INFINITY);
}
