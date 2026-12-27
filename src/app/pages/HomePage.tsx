import { useState } from 'react';
import { Link } from 'react-router-dom';
import { buttonClassName, Button, Modal } from '../../ui';
import type { LibrarySectionProps } from '../library/LibrarySection';
import { LibrarySection } from '../library/LibrarySection';
import {
  IconArrowRight,
  IconLyrics,
  IconMic,
  IconNote,
  IconSpark,
  IconVoice,
} from '../shell/icons';

const ACTIVE_LYRIC_LINES = [
  { time: '00:02.50', text: 'Au clair de la lune,' },
  { time: '00:07.50', text: 'Mon ami Pierrot,' },
  { time: '00:12.50', text: 'Prête-moi ta plume,' },
  { time: '00:17.50', text: 'Pour écrire un mot.' },
];

const WAVE_BARS = [
  28, 44, 62, 38, 74, 52, 86, 64, 46, 78, 58, 90, 70, 48, 66, 82, 54, 40, 72, 60, 88, 50, 68, 36,
];

export function HomePage({ storageFactory, storageManager }: LibrarySectionProps = {}) {
  const [demoOpen, setDemoOpen] = useState(false);

  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero__content">
          <p className="eyebrow">
            <IconSpark size={16} />
            Karaoké local-first, sans compte ni serveur
          </p>
          <h1 id="hero-title" className="hero__title">
            Chantez juste.
            <span className="hero__title-accent">Voyez votre voix.</span>
          </h1>
          <p className="hero__lead">
            Karascope superpose la mélodie cible, vos paroles synchronisées et la hauteur de votre
            voix dans un couloir lisible. Tout fonctionne dans votre navigateur : aucun fichier ne
            quitte votre appareil.
          </p>
          <div className="hero__actions">
            <Link to="/session" className={buttonClassName('primary', 'lg')}>
              <IconMic size={20} />
              Ouvrir la session
              <IconArrowRight size={18} />
            </Link>
            <Button variant="secondary" size="lg" onClick={() => setDemoOpen(true)}>
              Découvrir la démo
            </Button>
          </div>
          <dl className="hero__stats" aria-label="Chiffres clés de la démo">
            <div className="hero__stat">
              <dt>Durée</dt>
              <dd>45 s</dd>
            </div>
            <div className="hero__stat">
              <dt>Tempo</dt>
              <dd>96 BPM</dd>
            </div>
            <div className="hero__stat">
              <dt>Notes cibles</dt>
              <dd>44</dd>
            </div>
            <div className="hero__stat">
              <dt>Confidentialité</dt>
              <dd>100 % local</dd>
            </div>
          </dl>
        </div>

        <div className="hero__preview" aria-hidden="true">
          <div className="preview-card">
            <div className="preview-card__top">
              <span className="preview-card__badge">Démo</span>
              <span className="preview-card__title">Au clair de la lune</span>
            </div>
            <div className="wave-bars">
              {WAVE_BARS.map((height, index) => (
                <span key={index} style={{ height: `${height}%` }} />
              ))}
            </div>
            <div className="preview-card__lyrics">
              {ACTIVE_LYRIC_LINES.slice(0, 3).map((line, index) => (
                <p
                  key={line.time}
                  className={
                    index === 0
                      ? 'preview-card__line preview-card__line--active'
                      : 'preview-card__line'
                  }
                >
                  <span className="preview-card__time">{line.time}</span>
                  {line.text}
                </p>
              ))}
            </div>
            <div className="preview-card__meter">
              <span className="preview-card__meter-fill" />
            </div>
          </div>
        </div>
      </section>

      <LibrarySection storageFactory={storageFactory} storageManager={storageManager} />

      <section className="section" aria-labelledby="features-title">
        <div className="section__head">
          <p className="eyebrow">Pensé pour progresser</p>
          <h2 id="features-title">Trois repères, une seule voix</h2>
          <p className="section__lead">
            Le couloir de hauteur rend la justesse visible, sans jargon musical et sans jamais
            quitter votre navigateur.
          </p>
        </div>
        <div className="card-grid">
          <article className="card">
            <span className="card__icon">
              <IconVoice size={24} />
            </span>
            <h3>Votre voix, en direct</h3>
            <p>
              La hauteur détectée par le micro s’affiche en temps réel face à la note cible, avec un
              indicateur en cents et une tolérance réglable.
            </p>
          </article>
          <article className="card">
            <span className="card__icon">
              <IconLyrics size={24} />
            </span>
            <h3>Des paroles alignées</h3>
            <p>
              Les fichiers LRC standard ou enrichis mot à mot et les sous-titres SRT se
              synchronisent sur la partition, avec un décalage global maîtrisé et des paroles
              filtrées (texte et ponctuation uniquement).
            </p>
          </article>
          <article className="card">
            <span className="card__icon">
              <IconNote size={24} />
            </span>
            <h3>Un répertoire local</h3>
            <p>
              Chansons, audios, paroles et partitions restent dans le stockage du navigateur. Aucun
              compte, aucun envoi vers un service tiers.
            </p>
          </article>
        </div>
      </section>

      <section className="section" aria-labelledby="demo-title">
        <div className="demo-panel">
          <div className="demo-panel__content">
            <p className="eyebrow">Démo libre de droits</p>
            <h2 id="demo-title">Au clair de la lune</h2>
            <p className="demo-panel__text">
              Un premier couplet traditionnel, une mélodie guide synthétisée et un accompagnement
              original généré par script : de quoi tester la justesse sans aucune question de
              droits.
            </p>
            <ul className="check-list">
              <li>8 vers synchronisés, alignés sur la partition</li>
              <li>44 notes cibles, de l’introduction au dernier mot</li>
              <li>Audio PCM 48 kHz, mono, 16 bits — 45 secondes</li>
              <li>Mélodie et accompagnement synthétisés, aucun enregistrement sous droit</li>
            </ul>
            <div className="demo-panel__actions">
              <Button onClick={() => setDemoOpen(true)}>Voir les détails de la démo</Button>
              <Link to="/reglages" className={buttonClassName('ghost')}>
                Préparer les réglages
                <IconArrowRight size={16} />
              </Link>
            </div>
          </div>
          <div className="demo-panel__aside" aria-hidden="true">
            <div className="demo-note-strip">
              {[38, 58, 38, 70, 84, 70, 38, 58, 38, 46, 60, 38, 70, 58, 38, 52].map(
                (width, index) => (
                  <span key={index} style={{ width: `${width}%` }} />
                ),
              )}
            </div>
            <div className="demo-panel__badge">Domaine public</div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="steps-title">
        <div className="section__head">
          <p className="eyebrow">Feuille de route</p>
          <h2 id="steps-title">La démo est prête, la scène arrive</h2>
          <p className="section__lead">
            Cette version pose le socle : shell accessible, modèle de partition, parseur LRC, démo
            reproductible et stockage local. La capture micro et le moteur audio arrivent ensuite.
          </p>
        </div>
        <ol className="steps-list">
          <li className="step-card">
            <span className="step-card__number">01</span>
            <h3>Choisir une chanson</h3>
            <p>
              La bibliothèque locale et l’import audio + sous-titres avec partition générée
              automatiquement.
            </p>
          </li>
          <li className="step-card">
            <span className="step-card__number">02</span>
            <h3>Suivre la mélodie</h3>
            <p>Le couloir de hauteur, la courbe d’origine et les paroles synchronisées.</p>
          </li>
          <li className="step-card">
            <span className="step-card__number">03</span>
            <h3>Régler son confort</h3>
            <p>Latence, tolérance, octave et accessibilité, mémorisées sur votre appareil.</p>
          </li>
        </ol>
      </section>

      <Modal
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        title="La démo incluse"
        description="« Au clair de la lune », premier couplet traditionnel du domaine public."
        footer={
          <>
            <Link
              to="/session"
              className={buttonClassName('secondary')}
              onClick={() => setDemoOpen(false)}
            >
              Voir l’écran Session
            </Link>
            <Button onClick={() => setDemoOpen(false)}>Fermer</Button>
          </>
        }
      >
        <p>
          Le script <code>npm run generate:demo</code> produit un WAV PCM 48 kHz, le fichier LRC
          synchronisé et la partition <code>chart.json</code> à partir de la même grille rythmique.
          Deux exécutions donnent exactement les mêmes fichiers, vérifiés par empreinte SHA-256.
        </p>
        <ul className="check-list">
          <li>Mélodie guide et accompagnement entièrement synthétisés.</li>
          <li>Paroles traditionnelles du domaine public, aucun enregistrement sous droit.</li>
          <li>Crédits et sommes de contrôle fournis dans le dossier de la démo.</li>
        </ul>
      </Modal>
    </>
  );
}
