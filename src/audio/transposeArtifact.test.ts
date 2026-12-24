import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface ArtifactCase {
  semitones: number;
  before: { durationSeconds: number; sampleRate: number; rms: number };
  after: { durationSeconds: number; sampleRate: number; rms: number };
  addedLatencyMs: number;
  accepted: boolean;
}

interface ToneCase {
  semitones: number;
  expectedHz: number;
  measuredHz: number;
  centsError: number;
  accepted: boolean;
}

interface Artifact {
  schemaVersion: number;
  tempoPreserved: boolean;
  addedPlaybackLatencyMs: number;
  acceptedCriteria: { maxDurationDriftSeconds: number; maxPitchErrorCents: number };
  cases: ArtifactCase[];
  toneReference: ToneCase[];
  allAccepted: boolean;
}

const artifact = JSON.parse(
  readFileSync(resolve(process.cwd(), 'docs/transpose-validation.json'), 'utf8'),
) as Artifact;

describe('Artefacts comparatifs de transposition avant/après (#61)', () => {
  it('consigne des mesures acceptées pour +2/−3/+6/−6 sans dérive de durée', () => {
    expect(artifact.schemaVersion).toBe(1);
    expect(artifact.tempoPreserved).toBe(true);
    expect(artifact.addedPlaybackLatencyMs).toBe(0);
    expect(artifact.allAccepted).toBe(true);
    expect(artifact.cases.map((item) => item.semitones)).toEqual([2, -3, 6, -6]);
    for (const item of artifact.cases) {
      expect(item.accepted, `${item.semitones} demi-tons`).toBe(true);
      expect(
        Math.abs(item.after.durationSeconds - item.before.durationSeconds),
        `${item.semitones} durée`,
      ).toBeLessThanOrEqual(artifact.acceptedCriteria.maxDurationDriftSeconds);
      expect(item.after.sampleRate).toBe(item.before.sampleRate);
      expect(item.after.rms).toBeGreaterThan(0.005);
      expect(item.addedLatencyMs).toBe(0);
    }
  });

  it('valide l’écart en cents du ton de référence sous 25 cents', () => {
    expect(artifact.toneReference.map((item) => item.semitones)).toEqual([2, -3, 6, -6]);
    for (const item of artifact.toneReference) {
      expect(item.accepted, `${item.semitones} demi-tons`).toBe(true);
      expect(item.centsError).toBeLessThanOrEqual(artifact.acceptedCriteria.maxPitchErrorCents);
      expect(Math.abs(item.measuredHz - item.expectedHz)).toBeLessThan(2);
    }
  });
});
