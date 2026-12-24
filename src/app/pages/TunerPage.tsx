import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  TunerEngine,
  TUNER_HISTORY_WINDOW_MS,
  type TunerController,
  type TunerHistoryPoint,
  type TunerSnapshot,
  type TunerStatus,
} from '../../audio/tunerEngine';
import { Button, buttonClassName, Select } from '../../ui';
import { CapabilityNotice } from '../shell/CapabilityNotice';
import { IconArrowRight, IconInfo, IconMic, IconVoice } from '../shell/icons';

export interface TunerPageProps {
  /** Fabrique de contrôleur, remplaçable dans les tests. */
  engineFactory?: () => TunerController;
}

const STATUS_LABELS: Record<TunerStatus, string> = {
  idle: 'Micro arrêté',
  starting: 'Démarrage…',
  listening: 'Micro à l’écoute',
  stopping: 'Arrêt…',
  error: 'Erreur micro',
};

const EMPTY_SNAPSHOT: TunerSnapshot = {
  status: 'idle',
  error: null,
  permission: 'unknown',
  devices: [],
  selectedDeviceId: null,
  level: 0,
  clarity: 0,
  pitch: null,
  history: [],
  sensitivity: 0.5,
};

function formatCents(cents: number | null): string {
  if (cents === null || !Number.isFinite(cents)) return '—';
  const rounded = Math.round(cents);
  if (rounded > 0) return `+${rounded} cents`;
  if (rounded < 0) return `${rounded} cents`;
  return '0 cent';
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0 %';
  return `${Math.round(Math.min(1, Math.max(0, value)) * 100)} %`;
}

function HistoryGraph({ points }: { points: readonly TunerHistoryPoint[] }) {
  const voicePoints = points.filter((point) => point.midi !== null && point.state === 'voice');
  const latestTime = points.length > 0 ? (points[points.length - 1]?.timeMs ?? 0) : 0;
  const windowStart = latestTime - TUNER_HISTORY_WINDOW_MS;
  const toX = (timeMs: number): number =>
    Math.min(100, Math.max(0, ((timeMs - windowStart) / TUNER_HISTORY_WINDOW_MS) * 100));
  const toY = (midi: number): number => {
    const clamped = Math.min(84, Math.max(48, midi));
    return 38 - ((clamped - 48) / 36) * 34;
  };

  const segments: { x: number; y: number }[][] = [];
  let currentSegment: { x: number; y: number }[] = [];
  let previousTime: number | null = null;
  for (const point of points) {
    if (point.midi === null || point.state !== 'voice') {
      if (currentSegment.length > 0) segments.push(currentSegment);
      currentSegment = [];
      previousTime = null;
      continue;
    }
    if (previousTime !== null && point.timeMs - previousTime > 260) {
      if (currentSegment.length > 0) segments.push(currentSegment);
      currentSegment = [];
    }
    currentSegment.push({ x: toX(point.timeMs), y: toY(point.midi) });
    previousTime = point.timeMs;
  }
  if (currentSegment.length > 0) segments.push(currentSegment);

  return (
    <div className="tuner-history">
      <svg
        className="tuner-history__svg"
        viewBox="0 0 100 40"
        role="img"
        aria-label="Historique de hauteur des cinq dernières secondes"
        data-testid="tuner-history"
        data-window-seconds={TUNER_HISTORY_WINDOW_MS / 1000}
        data-points={points.length}
        data-voice-points={voicePoints.length}
      >
        <title>Historique de hauteur des cinq dernières secondes</title>
        <line x1="0" y1={toY(60)} x2="100" y2={toY(60)} className="tuner-history__grid" />
        <line
          x1="0"
          y1={toY(69)}
          x2="100"
          y2={toY(69)}
          className="tuner-history__grid tuner-history__grid--la"
        />
        <line x1="100" y1="0" x2="100" y2="40" className="tuner-history__cursor" />
        {segments.map((segment, index) =>
          segment.length > 1 ? (
            <polyline
              key={`segment-${index}`}
              points={segment
                .map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`)
                .join(' ')}
              className="tuner-history__line"
              data-testid="tuner-history-line"
              fill="none"
            />
          ) : null,
        )}
        {voicePoints.map((point, index) => (
          <circle
            key={`point-${index}`}
            cx={toX(point.timeMs)}
            cy={toY(point.midi ?? 60)}
            r="0.9"
            className="tuner-history__point"
            opacity={0.35 + point.clarity * 0.65}
          />
        ))}
      </svg>
      {voicePoints.length === 0 ? (
        <p className="tuner-history__empty" data-testid="tuner-history-empty">
          Aucune hauteur détectée pour l’instant. L’historique se remplit dès que vous chantez.
        </p>
      ) : (
        <p className="tuner-history__legend">
          Cinq dernières secondes — les points plus opaques indiquent une voix plus claire. Le
          repère pointillé correspond au La4.
        </p>
      )}
    </div>
  );
}

/**
 * Page de test « Tuner » : vérifie le micro, le détecteur et le post-traitement
 * sans chanson ni partition. Le micro n'est ouvert qu'après un clic explicite.
 */
export function TunerPage({ engineFactory }: TunerPageProps = {}) {
  const [engine] = useState<TunerController>(() =>
    engineFactory ? engineFactory() : new TunerEngine(),
  );
  const [snapshot, setSnapshot] = useState<TunerSnapshot>(() => {
    try {
      return engine.getSnapshot();
    } catch {
      return EMPTY_SNAPSHOT;
    }
  });

  useEffect(() => {
    const unsubscribe = engine.subscribe(setSnapshot);
    void engine.initialize();
    return () => {
      unsubscribe();
      void engine.dispose();
    };
  }, [engine]);

  const { status, pitch, error } = snapshot;
  const listening = status === 'listening';
  const busy = status === 'starting' || status === 'stopping';
  const showVoice = listening && pitch?.state === 'voice';
  const showSilence = listening && (!pitch || pitch.state === 'silence');

  const deviceOptions = [
    { value: '', label: 'Micro par défaut du système' },
    ...snapshot.devices.map((device) => ({
      value: device.deviceId,
      label: device.isDefault ? `${device.label} (par défaut)` : device.label,
    })),
  ];
  if (
    snapshot.selectedDeviceId &&
    !deviceOptions.some((option) => option.value === snapshot.selectedDeviceId)
  ) {
    deviceOptions.push({
      value: snapshot.selectedDeviceId,
      label: `Micro sélectionné (${snapshot.selectedDeviceId})`,
    });
  }

  return (
    <div className="page tuner-page">
      <header className="page-head">
        <p className="eyebrow">
          <IconVoice size={16} />
          Test du micro
        </p>
        <h1>Tuner</h1>
        <p className="page-head__lead">
          Vérifiez votre micro, la note détectée et la clarté de votre voix, sans chanson ni
          partition. Tout se passe dans votre navigateur : aucun son n’est envoyé sur le réseau.
        </p>
      </header>

      <CapabilityNotice required={['audioContext', 'microphone', 'audioWorklet']} />

      <div className="tuner-grid">
        <section className="panel" aria-labelledby="tuner-control-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Micro</p>
              <h2 id="tuner-control-title">Contrôles</h2>
            </div>
            <span
              className={`tuner-status tuner-status--${status}`}
              data-testid="tuner-status"
              data-status={status}
            >
              {STATUS_LABELS[status]}
            </span>
          </div>

          {error ? (
            <div
              className="callout callout--danger tuner-error"
              role="alert"
              data-testid="tuner-error"
            >
              <p className="tuner-error__title">
                <strong>Erreur :</strong> {error.message}
              </p>
              <p className="tuner-error__hint" data-testid="tuner-error-hint">
                <IconInfo size={16} />
                <span>
                  Conseil : vérifiez l’autorisation du micro dans les réglages du navigateur, puis
                  choisissez un autre périphérique si nécessaire.
                </span>
              </p>
              <Button
                variant="secondary"
                onClick={() => void engine.start()}
                disabled={busy}
                data-testid="tuner-retry"
              >
                Réessayer
              </Button>
            </div>
          ) : null}

          <div className="form-stack">
            <Select
              id="tuner-device"
              label="Périphérique d’entrée"
              options={deviceOptions}
              value={snapshot.selectedDeviceId ?? ''}
              onChange={(event) => void engine.selectDevice(event.target.value || null)}
              disabled={busy}
              hint="Les noms complets apparaissent après l’autorisation du micro. Le choix peut être changé pendant l’écoute."
              data-testid="tuner-device"
            />
            <div className="tuner-actions">
              <Button
                onClick={() => void engine.start()}
                disabled={listening || busy}
                data-testid="tuner-start"
              >
                <IconMic size={18} />
                {status === 'starting' ? 'Démarrage…' : 'Démarrer le micro'}
              </Button>
              <Button
                variant="secondary"
                onClick={() => void engine.stop()}
                disabled={!listening}
                data-testid="tuner-stop"
              >
                Arrêter le micro
              </Button>
            </div>
          </div>
          <p className="panel__hint">
            Le micro n’est jamais ouvert au chargement de la page : il démarre uniquement après
            votre clic, puis s’arrête automatiquement quand vous quittez le Tuner.
            {snapshot.permission === 'denied'
              ? ' L’autorisation est actuellement refusée dans ce navigateur.'
              : ''}
          </p>
        </section>

        <section className="panel tuner-live" aria-labelledby="tuner-live-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Temps réel</p>
              <h2 id="tuner-live-title">Mesure en direct</h2>
            </div>
          </div>

          <div className="tuner-level-block">
            <div className="tuner-level__head">
              <span id="tuner-level-label">Niveau d’entrée</span>
              <span data-testid="tuner-level-value">{formatPercent(snapshot.level)}</span>
            </div>
            <div
              className="tuner-level"
              role="meter"
              aria-labelledby="tuner-level-label"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(snapshot.level * 100)}
              data-testid="tuner-level"
              data-level={snapshot.level.toFixed(3)}
            >
              <span
                className="tuner-level__fill"
                style={{ width: `${Math.round(snapshot.level * 100)}%` }}
              />
            </div>
          </div>

          <div className="tuner-readout" aria-live="polite">
            {showVoice && pitch ? (
              <div className="tuner-note" data-testid="tuner-voice">
                <p className="tuner-note__label">Note détectée</p>
                <p
                  className="tuner-note__value"
                  data-testid="tuner-note"
                  data-pitch-midi={pitch.midi ?? ''}
                  data-note={pitch.note ?? ''}
                  data-octave={pitch.octave ?? ''}
                >
                  {pitch.label ?? '—'}
                </p>
                <p
                  className="tuner-note__cents"
                  data-testid="tuner-cents"
                  data-cents={pitch.cents === null ? '' : pitch.cents.toFixed(2)}
                >
                  {formatCents(pitch.cents)}
                </p>
                {pitch.held ? (
                  <p className="tuner-note__held" data-testid="tuner-held">
                    Note maintenue pendant une courte pause
                  </p>
                ) : null}
              </div>
            ) : showSilence ? (
              <div className="tuner-silence" data-testid="tuner-silence">
                <p className="tuner-silence__title">Silence</p>
                <p className="tuner-silence__text">
                  Aucune voix stable détectée. Chantez une note tenue ou parlez près du micro.
                </p>
              </div>
            ) : (
              <div className="tuner-silence tuner-silence--idle" data-testid="tuner-idle">
                <p className="tuner-silence__title">
                  {status === 'error' ? 'Micro indisponible' : 'Prêt à tester'}
                </p>
                <p className="tuner-silence__text">
                  {status === 'error'
                    ? 'Corrigez le problème puis relancez le micro.'
                    : 'Démarrez le micro pour voir la note, l’octave et les cents en temps réel.'}
                </p>
              </div>
            )}
          </div>

          <dl className="tuner-metrics">
            <div>
              <dt>Octave</dt>
              <dd data-testid="tuner-octave">
                {showVoice && pitch?.octave !== null && pitch?.octave !== undefined
                  ? `Octave ${pitch.octave}`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>Clarté</dt>
              <dd data-testid="tuner-clarity" data-clarity={snapshot.clarity.toFixed(3)}>
                {formatPercent(snapshot.clarity)}
              </dd>
            </div>
            <div>
              <dt>Fréquence</dt>
              <dd data-testid="tuner-hz">
                {showVoice && pitch?.hz ? `${Math.round(pitch.hz)} Hz` : '—'}
              </dd>
            </div>
            <div>
              <dt>Sensibilité</dt>
              <dd data-testid="tuner-sensitivity">{formatPercent(snapshot.sensitivity)}</dd>
            </div>
          </dl>
        </section>

        <section className="panel tuner-history-panel" aria-labelledby="tuner-history-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Cinq secondes</p>
              <h2 id="tuner-history-title">Historique de hauteur</h2>
            </div>
            <span className="pill">Fenêtre de 5 s</span>
          </div>
          <HistoryGraph points={snapshot.history} />
          <p className="panel__hint">
            Le mini-historique conserve au moins cinq secondes de hauteur et se vide entièrement à
            l’arrêt du micro.
          </p>
        </section>
      </div>

      <div className="page-actions">
        <Link to="/reglages" className={buttonClassName('secondary')}>
          Retour aux réglages
        </Link>
        <Link to="/session" className={buttonClassName('ghost')}>
          Aller à la session
          <IconArrowRight size={16} />
        </Link>
      </div>
    </div>
  );
}
