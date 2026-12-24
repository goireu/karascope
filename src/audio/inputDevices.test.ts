import { afterEach, describe, expect, it, vi } from 'vitest';
import { listAudioInputDevices } from './inputDevices';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('énumération des micros (#40)', () => {
  it('filtre les entrées audio, déduplique, nomme les micros masqués et trie le défaut en premier', async () => {
    const enumerateDevices = vi.fn(async () => [
      { deviceId: 'mic-2', kind: 'audioinput', label: 'Micro USB' },
      { deviceId: 'cam', kind: 'videoinput', label: 'Caméra' },
      { deviceId: 'mic-2', kind: 'audioinput', label: 'Doublon' },
      { deviceId: 'mic-3', kind: 'audioinput', label: '   ' },
      { deviceId: 'default', kind: 'audioinput', label: 'Micro par défaut' },
      { kind: 'audioinput', label: 'Sans identifiant' },
    ]);
    const result = await listAudioInputDevices({ enumerateDevices });
    expect(result.error).toBeNull();
    expect(result.devices).toEqual([
      { deviceId: 'default', label: 'Micro par défaut', isDefault: true },
      { deviceId: 'mic-2', label: 'Micro USB', isDefault: false },
      { deviceId: 'mic-3', label: 'Micro 2 (nom complet après autorisation)', isDefault: false },
    ]);
  });

  it('retourne une erreur française si l’API est absente ou échoue', async () => {
    vi.stubGlobal('navigator', { mediaDevices: undefined });
    const absent = await listAudioInputDevices();
    expect(absent.devices).toEqual([]);
    expect(absent.error).toMatch(/liste détaillée des micros n'est pas disponible/);

    const failed = await listAudioInputDevices({
      enumerateDevices: async () => {
        throw new Error('refus');
      },
    });
    expect(failed.devices).toEqual([]);
    expect(failed.error).toMatch(/n'a pas pu être lue/);
  });
});
