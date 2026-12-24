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

  const transposeOptions = [
    { value: '0', label: '0 — tonalité d’origine' },
    ...Array.from({ length: 6 }, (_, index) => index + 1).map((semitone) => ({
      value: String(semitone),
      label: `+${semitone} demi-ton${semitone > 1 ? 's' : ''} (plus aigu)`,
    })),
    ...Array.from({ length: 6 }, (_, index) => -(index + 1)).map((semitone) => ({
      value: String(semitone),
      label: `${semitone} demi-ton${Math.abs(semitone) > 1 ? 's' : ''} (plus grave)`,
    })),
  ];
  const transposeDisabled =
    status === 'loading' ||
    status === 'error' ||
    status === 'ended' ||
    snapshot.transposePending ||
    !snapshot.transposeSupported;
  const loopUnavailable = status === 'loading' || status === 'error' || status === 'ended';
  const loopDefineDisabled = loopUnavailable || snapshot.loopCountdown !== null;
  const loopClearDisabled = loopUnavailable || (snapshot.loopA === null && snapshot.loopB === null);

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

      <div
        className="session-transpose-setting"
        data-testid="session-transpose-setting"
        data-transpose-semitones={snapshot.transposeSemitones}
        data-transpose-pending={snapshot.transposePending ? 'true' : 'false'}
        data-transpose-supported={snapshot.transposeSupported ? 'true' : 'false'}
      >
        <Select
          id="session-transpose"
          label="Transposition de la musique et des notes (−6 à +6 demi-tons)"
          options={transposeOptions}
          value={String(snapshot.transposeSemitones)}
          disabled={transposeDisabled}
          onChange={(event) => void controller.setTransposeSemitones(Number(event.target.value))}
          data-testid="session-transpose"
        />
        <p
          className={`session-transpose-setting__status${snapshot.transposeError ? ' session-transpose-setting__status--error' : ''}`}
          data-testid="transpose-status"
          role="status"
          aria-live="polite"
        >
          {snapshot.transposeStatusMessage}
        </p>
        {!snapshot.transposeSupported ? (
          <p className="session-transpose-setting__hint" data-testid="transpose-fallback">
            Repli : la chanson reste entièrement jouable à la tonalité d’origine, sans envoi réseau
            ni modification du fichier.
          </p>
        ) : null}
      </div>

      <section
        className="session-loop-setting"
        aria-labelledby="session-loop-title"
        data-testid="session-loop"
        data-loop-a={snapshot.loopA ?? ''}
        data-loop-b={snapshot.loopB ?? ''}
        data-loop-active={snapshot.loopActive ? 'true' : 'false'}
        data-loop-countdown={snapshot.loopCountdown ?? ''}
      >
        <div className="session-loop-setting__head">
          <div>
            <h3 id="session-loop-title">Boucle A-B</h3>
            <p className="panel__hint">
              Répétez un passage difficile sans relancer la chanson. Les points restent actifs
              jusqu’à leur effacement ou la sortie de la session.
            </p>
          </div>
          <span className="pill" data-testid="loop-status">
            {snapshot.loopActive ? 'Boucle active' : 'Boucle inactive'}
          </span>
        </div>
        <div className="session-loop-setting__actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => controller.setLoopA()}
            disabled={loopDefineDisabled}
            aria-keyshortcuts="A"
            data-testid="loop-set-a"
          >
            Définir A
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => controller.setLoopB()}
            disabled={loopDefineDisabled}
            aria-keyshortcuts="B"
            data-testid="loop-set-b"
          >
            Définir B
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => controller.clearAbLoop()}
            disabled={loopClearDisabled}
            aria-keyshortcuts="X"
            data-testid="loop-clear"
          >
            Effacer la boucle
          </Button>
        </div>
        <dl className="session-loop-setting__points">
          <div>
            <dt>Point A</dt>
            <dd data-testid="loop-a-value">
              {snapshot.loopA === null ? 'Non défini' : formatTime(snapshot.loopA)}
            </dd>
          </div>
          <div>
            <dt>Point B</dt>
            <dd data-testid="loop-b-value">
              {snapshot.loopB === null ? 'Non défini' : formatTime(snapshot.loopB)}
            </dd>
          </div>
        </dl>
        {snapshot.loopCountdown !== null ? (
          <p
            className="session-loop-setting__countdown"
            role="status"
            data-testid="loop-return-status"
          >
            Retour au point A dans {snapshot.loopCountdown}…
          </p>
        ) : null}
        {snapshot.loopError ? (
          <p className="session-loop-setting__error" role="alert" data-testid="loop-error">
            {snapshot.loopError}
          </p>
        ) : null}
        <p className="session-loop-setting__hint">
          Repères sur le couloir : <strong>A</strong> triangle + trait continu, <strong>B</strong>{' '}
          carré + pointillés (lisibles sans la couleur). Retour à A avec fondu bref après le compte
          à rebours.
        </p>
      </section>

      <p className="session-transport__shortcuts" data-testid="session-shortcuts">
        Raccourcis : <kbd>Espace</kbd> lecture/pause · <kbd>←</kbd> <kbd>→</kbd> ±5 s · <kbd>R</kbd>{' '}
        recommencer · <kbd>A</kbd> définir A · <kbd>B</kbd> définir B · <kbd>X</kbd> effacer la
        boucle. Les raccourcis sont inactifs dans les champs de saisie.
      </p>
    </section>
  );
}
