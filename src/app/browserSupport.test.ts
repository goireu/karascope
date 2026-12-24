import { describe, expect, it } from 'vitest';
import {
  describeCapabilityIssues,
  detectBrowserCapabilities,
  type CapabilityEnvironment,
} from './browserSupport';

function fullEnvironment(): CapabilityEnvironment {
  return {
    audioContext: class {},
    audioWorkletNode: class {},
    mediaDevices: { getUserMedia: () => undefined },
    canvasGetContext: () => undefined,
    serviceWorker: {},
    wakeLock: {},
  };
}

describe('détection de fonctionnalités — Safari et repli (#47)', () => {
  it('ne signale aucun problème quand toutes les API sont présentes', () => {
    const capabilities = detectBrowserCapabilities(fullEnvironment());
    expect(capabilities).toEqual({
      audioContext: true,
      microphone: true,
      audioWorklet: true,
      canvas2d: true,
      serviceWorker: true,
      wakeLock: true,
    });
    expect(describeCapabilityIssues(capabilities)).toEqual([]);
  });

  it('accepte webkitAudioContext et signale une API manquante en français', () => {
    const capabilities = detectBrowserCapabilities({
      ...fullEnvironment(),
      audioContext: undefined,
      webkitAudioContext: class {},
      audioWorkletNode: undefined,
      mediaDevices: {},
      canvasGetContext: undefined,
    });
    expect(capabilities.audioContext).toBe(true);
    expect(capabilities.audioWorklet).toBe(false);
    expect(capabilities.microphone).toBe(false);
    expect(capabilities.canvas2d).toBe(false);

    const issues = describeCapabilityIssues(capabilities, [
      'audioContext',
      'microphone',
      'audioWorklet',
      'canvas2d',
    ]);
    expect(issues.map((issue) => issue.key)).toEqual(['microphone', 'audioWorklet', 'canvas2d']);
    for (const issue of issues) {
      expect(issue.message).toMatch(/navigateur récent/);
      expect(issue.message).toContain('Chrome, Edge, Firefox ou Safari');
    }
    expect(issues.find((issue) => issue.key === 'canvas2d')?.message).toContain(
      'indications de note restent disponibles',
    );
  });

  it('évite le doublon AudioWorklet quand Web Audio est absent et recommande un navigateur', () => {
    const capabilities = detectBrowserCapabilities({});
    const issues = describeCapabilityIssues(capabilities, ['audioContext', 'audioWorklet']);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ key: 'audioContext' });
    expect(issues[0]?.message).toContain('Web Audio');
    expect(issues[0]?.message).toContain('HTTPS ou sur localhost');

    const offline = describeCapabilityIssues(capabilities, ['serviceWorker', 'wakeLock']);
    expect(offline.find((issue) => issue.key === 'serviceWorker')?.message).toContain(
      'reste utilisable avec une connexion',
    );
    expect(offline.find((issue) => issue.key === 'wakeLock')?.message).toContain('écran');
  });
});
