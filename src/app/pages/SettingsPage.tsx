import { Link } from 'react-router-dom';
import { Button, buttonClassName, Field, Select } from '../../ui';
import { IconArrowRight } from '../shell/icons';

const INPUT_OPTIONS = [
  { value: 'default', label: 'Micro par défaut du système' },
  { value: 'usb', label: 'Micro USB (exemple)' },
];

export function SettingsPage() {
  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Confort & accessibilité</p>
        <h1>Réglages</h1>
        <p className="page-head__lead">
          Les réglages seront enregistrés uniquement sur cet appareil, dans le stockage local du
          navigateur. Ils s’adapteront au micro et aux préférences de chaque personne.
        </p>
      </header>

      <div className="callout callout--info" role="note">
        <strong>Aperçu des prochains réglages.</strong> Les champs ci-dessous montrent les
        composants accessibles du socle. Ils seront activés et persistés avec l’écran de session.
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
              hint="Le choix restera lié à cet appareil."
              disabled
            />
            <Field
              id="latency-offset"
              label="Décalage de latence"
              type="number"
              inputMode="numeric"
              min={-400}
              max={400}
              step={5}
              defaultValue={0}
              hint="En millisecondes, entre −400 et +400. Ajusté après un calibrage."
              disabled
            />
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
              defaultValue={35}
              hint="En cents, entre 5 et 50. Plus la valeur est basse, plus le repère est exigeant."
              disabled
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
              defaultValue="auto"
              hint="La comparaison automatique choisit l’octave la plus proche de la voix."
              disabled
            />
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
            Le mouvement réduit respecte déjà le réglage du système. Un mode contraste renforcé et
            des repères non colorés seront proposés ici.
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
