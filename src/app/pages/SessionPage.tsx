import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { midiToPitch } from '../../audio/pitchPostprocess';
import { createSessionController, type SessionController } from '../../session/controller';
import { loadSessionSong } from '../../session/songLoader';
import { sessionStatusLabel } from '../../session/state';
import { loadPreferences, subscribePreferences, type Preferences } from '../../storage';
import { Button, buttonClassName } from '../../ui';
import { CapabilityNotice } from '../shell/CapabilityNotice';
import { JustesseIndicator } from '../session/JustesseIndicator';
import { LyricsPanel } from '../session/LyricsPanel';
import { PitchLaneCanvas } from '../session/PitchLaneCanvas';
import { RecordingPanel } from '../session/RecordingPanel';
import { ScorePanel } from '../session/ScorePanel';
import { SummaryPanel } from '../session/SummaryPanel';
import { TransportBar } from '../session/TransportBar';
import { restartSession } from '../session/actions';
import { formatTime } from '../session/format';
import { formatAlignmentSummary } from '../../session/alignment';
import {
  COMPACT_LANE_WINDOW_SECONDS,
  useCompactSessionLayout,
  usePortraitOrientation,
} from '../session/useCompactLayout';
import { usePrefersReducedMotion } from '../session/useReducedMotion';
import { LANE_WINDOW_SECONDS, MAX_LANE_DPR, MOBILE_MAX_LANE_DPR } from '../../session/laneGeometry';

export interface SessionPageProps {
  /** Fabrique de contrôleur, remplaçable dans les tests. */
  controllerFactory?: () => SessionController;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') return true;
  return target.isContentEditable;
}

function isNativeActivator(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'BUTTON' || tag === 'A' || target.getAttribute('role') === 'button';
}

interface SessionScreenProps {
  controller: SessionController;
}

function SessionScreen({ controller }: SessionScreenProps) {
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const prefersReducedMotion = usePrefersReducedMotion();
  const compactLayout = useCompactSessionLayout();
  const portraitOrientation = usePortraitOrientation();
  const laneWindowSeconds = compactLayout ? COMPACT_LANE_WINDOW_SECONDS : LANE_WINDOW_SECONDS;
  const laneMaxDpr = compactLayout ? MOBILE_MAX_LANE_DPR : MAX_LANE_DPR;
  const [preferences, setPreferences] = useState<Preferences | null>(() => {
    try {
      return loadPreferences();
    } catch {
      return null;
    }
  });

  useEffect(() => subscribePreferences(setPreferences), []);

  const reducedMotion = prefersReducedMotion || Boolean(preferences?.reducedMotion);
  const highContrast = Boolean(preferences?.highContrast);
  const showScore = preferences?.showScore ?? true;

  // Raccourcis clavier : Espace, flèches ±5 s, R — ignorés dans les champs de saisie.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (event.code === 'Space' || event.key === ' ') {
        if (isNativeActivator(event.target)) return;
        event.preventDefault();
        void controller.togglePlayPause();
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        controller.seek(controller.getLiveSnapshot().position - 5);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        controller.seek(controller.getLiveSnapshot().position + 5);
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        restartSession(controller);
        return;
      }
      if (event.key === 'a' || event.key === 'A') {
        event.preventDefault();
        controller.setLoopA();
        return;
      }
      if (event.key === 'b' || event.key === 'B') {
        event.preventDefault();
        controller.setLoopB();
        return;
      }
      if (event.key === 'x' || event.key === 'X') {
        event.preventDefault();
        controller.clearAbLoop();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [controller]);

  // Safari desktop/iOS : reprend l'AudioContext sur tout geste utilisateur.
  useEffect(() => {
    const unlock = () => {
      void controller.unlockAudio();
    };
    const passive: AddEventListenerOptions = { passive: true };
    document.addEventListener('pointerdown', unlock, passive);
    document.addEventListener('touchstart', unlock, passive);
    document.addEventListener('keydown', unlock);
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('touchstart', unlock);
      document.removeEventListener('keydown', unlock);
    };
  }, [controller]);

  // Onglet masqué : suspend et reprend la session sans boucle ni doublon.
  useEffect(() => {
    const onVisibilityChange = () => {
      void controller.handleVisibilityChange(document.hidden);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [controller]);

  const status = snapshot.status;
  const song = snapshot.song;
  const hasCurve = Boolean(song?.hasPitchCurve);
  const activeNoteLabel = snapshot.activeNote
    ? (midiToPitch(snapshot.activeNote.midi)?.label ?? null)
    : null;
  const currentLyricText = snapshot.lyricsView.current?.text ?? null;

  // Région live : uniquement les changements majeurs, jamais les cents par frame.
  const announcement = useMemo(() => {
    if (status === 'error' && snapshot.error)
      return `Erreur de session : ${snapshot.error.message}`;
    if (status === 'ended') return 'Chanson terminée. Utilisez Rejouer pour recommencer.';
    const parts: string[] = [];
    if (status === 'loading') parts.push('Chargement de la chanson.');
    else if (status === 'ready') parts.push('Prêt à chanter.');
    else if (status === 'paused') parts.push('Session en pause.');
    else if (status === 'playing') parts.push('Lecture en cours.');
    if (snapshot.microphoneError) parts.push(snapshot.microphoneError.message);
    if (activeNoteLabel) parts.push(`Note cible : ${activeNoteLabel}.`);
    if (currentLyricText) parts.push(`Parole : ${currentLyricText}`);
    return parts.join(' ');
  }, [activeNoteLabel, currentLyricText, snapshot.error, snapshot.microphoneError, status]);

  const laneAriaLabel = [
    `Couloir de hauteur sur ${compactLayout ? '2' : '5'} secondes, tête de lecture à 35 % de la largeur.`,
    activeNoteLabel ? `Note cible active : ${activeNoteLabel}.` : 'Aucune note cible active.',
    hasCurve && snapshot.showOriginalPitchCurve
      ? 'La courbe de la voix d’origine est affichée en pointillés.'
      : '',
    snapshot.loopA !== null ? `Point A de boucle à ${formatTime(snapshot.loopA)}.` : '',
    snapshot.loopB !== null ? `Point B de boucle à ${formatTime(snapshot.loopB)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={`session-screen${compactLayout ? ' session-screen--compact' : ''}`}
      data-testid="session-screen"
      data-session-status={status}
      data-layout={compactLayout ? 'compact' : 'desktop'}
      data-lane-window={laneWindowSeconds}
      data-lane-max-dpr={laneMaxDpr}
      data-wake-lock={snapshot.wakeLockActive ? 'active' : 'inactive'}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
      data-high-contrast={highContrast ? 'true' : 'false'}
      data-show-score={showScore ? 'true' : 'false'}
    >
      <header className="page-head session-head">
        <p className="eyebrow">Écran de chant</p>
        <h1>Session de chant</h1>
        <p className="page-head__lead session-head__lead">
          Suivez les notes cibles, votre voix et les paroles en direct. Tout reste sur cet appareil.
        </p>
      </header>

      <div
        className="visually-hidden"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="session-live-region"
      >
        {announcement}
      </div>

      <CapabilityNotice required={['audioContext', 'microphone', 'audioWorklet', 'canvas2d']} />

      {compactLayout && portraitOrientation ? (
        <p className="session-orientation-hint" data-testid="orientation-hint" role="note">
          Tournez votre téléphone en paysage pour plus de confort.
        </p>
      ) : null}

      <section
        className="panel session-song"
        aria-labelledby="session-song-title"
        data-testid="session-song"
      >
        <div className="session-song__main">
          <p className="eyebrow">Chanson</p>
          <h2 id="session-song-title" data-testid="session-song-title">
            {song
              ? song.title
              : status === 'loading'
                ? 'Chargement de la chanson…'
                : 'Aucune chanson'}
          </h2>
          <p className="session-song__meta">
            <span data-testid="session-song-artist">{song?.artist ?? 'Artiste inconnu'}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="session-song-duration">{formatTime(song?.duration ?? 0)}</span>
            {song ? (
              <span className="pill" data-testid="session-song-source">
                {song.source === 'storage'
                  ? 'Depuis la bibliothèque locale'
                  : 'Fichiers de démonstration'}
              </span>
            ) : null}
            {song?.separation?.status === 'separated' ? (
              <span className="pill pill--muted" data-testid="session-playback-stream">
                {song.hasInstrumental || song.separation.instrumentalSource === 'imported'
                  ? 'Lecture : instrumental'
                  : 'Voix isolée, lecture instrumental'}
              </span>
            ) : song?.separation?.status === 'fallback' ? (
              <span className="pill pill--muted" data-testid="session-playback-stream">
                Repli explicite : mix
              </span>
            ) : null}
          </p>
          {song?.separation?.status === 'fallback' && song.separation.fallbackReason ? (
            <p className="panel__hint" data-testid="session-separation-fallback">
              {song.separation.fallbackReason}
            </p>
          ) : null}
          {song?.alignment ? (
            <p className="panel__hint" data-testid="session-alignment-summary">
              Alignement syllabique : {formatAlignmentSummary(song.alignment)}
            </p>
          ) : null}
        </div>
        <div className="session-song__status">
          <span className="session-status-pill" data-testid="session-status" data-status={status}>
            {sessionStatusLabel(status)}
          </span>
          <span className="session-state-code" data-testid="session-status-code">
            État : {status}
          </span>
        </div>
      </section>

      {status === 'error' ? (
        <section
          className="callout callout--danger session-error"
          role="alert"
          data-testid="session-error"
          data-error-kind={snapshot.error?.kind ?? 'load'}
        >
          <h2>{snapshot.error?.kind === 'decode' ? 'Audio illisible' : 'Chanson indisponible'}</h2>
          <p>{snapshot.error?.message}</p>
          <div className="session-error__actions">
            <Button onClick={() => void controller.retry()} data-testid="session-retry">
              Réessayer
            </Button>
            <Link to="/" className={buttonClassName('secondary')} data-testid="session-back">
              Retour
            </Link>
          </div>
        </section>
      ) : (
        <>
          {snapshot.emptyPartition ? (
            <div
              className="callout callout--warning session-warning"
              role="status"
              data-testid="empty-partition"
            >
              <p>
                <strong>Partition vide.</strong> Cette chanson ne contient aucune note cible : vous
                pouvez l’écouter, mais la justesse restera en attente.
              </p>
              <Link to="/" className={buttonClassName('secondary', 'sm')}>
                Retour
              </Link>
            </div>
          ) : null}

          {snapshot.microphoneError ? (
            <div
              className="callout callout--danger session-micro-error"
              role="alert"
              data-testid="microphone-error"
            >
              <p>
                <strong>Micro indisponible.</strong> {snapshot.microphoneError.message}
              </p>
              <div className="session-error__actions">
                <Button
                  onClick={() => void controller.retryMicrophone()}
                  data-testid="microphone-retry"
                >
                  Réessayer
                </Button>
                <Link
                  to="/reglages"
                  className={buttonClassName('secondary')}
                  data-testid="microphone-settings"
                >
                  Ouvrir les Réglages
                </Link>
              </div>
            </div>
          ) : null}

          {snapshot.noVoiceHint && status === 'playing' && !snapshot.microphoneError ? (
            <div
              className="callout callout--info session-no-voice"
              role="status"
              data-testid="no-voice-hint"
            >
              <p>
                <strong>Aucune voix détectée.</strong> Rapprochez-vous du micro, vérifiez qu’il est
                autorisé et que la sensibilité est suffisante (voir les{' '}
                <Link to="/reglages">Réglages</Link>).
              </p>
            </div>
          ) : null}

          {showScore && status === 'ended' && snapshot.summary ? (
            <SummaryPanel
              controller={controller}
              summary={snapshot.summary}
              notes={snapshot.notes}
            />
          ) : null}

          <div className="session-stage">
            <section className="panel session-lane-panel" aria-labelledby="session-lane-title">
              <div className="panel__header">
                <div>
                  <p className="eyebrow">Couloir de hauteur</p>
                  <h2 id="session-lane-title">Notes cibles et votre voix</h2>
                </div>
                <span className="pill" data-testid="lane-window-pill">
                  Fenêtre {compactLayout ? '2' : '5'} s
                </span>
              </div>

              <div className="session-lane">
                <PitchLaneCanvas
                  controller={controller}
                  notes={snapshot.notes}
                  pitchCurve={snapshot.pitchCurve}
                  showOriginalPitchCurve={snapshot.showOriginalPitchCurve}
                  reducedMotion={reducedMotion}
                  highContrast={highContrast}
                  ariaLabel={laneAriaLabel}
                  windowSeconds={laneWindowSeconds}
                  maxDpr={laneMaxDpr}
                  loopA={snapshot.loopA}
                  loopB={snapshot.loopB}
                  loopActive={snapshot.loopActive}
                />
                {status === 'countdown' && snapshot.countdown !== null ? (
                  <div
                    className="session-countdown"
                    data-testid="session-countdown"
                    role="status"
                    aria-live="assertive"
                    aria-atomic="true"
                  >
                    <span
                      className="session-countdown__value"
                      data-testid="session-countdown-value"
                    >
                      {snapshot.countdown}
                    </span>
                    <span className="session-countdown__text">Préparez-vous…</span>
                  </div>
                ) : null}
                {snapshot.loopCountdown !== null ? (
                  <div
                    className="session-countdown session-loop-countdown"
                    data-testid="loop-countdown"
                    role="status"
                    aria-live="assertive"
                    aria-atomic="true"
                  >
                    <span className="session-countdown__value" data-testid="loop-countdown-value">
                      {snapshot.loopCountdown}
                    </span>
                    <span className="session-countdown__text">
                      Retour au point A dans {snapshot.loopCountdown}…
                    </span>
                  </div>
                ) : null}
              </div>

              <ul className="session-legend" aria-label="Légende du couloir">
                <li data-testid="legend-target">
                  <span className="legend-swatch legend-swatch--target" aria-hidden="true" />
                  Notes cibles
                </li>
                <li data-testid="legend-original" data-available={hasCurve ? 'true' : 'false'}>
                  <span className="legend-swatch legend-swatch--original" aria-hidden="true" />
                  Voix d’origine {hasCurve ? '(courbe F0)' : '(absente)'}
                </li>
                <li data-testid="legend-voice">
                  <span className="legend-swatch legend-swatch--voice" aria-hidden="true" />
                  Votre voix (trait épais avec contour)
                </li>
              </ul>
              <p className="panel__hint">
                La note active porte un triangle et un trait médian ; la suivante est en pointillés
                avec un chevron. Ces repères restent lisibles sans la couleur.
              </p>
            </section>

            <aside className="session-side">
              <section className="panel session-lyrics-panel">
                <LyricsPanel
                  lyrics={snapshot.lyrics}
                  view={snapshot.lyricsView}
                  compact={compactLayout}
                  alignment={snapshot.song?.alignment ?? snapshot.lyricsAlignment}
                  controller={controller}
                  reducedMotion={reducedMotion}
                />
              </section>
              <section className="panel session-justesse-panel">
                <JustesseIndicator controller={controller} />
              </section>
              {showScore ? (
                <section className="panel session-score-panel">
                  <ScorePanel controller={controller} />
                </section>
              ) : null}
              <section className="panel session-recording-panel">
                <RecordingPanel controller={controller} snapshot={snapshot} />
              </section>
            </aside>
          </div>

          <div className="panel session-transport-panel">
            <TransportBar controller={controller} snapshot={snapshot} compact={compactLayout} />
          </div>
        </>
      )}
    </div>
  );
}

function SessionLoadingShell() {
  return (
    <div className="session-screen" data-testid="session-screen" data-session-status="loading">
      <header className="page-head session-head">
        <p className="eyebrow">Écran de chant</p>
        <h1>Session de chant</h1>
      </header>
      <p className="panel session-loading" data-testid="session-loading">
        Chargement de la chanson…
      </p>
    </div>
  );
}

/**
 * Écran Session : crée le contrôleur dans un effet pour rester compatible avec
 * le double montage de React StrictMode, puis affiche la session complète.
 */
export function SessionPage({ controllerFactory }: SessionPageProps) {
  const [searchParams] = useSearchParams();
  const songId = searchParams.get('song');
  const [controller, setController] = useState<SessionController | null>(null);

  useEffect(() => {
    let cancelled = false;
    const created = controllerFactory
      ? controllerFactory()
      : createSessionController({
          loadSong: () => loadSessionSong({ songId }),
        });
    void created.initialize();
    // La création est publiée hors du corps de l’effet pour éviter un rendu en cascade ;
    // en StrictMode, le premier contrôleur est annulé et libéré avant la microtâche.
    queueMicrotask(() => {
      if (!cancelled) setController(created);
    });
    return () => {
      cancelled = true;
      void created.dispose();
    };
  }, [controllerFactory, songId]);

  return (
    <div className="page session-page">
      {controller ? <SessionScreen controller={controller} /> : <SessionLoadingShell />}
      <div className="session-page__footer">
        <Link
          to="/"
          className={buttonClassName('ghost', 'sm')}
          data-testid="session-home"
          onClick={() => {
            if (controller) void controller.dispose();
          }}
        >
          Retour à l’accueil
        </Link>
      </div>
    </div>
  );
}
