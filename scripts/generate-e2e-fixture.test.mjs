// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  E2E_COUNTDOWN_LEAD_SECONDS,
  E2E_FIXTURE_AMPLITUDE,
  E2E_FIXTURE_NAME,
  buildE2eFixtureWav,
} from './generate-e2e-fixture.mjs';

describe('fixture E2E micro factice (#36)', () => {
  it('est déterministe et identique au fichier versionné', () => {
    const first = buildE2eFixtureWav();
    const second = buildE2eFixtureWav();
    expect(Buffer.compare(first.wav, second.wav)).toBe(0);
    const committed = readFileSync(new URL(`../e2e/fixtures/${E2E_FIXTURE_NAME}`, import.meta.url));
    expect(Buffer.compare(first.wav, committed)).toBe(0);
  });

  it('décrit un WAV PCM mono 48 kHz 16 bits avec silence de compte à rebours puis des notes', () => {
    const fixture = buildE2eFixtureWav();
    expect(fixture.wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(fixture.wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(fixture.wav.readUInt16LE(20)).toBe(1);
    expect(fixture.wav.readUInt16LE(22)).toBe(1);
    expect(fixture.wav.readUInt32LE(24)).toBe(48000);
    expect(fixture.wav.readUInt16LE(34)).toBe(16);
    const dataBytes = fixture.wav.readUInt32LE(40);
    expect(dataBytes).toBe(fixture.wav.length - 44);
    const sampleCount = dataBytes / 2;
    expect(sampleCount).toBe(Math.ceil((E2E_COUNTDOWN_LEAD_SECONDS + 45 + 0.5) * 48000));
    // Silence avant le compte à rebours (première seconde).
    let maxLead = 0;
    for (let i = 0; i < 48000; i += 1) {
      maxLead = Math.max(maxLead, Math.abs(fixture.wav.readInt16LE(44 + i * 2)));
    }
    expect(maxLead).toBe(0);
    // Première note C4 après le silence de 3 s + 2,5 s de partition.
    const firstNoteStart = Math.round((E2E_COUNTDOWN_LEAD_SECONDS + 2.5) * 48000);
    let maxNote = 0;
    for (let i = 0; i < 4000; i += 1) {
      maxNote = Math.max(maxNote, Math.abs(fixture.wav.readInt16LE(44 + (firstNoteStart + i) * 2)));
    }
    expect(maxNote / 32767).toBeGreaterThan(E2E_FIXTURE_AMPLITUDE * 0.4);
    expect(fixture.noteStartsSeconds[0]).toMatchObject({ midi: 60, start: 5.5 });
    expect(fixture.noteStartsSeconds.some((note) => note.midi === 62)).toBe(true);
  });
});
