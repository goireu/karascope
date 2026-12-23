import { Link } from 'react-router-dom';
import { buttonClassName } from '../../ui';

export function NotFoundPage() {
  return (
    <div className="page page--centered">
      <p className="eyebrow">Erreur 404</p>
      <h1>Page introuvable</h1>
      <p className="page-head__lead">
        Cette adresse ne correspond à aucun écran de Karascope. Revenez à l’accueil pour retrouver
        la session et les réglages.
      </p>
      <Link to="/" className={buttonClassName('primary', 'lg')}>
        Retour à l’accueil
      </Link>
    </div>
  );
}
