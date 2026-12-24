import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  createWebAudioCalibrationClock,
  InteractiveLatencyCalibration,
  latencyBoundsForDevice,
  latencyStepForDevice,
  loadLatencyOffsetMs,
  saveLatencyOffsetMs,
  TunerEngine,
  type InteractiveCalibrationClock,
  type LatencyCalibrationResult,
  type TunerController,
  type TunerSnapshot,
  type TunerStatus,
} from '../../audio';
import {
  completeOnboarding,
  isOnboardingDone,
  loadOnboardingState,
  markOnboardingMicDenied,
} from '../../storage';
import { Button, buttonClassName, Field } from '../../ui';
import { CapabilityNotice } from '../shell/CapabilityNotice';
import { IconArrowRight, IconInfo, IconMic } from '../shell/icons';

export interface OnboardingPageProps {
  /** Fabrique du moteur micro remplaçable dans les tests. */
  engineFactory?: () => TunerController;
  /** Fabrique de l'horloge audio de calibration remplaçable dans les tests. */
  calibrationClockFactory?: () => InteractiveCalibrationClock;
}

const STEP_LABELS = ['Casque', 'Micro', 'Latence'] as const;

type OnboardingStep = 1 | 2 | 3;

interface LocationState {
  returnTo?: string;
}

const EMPTY_TUNER_SNAPSHOT: TunerSnapshot = {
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

const MIC_STATUS_LABELS: Record<TunerStatus, string> = {
  idle: 'Micro arrêté',
  starting: 'Autorisation en cours…',
  listening: 'Micro à l’écoute',
  stopping: 'Arrêt…',
  error: 'Micro indisponible',
};

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0 %';
  return `${Math.round(Math.min(1, Math.max(0, value)) * 100)} %`;
}

function messageFromError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

function OnboardingMicStep({
  engineFactory,
  initialDenied,
  onDenialChange,
}: {
  engineFactory?: () => TunerController;
  initialDenied: boolean;
  onDenialChange: (denied: boolean) => void;
}) {
  const [engine] = useState<TunerController>(() =>
    engineFactory ? engineFactory() : new TunerEngine(),
  );
  const [snapshot, setSnapshot] = useState<TunerSnapshot>(() => {
    try {
      return engine.getSnapshot();
    } catch {
      return EMPTY_TUNER_SNAPSHOT;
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

  useEffect(() => {
    const denied = snapshot.error?.code === 'PERMISSION_DENIED' || snapshot.permission === 'denied';
    if (denied) {
      markOnboardingMicDenied(true);
      onDenialChange(true);
    } else if (snapshot.status === 'listening') {
      markOnboardingMicDenied(false);
      onDenialChange(false);
    }
  }, [snapshot.error?.code, snapshot.permission, snapshot.status, onDenialChange]);

  const { status, error } = snapshot;
  const listening = status === 'listening';
  const busy = status === 'starting' || status === 'stopping';
  const showDenied =
    initialDenied ||
    snapshot.error?.code === 'PERMISSION_DENIED' ||
    snapshot.permission === 'denied';

  return (
    <div className="form-stack">
      <p>
        Karascope a besoin du micro uniquement pour analyser votre voix dans ce navigateur. Le micro
        n’est jamais ouvert sans votre accord et aucun son n’est envoyé sur le réseau.
      </p>
      {showDenied ? (
        <div className="callout callout--warning" role="note" data-testid="onboarding-mic-denied">
          <strong>Micro refusé précédemment.</strong> Le parcours ne redemandera pas automatiquement
          l’autorisation à chaque lancement. Vous pouvez continuer sans micro, ou réessayer
          explicitement ci-dessous après avoir autorisé le micro dans votre navigateur.
        </div>
      ) : null}
      <div className="onboarding-mic-layout">
        <div className="onboarding-mic-controls">
          <div className="tuner-actions">
            <Button
              onClick={() => void engine.start()}
              disabled={listening || busy}
              data-testid="onboarding-mic-start"
            >
              <IconMic size={18} />
              {status === 'starting' ? 'Autorisation…' : 'Autoriser et tester le micro'}
            </Button>
            <Button
              variant="secondary"
              onClick={() => void engine.stop()}
              disabled={!listening}
              data-testid="onboarding-mic-stop"
            >
              Arrêter le test
            </Button>
          </div>
          <p className="panel__hint" data-testid="onboarding-mic-status" data-status={status}>
            {MIC_STATUS_LABELS[status]}
            {snapshot.permission === 'denied' ? ' — autorisation refusée dans ce navigateur.' : ''}
          </p>
          <p className="panel__hint">
            Vous pouvez passer cette étape sans ouvrir le micro : la session et la bibliothèque
            restent accessibles.
          </p>
        </div>
        <div className="onboarding-mic-level">
          <div className="tuner-level__head">
            <span id="onboarding-level-label">Niveau d’entrée</span>
            <span data-testid="onboarding-mic-level-value">{formatPercent(snapshot.level)}</span>
          </div>
          <div
            className="tuner-level"
            role="meter"
            aria-labelledby="onboarding-level-label"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(snapshot.level * 100)}
            data-testid="onboarding-mic-level"
            data-level={snapshot.level.toFixed(3)}
          >
            <span
              className="tuner-level__fill"
              style={{ width: `${Math.round(snapshot.level * 100)}%` }}
            />
          </div>
          <p className="panel__hint">
            Parlez ou chantez normalement : la barre doit bouger sans saturer. Un réglage trop bas
            peut être ajusté plus tard dans les Réglages.
          </p>
        </div>
      </div>
      {error ? (
        <div className="callout callout--danger" role="alert" data-testid="onboarding-mic-error">
          <p>
            <strong>Erreur :</strong> {error.message}
          </p>
          <p className="panel__hint">
            Vérifiez l’autorisation du micro dans les réglages du navigateur, puis réessayez
            explicitement. Vous pouvez aussi continuer sans micro.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function OnboardingLatencyStep({
  calibrationClockFactory,
}: {
  calibrationClockFactory?: () => InteractiveCalibrationClock;
}) {
  const [calibration] = useState(() => new InteractiveLatencyCalibration());
  const latencyBounds = latencyBoundsForDevice();
  const latencyStep = latencyStepForDevice();
  const initialLatency = loadLatencyOffsetMs({ bounds: latencyBounds });
  const [savedLatency, setSavedLatency] = useState(initialLatency);
  const [manualDraft, setManualDraft] = useState(() => String(initialLatency));
  const [phase, setPhase] = useState<'idle' | 'running' | 'result'>('idle');
  const [tapCount, setTapCount] = useState(0);
  const [expectedTaps, setExpectedTaps] = useState(0);
  const [result, setResult] = useState<LatencyCalibrationResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manualStatus, setManualStatus] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      calibration.cancel();
    };
  }, [calibration]);

  const handleTap = () => {
    const outcome = calibration.tap();
    setTapCount(outcome.tapCount);
    if (!outcome.done || !outcome.result) return;
    const nextResult = outcome.result;
    setResult(nextResult);
    setPhase('result');
    setError(null);
    if (nextResult.estimatedOffsetMs === null) {
      setMessage(nextResult.message);
      return;
    }
    try {
      const saved = saveLatencyOffsetMs(nextResult.estimatedOffsetMs, { bounds: latencyBounds });
      setSavedLatency(saved);
      setManualDraft(String(saved));
      setMessage(`${nextResult.message} Valeur enregistrée sur cet appareil : ${saved} ms.`);
    } catch (saveError) {
      setMessage(nextResult.message);
      setError(
        messageFromError(
          saveError,
          "La calibration a réussi mais le décalage n'a pas pu être enregistré. Saisissez-le manuellement ci-dessous.",
        ),
      );
    }
  };

  const tapRef = useRef(handleTap);

  useEffect(() => {
    tapRef.current = handleTap;
  });

  useEffect(() => {
    if (phase !== 'running') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
          return;
        }
        if (target.isContentEditable) return;
      }
      event.preventDefault();
      tapRef.current();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [phase]);

  const startCalibration = () => {
    setError(null);
    setMessage(null);
    setResult(null);
    setTapCount(0);
    setManualStatus(null);
    try {
      const clock = calibrationClockFactory
        ? calibrationClockFactory()
        : createWebAudioCalibrationClock();
      const schedule = calibration.start(clock);
      setExpectedTaps(schedule.clickTimes.length);
      setPhase('running');
      setMessage(
        `${schedule.clickTimes.length} bips vont être émis. Appuyez sur la barre d’espace ou sur le bouton « J’ai entendu un bip » à chaque bip, sans regarder l’écran si possible.`,
      );
    } catch (startError) {
      setPhase('idle');
      setError(
        messageFromError(
          startError,
          "La calibration audio n'a pas pu démarrer. Utilisez le réglage manuel ci-dessous.",
        ),
      );
    }
  };

  const cancelCalibration = () => {
    calibration.cancel();
    setPhase('idle');
    setMessage('Calibration annulée. Vous pouvez la relancer ou régler la latence manuellement.');
  };

  const saveManualLatency = () => {
    setManualStatus(null);
    setError(null);
    const parsed = Number(manualDraft);
    if (manualDraft.trim() === '' || !Number.isFinite(parsed)) {
      setError(
        `Saisissez une valeur numérique entre ${latencyBounds.minMs} et +${latencyBounds.maxMs} ms pour le décalage manuel.`,
      );
      return;
    }
    try {
      const saved = saveLatencyOffsetMs(parsed, { bounds: latencyBounds });
      setSavedLatency(saved);
      setManualDraft(String(saved));
      setManualStatus(`Décalage manuel enregistré sur cet appareil : ${saved} ms.`);
    } catch (saveError) {
      setError(
        messageFromError(
          saveError,
          "Le décalage manuel n'a pas pu être enregistré dans le stockage local du navigateur.",
        ),
      );
    }
  };

  return (
    <div className="form-stack">
      <p>
        La latence correspond au décalage entre la musique que vous entendez et la voix détectée par
        le micro. Un casque limite l’écho et le larsen ; un bon décalage garde votre trace alignée
        sur les notes.
      </p>
      <p className="panel__hint">
        La calibration émet quelques bips courts : appuyez sur la barre d’espace ou sur le bouton à
        chaque bip que vous entendez. Vous pouvez aussi régler le décalage manuellement ci-dessous
        ou plus tard dans les Réglages.
      </p>

      {phase === 'running' ? (
        <div className="onboarding-calibration" aria-live="polite">
          <p data-testid="onboarding-calibration-progress">
            Appuis enregistrés : {tapCount} sur {expectedTaps}
          </p>
          <div className="tuner-actions">
            <Button onClick={handleTap} data-testid="onboarding-calibration-tap">
              J’ai entendu un bip
            </Button>
            <Button variant="secondary" onClick={cancelCalibration}>
              Annuler la calibration
            </Button>
          </div>
        </div>
      ) : (
        <div className="tuner-actions">
          <Button onClick={startCalibration} data-testid="onboarding-calibration-start">
            {phase === 'result' ? 'Relancer la calibration' : 'Lancer la calibration'}
          </Button>
        </div>
      )}

      {message ? (
        <p
          className="callout callout--info"
          role="status"
          data-testid="onboarding-calibration-result"
        >
          {message}
        </p>
      ) : null}
      {result?.status === 'insufficient' ? (
        <p className="panel__hint">
          Recommencez dans un endroit calme en appuyant une fois par bip, ou utilisez le réglage
          manuel ci-dessous.
        </p>
      ) : null}
      {error ? (
        <p className="ui-field__error" role="alert" data-testid="onboarding-calibration-error">
          {error}
        </p>
      ) : null}

      <div className="onboarding-manual">
        <h3>Réglage manuel de la latence</h3>
        <p className="panel__hint">
          Un offset positif (par exemple +120 ms) avance la voix pour compenser un retour audio
          retardé ; un offset négatif la retarde. La valeur est bornée entre {latencyBounds.minMs}{' '}
          et +{latencyBounds.maxMs} ms (pas de {latencyStep} ms) et s’applique immédiatement à la
          session. Les écouteurs filaires sont recommandés ; le Bluetooth ajoute souvent 150 à 250
          ms.
        </p>
        <Field
          id="onboarding-latency-manual"
          label="Décalage de latence manuel (ms)"
          type="number"
          inputMode="numeric"
          min={latencyBounds.minMs}
          max={latencyBounds.maxMs}
          step={latencyStep}
          value={manualDraft}
          onChange={(event) => setManualDraft(event.target.value)}
          hint={`Enregistré sur cet appareil : ${savedLatency} ms.`}
          data-testid="onboarding-latency-manual"
        />
        <div className="tuner-actions">
          <Button
            variant="secondary"
            onClick={saveManualLatency}
            data-testid="onboarding-manual-save"
          >
            Enregistrer le décalage manuel
          </Button>
          <Link to="/reglages" className={buttonClassName('ghost', 'sm')}>
            Ouvrir les Réglages audio
          </Link>
        </div>
        {manualStatus ? (
          <p role="status" className="panel__hint" data-testid="onboarding-manual-status">
            {manualStatus}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Installation guidée du premier lancement : casque recommandé, test micro non bloquant,
 * puis calibration ou réglage manuel de la latence. Le parcours est mémorisé sur l'appareil
 * et peut être rouvert depuis les Réglages.
 */
export function OnboardingPage({
  engineFactory,
  calibrationClockFactory,
}: OnboardingPageProps = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [wasDone] = useState(() => isOnboardingDone());
  const [step, setStep] = useState<OnboardingStep>(1);
  const [micDenied, setMicDenied] = useState(() => loadOnboardingState().micDenied);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const state = location.state as LocationState | null;
  const returnTo =
    typeof state?.returnTo === 'string' && state.returnTo.startsWith('/') ? state.returnTo : '/';

  const finish = () => {
    completeOnboarding();
    navigate(returnTo, { replace: true });
  };

  const goNext = () => {
    if (step === 3) {
      finish();
      return;
    }
    setStep((step + 1) as OnboardingStep);
  };

  const goPrevious = () => {
    if (step > 1) setStep((step - 1) as OnboardingStep);
  };

  const title = wasDone ? 'Revoir l’installation' : 'Bienvenue dans Karascope';

  return (
    <div className="page onboarding-page">
      <header className="page-head">
        <p className="eyebrow">Installation en 3 étapes</p>
        <h1>{title}</h1>
        <p className="page-head__lead">
          Trois étapes rapides et facultatives pour chanter dans de bonnes conditions. Vous pouvez
          passer une étape ou tout le parcours : la bibliothèque et la démo restent accessibles.
        </p>
      </header>

      <CapabilityNotice required={['audioContext', 'microphone', 'audioWorklet']} />

      <div className="onboarding-progress-block">
        <p
          className="onboarding-progress-label"
          data-testid="onboarding-progress"
          aria-live="polite"
        >
          Étape {step} sur 3
        </p>
        <ol className="onboarding-step-list" aria-label="Étapes de l’installation">
          {STEP_LABELS.map((label, index) => {
            const number = (index + 1) as OnboardingStep;
            return (
              <li
                key={label}
                className={`onboarding-step-item${number === step ? ' onboarding-step-item--current' : ''}${number < step ? ' onboarding-step-item--done' : ''}`}
                aria-current={number === step ? 'step' : undefined}
              >
                <span className="onboarding-step-number" aria-hidden="true">
                  {number}
                </span>
                <span>{label}</span>
              </li>
            );
          })}
        </ol>
        <div
          className="onboarding-progress"
          role="progressbar"
          aria-label="Progression de l’installation"
          aria-valuemin={1}
          aria-valuemax={3}
          aria-valuenow={step}
          aria-valuetext={`Étape ${step} sur 3`}
        >
          <span className="onboarding-progress__fill" style={{ width: `${(step / 3) * 100}%` }} />
        </div>
      </div>

      <section className="panel onboarding-panel" aria-labelledby="onboarding-step-title">
        <h2 id="onboarding-step-title" ref={headingRef} tabIndex={-1} className="onboarding-title">
          {step === 1
            ? 'Étape 1 : un casque est recommandé'
            : step === 2
              ? 'Étape 2 : autoriser et tester le micro'
              : 'Étape 3 : calibrer la latence'}
        </h2>

        {step === 1 ? (
          <div className="form-stack">
            <p>
              Un casque permet d’entendre la musique guide et votre voix sans que le micro capte les
              haut-parleurs. Sans casque, le son de la musique peut revenir dans le micro et
              provoquer un écho désagréable ou un larsen (sifflement).
            </p>
            <div className="callout callout--info" role="note">
              <p>
                <strong>Aucun matériel n’est imposé.</strong> Un casque filaire, Bluetooth ou des
                écouteurs suffisent. Si vous utilisez des haut-parleurs, baissez le volume, éloignez
                le micro des enceintes et testez le niveau à l’étape suivante pour limiter le
                larsen.
              </p>
            </div>
            <p className="panel__hint">
              <IconInfo size={16} /> Le casque améliore aussi la précision de la calibration de
              latence à l’étape 3.
            </p>
          </div>
        ) : step === 2 ? (
          <OnboardingMicStep
            engineFactory={engineFactory}
            initialDenied={micDenied}
            onDenialChange={setMicDenied}
          />
        ) : (
          <OnboardingLatencyStep calibrationClockFactory={calibrationClockFactory} />
        )}
      </section>

      <div className="onboarding-actions">
        <div className="onboarding-actions__secondary">
          <Button variant="ghost" onClick={finish} data-testid="onboarding-skip">
            Passer l’installation
          </Button>
          {wasDone ? (
            <Link to={returnTo} className={buttonClassName('secondary')}>
              Retour
              <IconArrowRight size={16} />
            </Link>
          ) : null}
        </div>
        <div className="onboarding-actions__primary">
          {step > 1 ? (
            <Button variant="secondary" onClick={goPrevious} data-testid="onboarding-previous">
              Précédent
            </Button>
          ) : null}
          <Button onClick={goNext} data-testid="onboarding-next">
            {step === 3 ? 'Terminer' : 'Suivant'}
            <IconArrowRight size={16} />
          </Button>
        </div>
      </div>
    </div>
  );
}
