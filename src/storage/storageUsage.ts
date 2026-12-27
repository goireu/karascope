/** Estimation de l'espace de stockage local, avec repli sur les fichiers connus. */
export interface StorageUsage {
  /** Octets utilisés retenus (estimation du navigateur ou somme des fichiers locaux). */
  usedBytes: number;
  /** Quota estimé par le navigateur, ou null si indisponible. */
  quotaBytes: number | null;
  /** Part du quota utilisée dans [0, 1], ou null sans quota exploitable. */
  ratio: number | null;
  /** Origine de l'estimation affichée à l'utilisateur. */
  source: 'api' | 'fallback';
  /** Somme des tailles des fichiers audio stockés, toujours calculée localement. */
  localBytes: number;
  /** Explication française quand l'API d'estimation n'est pas disponible. */
  fallbackReason?: string;
}

export interface StorageEstimateLike {
  usage?: number;
  quota?: number;
}

export interface StorageManagerLike {
  estimate?: () => Promise<StorageEstimateLike>;
}

export interface StorageUsageOptions {
  /** API `navigator.storage` simulable dans les tests. */
  storageManager?: StorageManagerLike | null;
  /** Taille supplémentaire des blobs orphelins à inclure dans le repli. */
  extraBytes?: number;
}

function finiteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function defaultStorageManager(): StorageManagerLike | null {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage) {
      return navigator.storage as unknown as StorageManagerLike;
    }
  } catch {
    // Accès au stockage bloqué.
  }
  return null;
}

/** Tailles additionnelles (stems voix/instrumental) déclarées par un résumé. */
export interface SizedStems {
  vocalSize?: number;
  instrumentalSize?: number;
}

/** Calcule la somme des tailles audio (mix + stems voix/instrumental) des chansons. */
export function localFilesBytes(
  songs: readonly ({ audioSize: number } & SizedStems)[],
  extraBytes = 0,
): number {
  let total = 0;
  for (const song of songs) {
    if (finiteNonNegative(song.audioSize)) total += song.audioSize;
    if (finiteNonNegative(song.vocalSize)) total += song.vocalSize;
    if (finiteNonNegative(song.instrumentalSize)) total += song.instrumentalSize;
  }
  if (finiteNonNegative(extraBytes)) total += extraBytes;
  return total;
}

/**
 * Lit `navigator.storage.estimate()` quand elle existe, sinon retombe sur la
 * somme locale des blobs et le signale explicitement (`source: 'fallback'`).
 * Ne lève jamais d'exception.
 */
export async function measureStorageUsage(
  songs: readonly ({ audioSize: number } & SizedStems)[],
  options: StorageUsageOptions = {},
): Promise<StorageUsage> {
  const localBytes = localFilesBytes(songs, options.extraBytes ?? 0);
  const manager =
    options.storageManager === undefined ? defaultStorageManager() : options.storageManager;
  const fallback = (reason: string): StorageUsage => ({
    usedBytes: localBytes,
    quotaBytes: null,
    ratio: null,
    source: 'fallback',
    localBytes,
    fallbackReason: reason,
  });

  if (!manager || typeof manager.estimate !== 'function') {
    return fallback(
      "API d'estimation du navigateur indisponible : espace calculé à partir des fichiers audio stockés.",
    );
  }

  try {
    const estimate = await manager.estimate();
    const usage = estimate?.usage;
    if (!finiteNonNegative(usage)) {
      return fallback(
        "L'API d'estimation du navigateur n'a pas renvoyé de valeur exploitable : espace calculé à partir des fichiers audio stockés.",
      );
    }
    const quota = finiteNonNegative(estimate?.quota) && estimate.quota > 0 ? estimate.quota : null;
    return {
      usedBytes: usage,
      quotaBytes: quota,
      ratio: quota === null ? null : Math.min(1, Math.max(0, usage / quota)),
      source: 'api',
      localBytes,
    };
  } catch {
    return fallback(
      "API d'estimation du navigateur indisponible : espace calculé à partir des fichiers audio stockés.",
    );
  }
}

function frenchNumber(value: number, maximumFractionDigits: number): string {
  try {
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits }).format(value);
  } catch {
    return value.toFixed(maximumFractionDigits).replace('.', ',');
  }
}

/** Formate une taille en octets de façon lisible en français (Ko, Mo, Go). */
export function formatBytes(bytes: number): string {
  if (!finiteNonNegative(bytes)) return '0 octet';
  if (bytes < 1024) {
    const rounded = Math.round(bytes);
    return `${rounded} ${rounded > 1 ? 'octets' : 'octet'}`;
  }
  const units = ['Ko', 'Mo', 'Go', 'To'] as const;
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 1;
  const formatted = frenchNumber(value, digits).replace(/,(0+)$/, '');
  return `${formatted} ${units[unitIndex]}`;
}

/** Formate un pourcentage en français, borné dans [0, 100]. */
export function formatPercent(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return '—';
  const percent = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
  return `${percent} %`;
}
