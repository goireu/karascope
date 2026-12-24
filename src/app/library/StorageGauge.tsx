import { formatBytes, formatPercent } from '../../library';
import type { StorageUsage } from '../../storage/storageUsage';

export interface StorageGaugeProps {
  usage: StorageUsage;
  /** Identifiant de test personnalisable. */
  testId?: string;
  /** Masque le détail de repli pour les aperçus compacts. */
  compact?: boolean;
}

/** Jauge accessible de l'espace utilisé, avec mention explicite du repli local. */
export function StorageGauge({
  usage,
  testId = 'storage-gauge',
  compact = false,
}: StorageGaugeProps) {
  const percent = usage.ratio === null ? null : Math.round(usage.ratio * 100);
  const summary =
    usage.quotaBytes !== null && usage.ratio !== null
      ? `Espace utilisé : ${formatBytes(usage.usedBytes)} sur ${formatBytes(usage.quotaBytes)} (${formatPercent(usage.ratio)}).`
      : `Espace utilisé : ${formatBytes(usage.usedBytes)} (estimation locale).`;

  return (
    <div
      className={`storage-gauge${compact ? ' storage-gauge--compact' : ''}`}
      data-testid={testId}
      data-usage-source={usage.source}
      data-used-bytes={usage.usedBytes}
      data-quota-bytes={usage.quotaBytes ?? ''}
    >
      <p className="storage-gauge__summary">{summary}</p>
      {percent !== null ? (
        <div
          className="storage-gauge__track"
          role="meter"
          aria-label="Espace de stockage utilisé"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${formatBytes(usage.usedBytes)} sur ${formatBytes(usage.quotaBytes ?? 0)}`}
        >
          <span className="storage-gauge__fill" style={{ width: `${percent}%` }} />
        </div>
      ) : (
        <p className="storage-gauge__note" data-testid={`${testId}-fallback`}>
          {usage.fallbackReason ??
            'Estimation calculée à partir des fichiers audio stockés localement.'}
        </p>
      )}
      {usage.source === 'api' && !compact ? (
        <p className="storage-gauge__note">
          Estimation fournie par le navigateur ; elle inclut aussi le cache et peut varier.
        </p>
      ) : null}
      {usage.source === 'fallback' && percent !== null ? (
        <p className="storage-gauge__note">{usage.fallbackReason}</p>
      ) : null}
    </div>
  );
}
