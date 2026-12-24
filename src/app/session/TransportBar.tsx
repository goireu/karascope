import { useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { MOBILE_LATENCY_BOUNDS, MOBILE_LATENCY_STEP_MS } from '../../audio/latency';
import type { OctaveShift } from '../../storage/preferences';
import type { SessionController, SessionSnapshot } from '../../session/controller';
import { Button, Select, buttonClassName } from '../../ui';
import { IconSliders } from '../shell/icons';
import { restartSession } from './actions';
import { effectiveShiftLabel, formatTime } from './format';

export interface TransportBarProps {
  controller: SessionController;
  snapshot: SessionSnapshot;
  compact?: boolean;
}

function TransportProgress({
  controller,
  snapshot,
}: {
  controller: SessionController;
  snapshot: SessionSnapshot;
}) {
  const live = useSyncExternalStore(
    controller.subscribeLive,
    controller.getLiveSnapshot,
    controller.getLiveSnapshot,
  );
  const duration = live.duration > 0 ? live.duration : snapshot.duration;
  const max = Math.max(0.1, duration);
  const position = Math.min(duration > 0 ? duration : max, Math.max(0, live.position));
  const seekDisabled =
    snapshot.status === 'loading' ||
    snapshot.status === 'error' ||
    snapshot.status === 'ended' ||
    duration <= 0;

  return (
    <div className="session-progress" data-testid="session-progress-group">
      <span className="session-progress__time" data-testid="session-time-current">
        {formatTime(position)}
      </span>
      <input
        className="session-range session-progress__range"
        type="range"
        aria-label="Position de lecture"
        min={0}
        max={max}
        step={0.1}
        value={position}
        disabled={seekDisabled}
        aria-valuetext={`${formatTime(position)} sur ${formatTime(duration)}`}
        data-testid="session-progress"
        onChange={(event) => controller.seek(Number(event.target.value))}
      />
      <span className="session-progress__time" data-testid="session-time-duration">
        {formatTime(duration)}
      </span>
    </div>
  );
}

function mainButtonLabel(snapshot: SessionSnapshot): string {
  if (snapshot.starting) return 'Ouverture du micro…';
  switch (snapshot.status) {
    case 'ready':
      return 'Démarrer la session';
    case 'countdown':
    case 'playing':
      return 'Mettre en pause';
    case 'paused':
      return 'Reprendre';
    case 'ended':
      return 'Rejouer';
    case 'loading':
      return 'Chargement…';
    case 'error':
      return 'Indisponible';
  }
}

/** Contrôles de transport, réglages de session et raccourcis clavier documentés. */
export function TransportBar({ controller, snapshot, compact = false }: TransportBarProps) {
  const status = snapshot.status;
  const mainDisabled = status === 'loading' || status === 'error' || snapshot.starting;
  const restartDisabled = status === 'loading' || status === 'error';
  const hasCurve = Boolean(snapshot.song?.hasPitchCurve);

  const onMainClick = () => {
    if (status === 'ended') {
      void controller.replay();
      return;
    }
    void controller.togglePlayPause();
  };

  const onRestartClick = () => {
    restartSession(controller);
  };

  const onOctaveChange = (value: string) => {
    if (value === 'auto') controller.setOctaveMode('auto');
    else if (value === '-12' || value === '0' || value === '12') {
      controller.setOctaveMode(Number(value) as OctaveShift);
    }
  };

  return (
    <section className="session-transport" aria-labelledby="session-transport-title">
      <div className="session-transport__top">
        <div>
          <p className="eyebrow">Transport</p>
          <h2 id="session-transport-title">Lecture & réglages</h2>
        </div>
        <div className="session-transport__actions">
          <Button
            variant="primary"
            onClick={onMainClick}
            disabled={mainDisabled}
            data-testid="session-toggle"
            aria-keyshortcuts="Space"
          >
            {mainButtonLabel(snapshot)}
          </Button>
          <Button
            variant="secondary"
            onClick={onRestartClick}
            disabled={restartDisabled}
            data-testid="session-restart"
            aria-keyshortcuts="R"
          >
            Recommencer
          </Button>
          <Link to="/reglages" className={buttonClassName('ghost', 'sm')}>
            <IconSliders size={16} />
            Ouvrir les Réglages
          </Link>
        </div>
      </div>

      <TransportProgress controller={controller} snapshot={snapshot} />

      {compact ? (
        <div className="session-latency-compact" data-testid="session-latency-control">
          <label htmlFor="session-latency-compact" className="session-field__label">
            Décalage de latence (±{MOBILE_LATENCY_BOUNDS.maxMs} ms)
          </label>
          <div className="session-latency-compact__row">
            <input
              id="session-latency-compact"
              className="session-range"
              type="range"
              min={MOBILE_LATENCY_BOUNDS.minMs}
              max={MOBILE_LATENCY_BOUNDS.maxMs}
              step={MOBILE_LATENCY_STEP_MS}
              value={snapshot.latencyOffsetMs}
              aria-valuetext={`${snapshot.latencyOffsetMs} millisecondes`}
              data-testid="session-latency"
              onChange={(event) => controller.setLatencyOffsetMs(Number(event.target.value))}
            />
            <span className="session-latency-compact__value" data-testid="session-latency-value">
              {snapshot.latencyOffsetMs} ms
            </span>
          </div>
          <p className="session-latency-compact__hint">
            Écouteurs filaires conseillés ; le Bluetooth ajoute souvent 150 à 250 ms.
          </p>
        </div>
      ) : null}

      <div className="session-settings-row">
        <Select
          id="session-octave"
          label="Comparaison à l’octave"
          options={[
            { value: 'auto', label: 'Automatique' },
            { value: '-12', label: 'Une octave en dessous (−12)' },
            { value: '0', label: 'Aucune transposition (0)' },
            { value: '12', label: 'Une octave au-dessus (+12)' },
          ]}
          value={String(snapshot.octaveMode)}
          onChange={(event) => onOctaveChange(event.target.value)}
          hint={
            snapshot.octaveMode === 'auto'
              ? `Décalage automatique effectif : ${effectiveShiftLabel(snapshot.effectiveOctaveShift)}.`
              : 'Le décalage s’applique à votre voix et à la justesse, jamais aux notes cibles.'
          }
          data-testid="session-octave"
        />

        <div className="session-curve-setting">
          <label className="session-checkbox" htmlFor="session-show-curve">
            <input
              id="session-show-curve"
              type="checkbox"
              checked={snapshot.showOriginalPitchCurve}
              disabled={!hasCurve}
              aria-describedby={!hasCurve ? 'session-curve-absent' : undefined}
              onChange={(event) => controller.setShowOriginalPitchCurve(event.target.checked)}
              data-testid="session-show-curve"
            />
            <span>Afficher la voix d’origine (courbe F0)</span>
          </label>
          {!hasCurve ? (
            <p className="session-curve-setting__hint" id="session-curve-absent">
              Aucune courbe d’origine dans cette partition.
            </p>
          ) : (
            <p className="session-curve-setting__hint">
              Pointillés fins derrière les notes et votre trace ; l’état est enregistré.
            </p>
          )}
        </div>
      </div>

      <p className="session-transport__shortcuts" data-testid="session-shortcuts">
        Raccourcis : <kbd>Espace</kbd> lecture/pause · <kbd>←</kbd> <kbd>→</kbd> ±5 s · <kbd>R</kbd>{' '}
        recommencer. Les raccourcis sont inactifs dans les champs de saisie.
      </p>
    </section>
  );
}
