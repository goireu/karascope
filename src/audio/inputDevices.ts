/** Périphérique d'entrée audio lisible par l'utilisateur. */
export interface AudioInputDeviceInfo {
  deviceId: string;
  label: string;
  isDefault: boolean;
}

export interface MediaDeviceInfoLike {
  deviceId?: string;
  kind?: string;
  label?: string;
}

export interface InputDevicesResult {
  devices: AudioInputDeviceInfo[];
  /** Message français explicatif quand l'énumération est indisponible ou échoue. */
  error: string | null;
}

export interface ListInputDevicesOptions {
  /** Énumération remplaçable dans les tests. */
  enumerateDevices?: () => Promise<MediaDeviceInfoLike[]>;
}

function defaultEnumerate(): (() => Promise<MediaDeviceInfoLike[]>) | null {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.enumerateDevices === 'function'
    ) {
      return () => navigator.mediaDevices.enumerateDevices() as Promise<MediaDeviceInfoLike[]>;
    }
  } catch {
    // Accès aux médias bloqué.
  }
  return null;
}

/**
 * Liste les entrées audio sans demander l'autorisation du micro.
 * Les libellés vides (avant autorisation) sont remplacés par un nom générique lisible.
 */
export async function listAudioInputDevices(
  options: ListInputDevicesOptions = {},
): Promise<InputDevicesResult> {
  const enumerate = options.enumerateDevices ?? defaultEnumerate();
  if (!enumerate) {
    return {
      devices: [],
      error:
        "La liste détaillée des micros n'est pas disponible dans ce navigateur ; le micro par défaut du système sera utilisé.",
    };
  }
  try {
    const raw = await enumerate();
    const seen = new Set<string>();
    const devices: AudioInputDeviceInfo[] = [];
    let unnamedIndex = 0;
    for (const device of Array.isArray(raw) ? raw : []) {
      if (device.kind && device.kind !== 'audioinput') continue;
      const id = typeof device.deviceId === 'string' ? device.deviceId.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unnamedIndex += 1;
      const label =
        typeof device.label === 'string' && device.label.trim().length > 0
          ? device.label.trim()
          : `Micro ${unnamedIndex} (nom complet après autorisation)`;
      devices.push({ deviceId: id, label, isDefault: id === 'default' });
    }
    devices.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    return { devices, error: null };
  } catch {
    return {
      devices: [],
      error:
        "La liste des micros n'a pas pu être lue. Le micro par défaut du système reste utilisable.",
    };
  }
}
