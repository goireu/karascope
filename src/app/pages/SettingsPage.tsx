import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DESKTOP_LATENCY_BOUNDS,
  DESKTOP_LATENCY_STEP_MS,
  MOBILE_LATENCY_BOUNDS,
  MOBILE_LATENCY_STEP_MS,
  listAudioInputDevices,
  loadLatencyOffsetMs,
  saveLatencyOffsetMs,
  type AudioInputDeviceInfo,
  type ListInputDevicesOptions,
} from '../../audio';
import { useCompactSessionLayout } from '../session/useCompactLayout';
import {
  clearLocalData,
  loadPreferences,
  resetPreferences,
  updatePreferences,
  type OctaveShift,
  type Preferences,
} from '../../storage';
import { Button, buttonClassName, Field, Modal, Select } from '../../ui';
import { IconArrowRight, IconInfo } from '../shell/icons';

type SettingsErrorKey =
  | 'device'
  | 'latency'
  | 'sensitivity'
  | 'volume'
  | 'tolerance'
  | 'octave'
  | 'curve'
  | 'display'
  | 'data';

type SettingsErrors = Partial<Record<SettingsErrorKey, string>>;

type ConfirmationDialog = 'reset' | 'clear' | null;

export interface SettingsPageProps {
  /** Énumération des micros remplaçable dans les tests. */
  enumerateDevices?: ListInputDevicesOptions['enumerateDevices'];
  /** Effacement complet des données locales remplaçable dans les tests. */
  clearData?: () => Promise<void>;
}

function storageErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : "Les réglages n'ont pas pu être enregistrés dans le stockage local du navigateur.";
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatPercent(value: number): string {
  return `${Math.round(clampNumber(value, 0, 1) * 100)} %`;
}

export function SettingsPage({ enumerateDevices, clearData }: SettingsPageProps = {}) {
  const compactLayout = useCompactSessionLayout();
  const latencyBounds = compactLayout ? MOBILE_LATENCY_BOUNDS : DESKTOP_LATENCY_BOUNDS;
  const latencyStep = compactLayout ? MOBILE_LATENCY_STEP_MS : DESKTOP_LATENCY_STEP_MS;
  const [preferences, setPreferences] = useState<Preferences>(() => loadPreferences());
  const initialLatency = loadLatencyOffsetMs({ bounds: latencyBounds });
  const [latencyDraft, setLatencyDraft] = useState(() => String(initialLatency));
  const [latencySaved, setLatencySaved] = useState(() => initialLatency);
  const [sensitivityDraft, setSensitivityDraft] = useState(() =>
    String(preferences.micSensitivity),
  );
  const [toleranceDraft, setToleranceDraft] = useState(() => String(preferences.toleranceCents));
  const [errors, setErrors] = useState<SettingsErrors>({});
  const [devices, setDevices] = useState<AudioInputDeviceInfo[]>([]);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ConfirmationDialog>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void listAudioInputDevices({ enumerateDevices }).then((result) => {
      if (!active) return;
      setDevices(result.devices);
      setDevicesError(result.error);
    });
    return () => {
      active = false;
    };
  }, [enumerateDevices]);

  const setFieldError = (key: SettingsErrorKey, error: unknown) => {
    setErrors((current) => ({
      ...current,
      [key]: error ? storageErrorMessage(error) : undefined,
    }));
  };

  const persistPatch = (patch: Partial<Preferences>, key: SettingsErrorKey): Preferences | null => {
    try {
      const updated = updatePreferences(patch);
      setPreferences(updated);
      setFieldError(key, null);
      return updated;
    } catch (error) {
      setFieldError(key, error);
      return null;
    }
  };

  const reloadLocalFields = () => {
    const next = loadPreferences();
    const latency = loadLatencyOffsetMs({ bounds: latencyBounds });
    setPreferences(next);
    setLatencySaved(latency);
    setLatencyDraft(String(latency));
    setSensitivityDraft(String(next.micSensitivity));
    setToleranceDraft(String(next.toleranceCents));
    setErrors({});
  };

  const openDialog = (next: Exclude<ConfirmationDialog, null>) => {
    setDialogError(null);
    setStatusMessage(null);
    setDialog(next);
  };

  const closeDialog = () => {
    if (dialogBusy) return;
    setDialog(null);
    setDialogError(null);
  };

  const confirmResetPreferences = () => {
    try {
      resetPreferences();
    } catch (error) {
      setDialogError(storageErrorMessage(error));
      return;
    }
    reloadLocalFields();
    setDialog(null);
    setStatusMessage(
      'Réglages réinitialisés aux valeurs par défaut. Les chansons de la bibliothèque ne sont pas modifiées.',
    );
  };

  const confirmClearData = async () => {
    setDialogBusy(true);
    setDialogError(null);
    try {
      await (clearData ? clearData() : clearLocalData());
      reloadLocalFields();
      setDialog(null);
      setStatusMessage(
        'Données locales effacées : chansons, préférences et état d’installation ont été supprimés de cet appareil.',
      );
    } catch (error) {
      setDialogError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : "Les données locales n'ont pas pu être effacées entièrement. Rechargez la page puis réessayez.",
      );
    } finally {
      setDialogBusy(false);
    }
  };

  const selectedDeviceValue =
    preferences.inputDeviceId === 'default' ? '' : (preferences.inputDeviceId ?? '');
  const deviceOptions = [
    { value: '', label: 'Micro par défaut du système' },
    ...devices
      .filter((device) => device.deviceId !== 'default')
      .map((device) => ({
        value: device.deviceId,
        label: device.isDefault ? `${device.label} (par défaut)` : device.label,
      })),
  ];
  if (
    selectedDeviceValue &&
    !deviceOptions.some((option) => option.value === selectedDeviceValue)
  ) {
    deviceOptions.push({
      value: selectedDeviceValue,
      label: `Micro enregistré (${selectedDeviceValue})`,
    });
  }

  return (
    <div className="page settings-page">
      <header className="page-head">
        <p className="eyebrow">Confort & accessibilité</p>
        <h1>Réglages</h1>
        <p className="page-head__lead">
          Les réglages sont enregistrés uniquement sur cet appareil, dans le stockage local du
          navigateur. Chaque modification s’applique immédiatement à la session et au Tuner ouverts,
          sans compte ni serveur.
        </p>
      </header>

      <div className="callout callout--info" role="note">
        <strong>Réglages actifs.</strong> Micro, volume, sensibilité, latence, octave, tolérance,
        courbe d’origine, affichage du score et du résumé, contraste et mouvement réduit sont repris
        par la Session et le Tuner dès qu’ils sont modifiés.
      </div>

      {statusMessage ? (
        <p
          className="callout callout--success settings-status"
          role="status"
          data-testid="settings-status"
        >
          {statusMessage}
        </p>
      ) : null}

      <div className="settings-grid">
        <section className="panel" aria-labelledby="settings-audio-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Audio</p>
              <h2 id="settings-audio-title">Micro, volume & latence</h2>
            </div>
          </div>
          <div className="form-stack">
            <Select
              id="input-device"
              label="Périphérique d’entrée"
              options={deviceOptions}
              value={selectedDeviceValue}
              onChange={(event) => {
                const value = event.target.value;
                persistPatch({ inputDeviceId: value === '' ? null : value }, 'device');
              }}
              error={errors.device}
              hint={
                devicesError ??
                "Le choix est enregistré pour cet appareil et s'applique au Tuner et à la session. Les noms complets apparaissent après autorisation du micro."
              }
              data-testid="settings-input-device"
            />
            <Field
              id="music-volume"
              label="Volume de la musique"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={preferences.musicVolume}
              onChange={(event) => {
                const parsed = Number(event.target.value);
                if (!Number.isFinite(parsed)) return;
                persistPatch({ musicVolume: clampNumber(parsed, 0, 1) }, 'volume');
              }}
              error={errors.volume}
              hint={`Volume enregistré : ${formatPercent(preferences.musicVolume)}. Le volume agit immédiatement sur la musique de la session, sans toucher au micro.`}
              data-testid="settings-music-volume"
            />
            <Field
              id="latency-offset"
              label="Décalage de latence"
              type="number"
              inputMode="numeric"
              min={latencyBounds.minMs}
              max={latencyBounds.maxMs}
              step={latencyStep}
              value={latencyDraft}
              onChange={(event) => {
                const raw = event.target.value;
                setLatencyDraft(raw);
                if (raw.trim() === '') return;
                const parsed = Number(raw);
                if (!Number.isFinite(parsed)) return;
                try {
                  const saved = saveLatencyOffsetMs(parsed, { bounds: latencyBounds });
                  setLatencySaved(saved);
                  setPreferences((current) => ({ ...current, latencyOffsetMs: saved }));
                  setFieldError('latency', null);
                } catch (error) {
                  setFieldError('latency', error);
                }
              }}
              onBlur={() => {
                const parsed = latencyDraft.trim() === '' ? Number.NaN : Number(latencyDraft);
                if (!Number.isFinite(parsed)) {
                  setLatencyDraft(String(latencySaved));
                  return;
                }
                try {
                  const saved = saveLatencyOffsetMs(parsed, { bounds: latencyBounds });
                  setLatencySaved(saved);
                  setLatencyDraft(String(saved));
                  setPreferences((current) => ({ ...current, latencyOffsetMs: saved }));
                  setFieldError('latency', null);
                } catch (error) {
                  setFieldError('latency', error);
                }
              }}
              error={errors.latency}
              hint={`Enregistré sur cet appareil : ${latencySaved} ms. Entre ${latencyBounds.minMs} et +${latencyBounds.maxMs} ms (pas de ${latencyStep} ms) ; un offset positif avance la voix.`}
            />
            <Field
              id="latency-offset-slider"
              label="Curseur de décalage de latence"
              type="range"
              min={latencyBounds.minMs}
              max={latencyBounds.maxMs}
              step={latencyStep}
              value={latencySaved}
              onChange={(event) => {
                const parsed = Number(event.target.value);
                if (!Number.isFinite(parsed)) return;
                try {
                  const saved = saveLatencyOffsetMs(parsed, { bounds: latencyBounds });
                  setLatencySaved(saved);
                  setLatencyDraft(String(saved));
                  setPreferences((current) => ({ ...current, latencyOffsetMs: saved }));
                  setFieldError('latency', null);
                } catch (error) {
                  setFieldError('latency', error);
                }
              }}
              hint={`Valeur appliquée : ${latencySaved} ms. Sur mobile, le curseur va de −400 à +400 ms par pas de 10 ms ; sur ordinateur, de −300 à +300 ms.`}
              data-testid="settings-latency-slider"
            />
            <div className="latency-help" data-testid="latency-help">
              <p className="panel__hint">
                <IconInfo size={16} />
                Privilégiez des écouteurs filaires : les écouteurs Bluetooth ajoutent souvent 150 à
                250 ms de retard, variable selon le codec et le casque. La compensation reste
                approximative.
              </p>
              <ol className="latency-protocol" data-testid="latency-protocol">
                <li>
                  <strong>1. Mesurer :</strong> lancez la calibration guidée dans « Revoir
                  l’installation » (ou repérez l’écart entre le repère sonore et votre voix en
                  session).
                </li>
                <li>
                  <strong>2. Appliquer :</strong> reportez la valeur mesurée dans le décalage de
                  latence ci-dessus ou avec le curseur de la session compacte.
                </li>
                <li>
                  <strong>3. Réécouter :</strong> relancez la lecture et vérifiez que votre voix et
                  la musique coïncident ; ajustez par pas de 10 ms si nécessaire.
                </li>
              </ol>
            </div>
            <Field
              id="mic-sensitivity"
              label="Sensibilité du micro"
              type="number"
              inputMode="decimal"
              min={0}
              max={1}
              step={0.05}
              value={sensitivityDraft}
              onChange={(event) => {
                const raw = event.target.value;
                setSensitivityDraft(raw);
                if (raw.trim() === '') return;
                const parsed = Number(raw);
                if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return;
                const updated = persistPatch({ micSensitivity: parsed }, 'sensitivity');
                if (updated) setSensitivityDraft(raw);
              }}
              onBlur={() => {
                const parsed =
                  sensitivityDraft.trim() === '' ? Number.NaN : Number(sensitivityDraft);
                if (!Number.isFinite(parsed)) {
                  setSensitivityDraft(String(preferences.micSensitivity));
                  return;
                }
                const clamped = clampNumber(parsed, 0, 1);
                const updated = persistPatch({ micSensitivity: clamped }, 'sensitivity');
                if (updated) setSensitivityDraft(String(updated.micSensitivity));
              }}
              error={errors.sensitivity}
              hint={`Valeur enregistrée : ${preferences.micSensitivity} (0 = peu sensible, 1 = très sensible). Un réglage bas est plus sélectif avec le bruit de fond.`}
            />
            <p className="panel__hint tuner-link-hint">
              <IconInfo size={16} />
              Pour vérifier votre micro et votre voix sans chanson, ouvrez le Tuner.
            </p>
            <div>
              <Link to="/tuner" className={buttonClassName('secondary')}>
                Ouvrir le Tuner
                <IconArrowRight size={16} />
              </Link>
            </div>
          </div>
        </section>

        <section className="panel" aria-labelledby="settings-pitch-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Justesse</p>
              <h2 id="settings-pitch-title">Tolérance & octave</h2>
            </div>
          </div>
          <div className="form-stack">
            <Field
              id="tolerance-cents"
              label="Tolérance de la zone juste"
              type="number"
              inputMode="numeric"
              min={10}
              max={50}
              step={5}
              value={toleranceDraft}
              onChange={(event) => {
                const raw = event.target.value;
                setToleranceDraft(raw);
                if (raw.trim() === '') return;
                const parsed = Number(raw);
                if (!Number.isFinite(parsed) || parsed < 10 || parsed > 50) return;
                const updated = persistPatch({ toleranceCents: parsed }, 'tolerance');
                if (updated) setToleranceDraft(raw);
              }}
              onBlur={() => {
                const parsed = toleranceDraft.trim() === '' ? Number.NaN : Number(toleranceDraft);
                if (!Number.isFinite(parsed)) {
                  setToleranceDraft(String(preferences.toleranceCents));
                  return;
                }
                const clamped = Math.round(clampNumber(parsed, 10, 50));
                const updated = persistPatch({ toleranceCents: clamped }, 'tolerance');
                if (updated) setToleranceDraft(String(updated.toleranceCents));
              }}
              error={errors.tolerance}
              hint={`En cents, entre 10 et 50 (valeur enregistrée : ${preferences.toleranceCents}). Plus la valeur est basse, plus le repère est exigeant.`}
            />
            <Select
              id="octave-shift"
              label="Comparaison à l’octave"
              options={[
                { value: 'auto', label: 'Automatique' },
                { value: '-12', label: 'Une octave en dessous (−12)' },
                { value: '0', label: 'Aucune transposition (0)' },
                { value: '12', label: 'Une octave au-dessus (+12)' },
              ]}
              value={String(preferences.octaveShift)}
              onChange={(event) => {
                const value = event.target.value;
                const next: OctaveShift =
                  value === 'auto'
                    ? 'auto'
                    : value === '-12' || value === '0' || value === '12'
                      ? (Number(value) as OctaveShift)
                      : 'auto';
                persistPatch({ octaveShift: next }, 'octave');
              }}
              error={errors.octave}
              hint="Le mode automatique choisit l’octave la plus proche de la voix ; le décalage ne modifie jamais la partition."
            />
            <label className="session-checkbox" htmlFor="settings-show-curve">
              <input
                id="settings-show-curve"
                type="checkbox"
                checked={preferences.showOriginalPitchCurve}
                onChange={(event) =>
                  persistPatch({ showOriginalPitchCurve: event.target.checked }, 'curve')
                }
                aria-describedby="settings-show-curve-hint"
              />
              <span>Afficher la voix d’origine (courbe F0) dans le couloir</span>
            </label>
            <p id="settings-show-curve-hint" className="ui-field__hint">
              {preferences.showOriginalPitchCurve
                ? 'La courbe d’origine s’affiche en pointillés fins derrière les notes et votre trace lorsqu’elle existe.'
                : 'La courbe d’origine est masquée ; les notes cibles et votre voix restent visibles.'}
            </p>
            {errors.curve ? (
              <p className="ui-field__error" role="alert">
                {errors.curve}
              </p>
            ) : null}
          </div>
        </section>

        <section className="panel" aria-labelledby="settings-display-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Affichage</p>
              <h2 id="settings-display-title">Mouvement & contraste</h2>
            </div>
          </div>
          <p className="panel__hint">
            Le mouvement réduit respecte le réglage du système et peut aussi être imposé ici. Les
            repères non colorés (formes, pointillés, icônes et textes) restent disponibles avec le
            contraste renforcé.
          </p>
          <div className="form-stack">
            <label className="session-checkbox" htmlFor="settings-high-contrast">
              <input
                id="settings-high-contrast"
                type="checkbox"
                checked={preferences.highContrast}
                onChange={(event) =>
                  persistPatch({ highContrast: event.target.checked }, 'display')
                }
                aria-describedby="settings-high-contrast-hint"
              />
              <span>Contraste renforcé</span>
            </label>
            <p id="settings-high-contrast-hint" className="ui-field__hint">
              {preferences.highContrast
                ? 'Les bordures, le texte et les repères de la session sont renforcés pour mieux se distinguer.'
                : 'Utilise le thème standard ; activez cette option si les contours ou les repères manquent de contraste.'}
            </p>
            <label className="session-checkbox" htmlFor="settings-reduced-motion">
              <input
                id="settings-reduced-motion"
                type="checkbox"
                checked={preferences.reducedMotion}
                onChange={(event) =>
                  persistPatch({ reducedMotion: event.target.checked }, 'display')
                }
                aria-describedby="settings-reduced-motion-hint"
              />
              <span>Réduire les animations</span>
            </label>
            <p id="settings-reduced-motion-hint" className="ui-field__hint">
              {preferences.reducedMotion
                ? 'Les animations et transitions sont désactivées dans toute l’application.'
                : 'Les animations suivent le réglage de votre système ; cochez pour les désactiver partout.'}
            </p>
            <label className="session-checkbox" htmlFor="settings-show-score">
              <input
                id="settings-show-score"
                type="checkbox"
                checked={preferences.showScore}
                onChange={(event) => persistPatch({ showScore: event.target.checked }, 'display')}
                aria-describedby="settings-show-score-hint"
                data-testid="settings-show-score"
              />
              <span>Afficher le score, le combo et le résumé de fin de chanson</span>
            </label>
            <p id="settings-show-score-hint" className="ui-field__hint">
              {preferences.showScore
                ? 'Le score local, le combo et le résumé de fin de chanson sont affichés pendant la session.'
                : 'Le score, le combo et le résumé sont masqués : le couloir, les paroles, la justesse, le transport et les boutons Rejouer et Retour restent disponibles.'}
            </p>
            {errors.display ? (
              <p className="ui-field__error" role="alert">
                {errors.display}
              </p>
            ) : null}
            <div className="token-row" aria-label="Palette de repères accessibles">
              <span className="token-chip token-chip--primary">Cible</span>
              <span className="token-chip token-chip--accent">Voix</span>
              <span className="token-chip token-chip--success">Juste</span>
              <span className="token-chip token-chip--danger">Hors zone</span>
            </div>
          </div>
        </section>

        <section className="panel" aria-labelledby="settings-data-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Données</p>
              <h2 id="settings-data-title">Réinitialiser ou effacer</h2>
            </div>
          </div>
          <p className="panel__hint">
            Les réglages et les chansons restent sur cet appareil. Pour afficher l’espace utilisé
            chanson par chanson et nettoyer les fichiers orphelins, ouvrez la gestion du stockage.
          </p>
          <div className="settings-data-actions">
            <div className="settings-data-action">
              <div>
                <h3>Réinitialiser les réglages</h3>
                <p className="ui-field__hint">
                  Remet uniquement les réglages Audio et Affichage de cet appareil à leurs valeurs
                  par défaut. Les chansons, l’identifiant d’appareil et l’état d’installation ne
                  sont pas modifiés.
                </p>
              </div>
              <Button
                variant="secondary"
                onClick={() => openDialog('reset')}
                data-testid="open-reset-preferences"
              >
                Réinitialiser les réglages
              </Button>
            </div>
            <div className="settings-data-action settings-data-action--danger">
              <div>
                <h3>Effacer les données locales</h3>
                <p className="ui-field__hint">
                  Supprime de cet appareil toutes les chansons et blobs IndexedDB (copie locale de
                  la démo incluse), les préférences, l’identifiant d’appareil et l’état
                  d’installation. Les fichiers originaux de votre ordinateur et le cache de
                  l’application ne sont pas supprimés.
                </p>
              </div>
              <Button
                variant="danger"
                onClick={() => openDialog('clear')}
                data-testid="open-clear-local-data"
              >
                Effacer les données locales
              </Button>
            </div>
          </div>
          {errors.data ? (
            <p className="ui-field__error" role="alert">
              {errors.data}
            </p>
          ) : null}
          <div className="settings-storage-link">
            <Link to="/stockage" className={buttonClassName('ghost', 'sm')}>
              Gérer le stockage
              <IconArrowRight size={16} />
            </Link>
          </div>
        </section>
      </div>

      <div className="page-actions">
        <Link
          to="/bienvenue"
          state={{ returnTo: '/reglages' }}
          className={buttonClassName('ghost')}
          data-testid="review-onboarding"
        >
          Revoir l’installation
        </Link>
        <Link to="/session" className={buttonClassName('secondary')}>
          Aller à la session
          <IconArrowRight size={16} />
        </Link>
        <Link to="/" className={buttonClassName('ghost')}>
          Retour à l’accueil
        </Link>
      </div>

      <Modal
        open={dialog === 'reset'}
        onClose={closeDialog}
        title="Réinitialiser les réglages ?"
        description="Les réglages Audio et Affichage de cet appareil reviennent à leurs valeurs par défaut."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeDialog} disabled={dialogBusy}>
              Annuler
            </Button>
            <Button onClick={confirmResetPreferences} data-testid="confirm-reset-preferences">
              Réinitialiser les réglages
            </Button>
          </>
        }
      >
        <p>
          Seront remis aux valeurs par défaut : micro par défaut du système, volume 80 %,
          sensibilité 0,5, latence 0 ms, octave automatique, tolérance 35 cents, courbe d’origine
          affichée, score et résumé affichés, contraste normal et animations non réduites.
        </p>
        <p className="panel__hint">
          Ne seront pas supprimés : chansons et blobs de la bibliothèque, identifiant d’appareil,
          état d’installation et cache de l’application.
        </p>
        {dialogError ? (
          <p className="ui-field__error" role="alert" data-testid="settings-dialog-error">
            {dialogError}
          </p>
        ) : null}
      </Modal>

      <Modal
        open={dialog === 'clear'}
        onClose={closeDialog}
        title="Effacer toutes les données locales ?"
        description="Cette action est définitive et ne peut pas être annulée."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeDialog} disabled={dialogBusy}>
              Annuler
            </Button>
            <Button
              variant="danger"
              onClick={() => void confirmClearData()}
              disabled={dialogBusy}
              data-testid="confirm-clear-local-data"
            >
              {dialogBusy ? 'Effacement…' : 'Effacer toutes les données'}
            </Button>
          </>
        }
      >
        <p>
          Seront supprimés de cet appareil : toutes les chansons et blobs IndexedDB (y compris la
          copie locale de la démo), les préférences Audio et Affichage, l’identifiant d’appareil et
          l’état d’installation.
        </p>
        <p className="panel__hint">
          Ne seront pas supprimés : les fichiers audio, LRC et partitions présents sur votre
          ordinateur, ainsi que le cache de l’application (service worker et ressources).
        </p>
        {dialogError ? (
          <p className="ui-field__error" role="alert" data-testid="settings-dialog-error">
            {dialogError}
          </p>
        ) : null}
      </Modal>
    </div>
  );
}
