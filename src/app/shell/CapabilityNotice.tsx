import { useMemo } from 'react';
import {
  describeCapabilityIssues,
  detectBrowserCapabilities,
  type BrowserCapabilities,
  type CapabilityKey,
} from '../browserSupport';

export interface CapabilityNoticeProps {
  /** Capacités à vérifier pour cette page (toutes par défaut). */
  required?: readonly CapabilityKey[];
  /** Capacités injectées en test ; détectées depuis le navigateur sinon. */
  capabilities?: BrowserCapabilities;
}

/**
 * Encart français non bloquant quand une API requise manque. Aucune détection
 * par agent utilisateur : seules les API réellement présentes sont contrôlées.
 */
export function CapabilityNotice({ required, capabilities }: CapabilityNoticeProps) {
  const issues = useMemo(
    () => describeCapabilityIssues(capabilities ?? detectBrowserCapabilities(), required),
    [capabilities, required],
  );
  if (issues.length === 0) return null;
  return (
    <div
      className="callout callout--warning capability-notice"
      role="note"
      data-testid="capability-notice"
    >
      <p>
        <strong>Compatibilité du navigateur.</strong> Certaines fonctions ne sont pas disponibles
        ici ; voici ce que vous pouvez faire.
      </p>
      <ul>
        {issues.map((issue) => (
          <li key={issue.key} data-capability={issue.key}>
            {issue.message}
          </li>
        ))}
      </ul>
    </div>
  );
}
