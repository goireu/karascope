import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LocalPerformanceRecorder,
  isRecordingSupported,
  pickRecordingMimeType,
  recordingExtensionForMimeType,
  revokeRecordingUrl,
} from './recording';

class FakeMediaRecorder {
  static supported = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus'];
  static isTypeSupported = vi.fn((type: string) => FakeMediaRecorder.supported.includes(type));
  state = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: { error?: unknown }) => void) | null = null;
  chunks: Blob[] = [];

  start = vi.fn(() => {
    this.state = 'recording';
  });
  stop = vi.fn(() => {
    this.state = 'inactive';
    for (const data of this.chunks) this.ondataavailable?.({ data });
    this.onstop?.();
  });
}

function installFakeRecorder(): void {
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:local-recording'),
      revokeObjectURL: vi.fn(),
    }),
  );
}

const fakeStream = { id: 'stream' } as unknown as MediaStream;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Enregistrement local — détection et cycle de vie (#64)', () => {
  it('détecte MediaRecorder, choisit un type MIME et l’extension correspondante', () => {
    vi.stubGlobal('MediaRecorder', undefined);
    expect(isRecordingSupported()).toBe(false);
    expect(pickRecordingMimeType()).toBe('');
    installFakeRecorder();
    expect(isRecordingSupported()).toBe(true);
    expect(pickRecordingMimeType()).toBe('audio/webm;codecs=opus');
    expect(recordingExtensionForMimeType('audio/webm;codecs=opus')).toBe('webm');
    expect(recordingExtensionForMimeType('audio/ogg;codecs=opus')).toBe('ogg');
    expect(recordingExtensionForMimeType('audio/mp4')).toBe('m4a');
    expect(recordingExtensionForMimeType('audio/wav')).toBe('wav');
    expect(recordingExtensionForMimeType('application/octet-stream')).toBe('webm');
  });

  it('collecte les fragments, produit un Blob local et révoque son URL', async () => {
    installFakeRecorder();
    const constructed: FakeMediaRecorder[] = [];
    const Original = FakeMediaRecorder;
    vi.stubGlobal(
      'MediaRecorder',
      class extends Original {
        constructor() {
          super();
          constructed.push(this);
        }
      },
    );
    const recorder = new LocalPerformanceRecorder(fakeStream, { now: () => 1000 });
    recorder.start();
    const instance = constructed[0]!;
    expect(instance.start).toHaveBeenCalledWith(250);
    instance.chunks = [new Blob(['voix locale'], { type: 'audio/webm' })];
    const result = await recorder.stop();
    expect(result).not.toBeNull();
    expect(result).toMatchObject({
      url: 'blob:local-recording',
      mimeType: 'audio/webm;codecs=opus',
      extension: 'webm',
    });
    expect(result?.size).toBeGreaterThan(0);
    expect(result?.fileName).toMatch(/^performance-karascope-\d+\.webm$/);
    revokeRecordingUrl(result?.url);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local-recording');
    revokeRecordingUrl(null);
  });

  it('ne produit pas de fichier vide et annule proprement', async () => {
    installFakeRecorder();
    const recorder = new LocalPerformanceRecorder(fakeStream);
    recorder.start();
    const empty = await recorder.stop();
    expect(empty).toBeNull();

    const cancelled = new LocalPerformanceRecorder(fakeStream);
    cancelled.start();
    cancelled.cancel();
    await expect(cancelled.stop()).resolves.toBeNull();
  });
});
