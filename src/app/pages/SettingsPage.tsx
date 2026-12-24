import { useState } from 'react';
import { Link } from 'react-router-dom';
import { loadLatencyOffsetMs, saveLatencyOffsetMs } from '../../audio/latency';
import { loadPreferences, updatePreferences, type OctaveShift } from '../../storage';
import { Button, buttonClassName, Field, Select } from '../../ui';
import { IconArrowRight, IconInfo } from '../shell/icons';

const INPUT_OPTIONS = [
  { value: 'default', label: 'Micro par défaut du système' },
  { value: 'usb', label: 'Micro USB (exemple)' },
];

function storageErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : "Les réglages n'ont pas pu être enregistrés dans le stockage local du navigateur.";
}

export function SettingsPage() {
  const [latencyDraft, setLatencyDraft] = useState(() => String(loadLatencyOffsetMs()));
  const [latencySaved, setLatencySaved] = useState(() => loadLatencyOffsetMs());
  const [latencyError, setLatencyError] = useState<string | null>(null);
  const [sensitivityDraft, setSensitivityDraft] = useState(() =>
    String(loadPreferences().micSensitivity),
  );
  const [sensitivitySaved, setSensitivitySaved] = useState(() => loadPreferences().micSensitivity);
  const [sensitivityError, setSensitivityError] = useState<string | null>(null);
  const [toleranceDraft, setToleranceDraft] = useState(() =>
    String(loadPreferences().toleranceCents),
  );
  const [toleranceSaved, setToleranceSaved] = useState(() => loadPreferences().toleranceCents);
  const [toleranceError, setToleranceError] = useState<string | null>(null);
  const [octaveShift, setOctaveShift] = useState<OctaveShift>(() => loadPreferences().octaveShift);
  const [octaveError, setOctaveError] = useState<string | null>(null);
  const [showCurve, setShowCurve] = useState(() => loadPreferences().showOriginalPitchCurve);
  const [curveError, setCurveError] = useState<string | null>(null);

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Confort & accessibilité</p>
        <h1>Réglages</h1>
        <p className="page-head__lead">
          Les réglages sont enregistrés uniquement sur cet appareil, dans le stockage local du
          navigateur. Latence, sensibilité, tolérance, octave et courbe d’origine s’appliquent à la
          session de chant ; la bibliothèque reprendra ces valeurs dans les prochaines étapes.
        </p>
      </header>

      <div className="callout callout--info" role="note">
        <strong>Réglages actifs.</strong> Latence, sensibilité, tolérance de justesse, comparaison
        d’octave et courbe d’origine sont enregistrés par appareil et repris par l’écran Session.
      </div>

      <div className="settings-grid">
        <section className="panel" aria-labelledby="settings-audio-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Audio</p>
              <h2 id="settings-audio-title">Micro & latence</h2>
            </div>
          </div>
          <div className="form-stack">
            <Select
              id="input-device"
              label="Périphérique d’entrée"
              options={INPUT_OPTIONS}
              defaultValue="default"
              hint="Le choix restera lié à cet appareil. En attendant, sélectionnez votre micro dans le Tuner."
              disabled
            />
            <Field
              id="latency-offset"
              label="Décalage de latence"
              type="number"
              inputMode="numeric"
              min={-300}
              max={300}
              step={5}
              value={latencyDraft}
              onChange={(event) => {
                const raw = event.target.value;
                setLatencyDraft(raw);
                if (raw.trim() === '') return;
                const parsed = Number(raw);
                if (!Number.isFinite(parsed)) return;
                try {
                  setLatencySaved(saveLatencyOffsetMs(parsed));
                  setLatencyError(null);
                } catch (error) {
                  setLatencyError(storageErrorMessage(error));
                }
              }}
              onBlur={() => {
                const parsed = latencyDraft.trim() === '' ? Number.NaN : Number(latencyDraft);
                if (!Number.isFinite(parsed)) {
                  setLatencyDraft(String(latencySaved));
                  return;
                }
                try {
                  const saved = saveLatencyOffsetMs(parsed);
                  setLatencySaved(saved);
                  setLatencyDraft(String(saved));
                  setLatencyError(null);
                } catch (error) {
                  setLatencyError(storageErrorMessage(error));
                }
              }}
              error={latencyError ?? undefined}
              hint={`Enregistré sur cet appareil : ${latencySaved} ms. Entre −300 et +300 ms ; un offset positif avance la voix.`}
            />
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
                try {
                  const updated = updatePreferences({ micSensitivity: parsed });
                  setSensitivitySaved(updated.micSensitivity);
                  setSensitivityError(null);
                } catch (error) {
                  setSensitivityError(storageErrorMessage(error));
                }
              }}
              onBlur={() => {
                const parsed =
                  sensitivityDraft.trim() === '' ? Number.NaN : Number(sensitivityDraft);
                if (!Number.isFinite(parsed)) {
                  setSensitivityDraft(String(sensitivitySaved));
                  return;
                }
                const clamped = Math.min(1, Math.max(0, parsed));
                try {
                  const updated = updatePreferences({ micSensitivity: clamped });
                  setSensitivitySaved(updated.micSensitivity);
                  setSensitivityDraft(String(updated.micSensitivity));
                  setSensitivityError(null);
                } catch (error) {
                  setSensitivityError(storageErrorMessage(error));
                }
              }}
              error={sensitivityError ?? undefined}
              hint={`Valeur enregistrée : ${sensitivitySaved} (0 = peu sensible, 1 = très sensible). Un réglage bas est plus sélectif avec le bruit de fond.`}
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
              min={5}
              max={50}
              step={5}
              value={toleranceDraft}
              onChange={(event) => {
                const raw = event.target.value;
                setToleranceDraft(raw);
                if (raw.trim() === '') return;
                const parsed = Number(raw);
                if (!Number.isFinite(parsed) || parsed < 5 || parsed > 50) return;
                try {
                  const updated = updatePreferences({ toleranceCents: parsed });
                  setToleranceSaved(updated.toleranceCents);
                  setToleranceError(null);
                } catch (error) {
                  setToleranceError(storageErrorMessage(error));
                }
              }}
              onBlur={() => {
                const parsed = toleranceDraft.trim() === '' ? Number.NaN : Number(toleranceDraft);
                if (!Number.isFinite(parsed)) {
                  setToleranceDraft(String(toleranceSaved));
                  return;
                }
                const clamped = Math.min(50, Math.max(5, Math.round(parsed)));
                try {
                  const updated = updatePreferences({ toleranceCents: clamped });
                  setToleranceSaved(updated.toleranceCents);
                  setToleranceDraft(String(updated.toleranceCents));
                  setToleranceError(null);
                } catch (error) {
                  setToleranceError(storageErrorMessage(error));
                }
              }}
              error={toleranceError ?? undefined}
              hint={`En cents, entre 5 et 50 (valeur enregistrée : ${toleranceSaved}). Plus la valeur est basse, plus le repère est exigeant.`}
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
              value={String(octaveShift)}
              onChange={(event) => {
                const value = event.target.value;
                const next: OctaveShift =
                  value === 'auto'
                    ? 'auto'
                    : value === '-12' || value === '0' || value === '12'
                      ? (Number(value) as OctaveShift)
                      : 'auto';
                try {
                  const updated = updatePreferences({ octaveShift: next });
                  setOctaveShift(updated.octaveShift);
                  setOctaveError(null);
                } catch (error) {
                  setOctaveError(storageErrorMessage(error));
                }
              }}
              error={octaveError ?? undefined}
              hint="Le mode automatique choisit l’octave la plus proche de la voix ; le décalage ne modifie jamais la partition."
            />
            <label className="session-checkbox" htmlFor="settings-show-curve">
              <input
                id="settings-show-curve"
                type="checkbox"
                checked={showCurve}
                onChange={(event) => {
                  try {
                    const updated = updatePreferences({
                      showOriginalPitchCurve: event.target.checked,
                    });
                    setShowCurve(updated.showOriginalPitchCurve);
                    setCurveError(null);
                  } catch (error) {
                    setCurveError(storageErrorMessage(error));
                  }
                }}
                aria-describedby="settings-show-curve-hint"
              />
              <span>Afficher la voix d’origine (courbe F0) dans le couloir</span>
            </label>
            <p id="settings-show-curve-hint" className="ui-field__hint">
              {showCurve
                ? 'La courbe d’origine s’affiche en pointillés fins derrière les notes et votre trace lorsqu’elle existe.'
                : 'La courbe d’origine est masquée ; les notes cibles et votre voix restent visibles.'}
            </p>
            {curveError ? (
              <p className="ui-field__error" role="alert">
                {curveError}
              </p>
            ) : null}
          </div>
        </section>

        <section className="panel" aria-labelledby="settings-comfort-title">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Confort</p>
              <h2 id="settings-comfort-title">Mouvement & contraste</h2>
            </div>
          </div>
          <p className="panel__hint">
            Le mouvement réduit respecte déjà le réglage du système. La session utilise aussi des
            repères non colorés (formes, pointillés, icônes et textes) pour rester lisible sans la
            couleur.
          </p>
          <div className="token-row" aria-label="Palette de repères accessibles">
            <span className="token-chip token-chip--primary">Cible</span>
            <span className="token-chip token-chip--accent">Voix</span>
            <span className="token-chip token-chip--success">Juste</span>
            <span className="token-chip token-chip--danger">Hors zone</span>
          </div>
          <Button variant="secondary" disabled>
            Enregistrer les réglages — bientôt
          </Button>
        </section>
      </div>

      <div className="page-actions">
        <Link to="/session" className={buttonClassName('secondary')}>
          Aller à la session
          <IconArrowRight size={16} />
        </Link>
        <Link to="/" className={buttonClassName('ghost')}>
          Retour à l’accueil
        </Link>
      </div>
    </div>
  );
}
