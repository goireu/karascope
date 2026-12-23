import { Link } from 'react-router-dom';
import { Button, buttonClassName } from '../../ui';
import { IconArrowRight, IconLyrics, IconMic, IconNote, IconVoice } from '../shell/icons';

const PREVIEW_NOTES = [
  { left: '6%', width: '8%', top: '22%' },
  { left: '16%', width: '8%', top: '22%' },
  { left: '26%', width: '10%', top: '22%' },
  { left: '38%', width: '8%', top: '34%' },
  { left: '48%', width: '14%', top: '12%' },
  { left: '64%', width: '12%', top: '34%' },
  { left: '78%', width: '8%', top: '22%' },
  { left: '88%', width: '8%', top: '22%' },
];

export function SessionPage() {
  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Écran de chant</p>
        <h1>Session de chant</h1>
        <p className="page-head__lead">
          Le futur studio de Karascope : la partition défile, la voix s’affiche en direct et chaque
          note indique si vous êtes dans le couloir.
        </p>
      </header>

      <div className="callout callout--info" role="note">
        <strong>Aperçu de la prochaine étape.</strong> La capture micro, la détection de hauteur et
        le transport audio seront branchés dans l’épopée suivante. Cet écran présente la structure
        et les composants du shell.
      </div>

      <section className="session-preview" aria-labelledby="lane-title">
        <div className="panel panel--lane">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Couloir de hauteur</p>
              <h2 id="lane-title">Au clair de la lune</h2>
            </div>
            <span className="pill">Aperçu statique</span>
          </div>
          <div className="pitch-lane" aria-hidden="true">
            <span className="pitch-lane__guide" />
            <span className="pitch-lane__voice" />
            {PREVIEW_NOTES.map((note, index) => (
              <span
                key={index}
                className="pitch-lane__note"
                style={{ left: note.left, width: note.width, top: note.top }}
              />
            ))}
            <span className="pitch-lane__playhead" />
          </div>
          <p className="panel__hint">
            Notes cibles (blocs clairs), couloir de justesse (bande centrale) et courbe de voix
            (ligne chaude) seront rendus sur Canvas dans la session réelle.
          </p>
        </div>

        <div className="panel">
          <div className="panel__header">
            <div>
              <p className="eyebrow">Paroles</p>
              <h2>Texte synchronisé</h2>
            </div>
            <IconLyrics size={22} />
          </div>
          <ul className="lyrics-preview">
            <li className="lyrics-preview__line lyrics-preview__line--active">
              <span>00:02.50</span>Au clair de la lune,
            </li>
            <li className="lyrics-preview__line">
              <span>00:07.50</span>Mon ami Pierrot,
            </li>
            <li className="lyrics-preview__line">
              <span>00:12.50</span>Prête-moi ta plume,
            </li>
            <li className="lyrics-preview__line">
              <span>00:17.50</span>Pour écrire un mot.
            </li>
          </ul>
        </div>
      </section>

      <section className="readiness-grid" aria-label="Ce que la session utilisera">
        <article className="card card--compact">
          <span className="card__icon">
            <IconMic size={22} />
          </span>
          <h3>Capture micro</h3>
          <p>Choisir un périphérique, demander la permission et mesurer la latence.</p>
        </article>
        <article className="card card--compact">
          <span className="card__icon">
            <IconVoice size={22} />
          </span>
          <h3>Détection de hauteur</h3>
          <p>Suivre la fondamentale dans un AudioWorklet, avec lissage et détection du silence.</p>
        </article>
        <article className="card card--compact">
          <span className="card__icon">
            <IconNote size={22} />
          </span>
          <h3>Transport audio</h3>
          <p>Synchroniser la lecture, le compte à rebours et les notes cibles.</p>
        </article>
      </section>

      <div className="page-actions">
        <Button disabled>
          <IconMic size={18} />
          Démarrer la session — bientôt
        </Button>
        <Link to="/reglages" className={buttonClassName('secondary')}>
          Voir les réglages
          <IconArrowRight size={16} />
        </Link>
        <Link to="/" className={buttonClassName('ghost')}>
          Retour à l’accueil
        </Link>
      </div>
    </div>
  );
}
