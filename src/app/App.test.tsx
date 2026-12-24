import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ONBOARDING_STORAGE_KEY,
  ONBOARDING_VERSION,
  isOnboardingDone,
  updatePreferences,
} from '../storage';
import { App } from './App';

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(
    ONBOARDING_STORAGE_KEY,
    JSON.stringify({ onboardingDone: true, version: ONBOARDING_VERSION, micDenied: false }),
  );
  window.history.pushState({}, '', '/');
});

afterEach(() => {
  window.history.pushState({}, '', '/');
});

describe('App — fumée et routes', () => {
  it('rend le composant racine avec la page d’accueil', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: /Chantez juste/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Voyez votre voix.');
    expect(document.title).toBe('Accueil — Karascope');
    expect(screen.getByRole('navigation', { name: 'Navigation principale' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Aller au contenu principal' })).toHaveAttribute(
      'href',
      '#contenu',
    );
    expect(screen.getByRole('link', { name: 'Accueil' })).toHaveAttribute('aria-current', 'page');
  });

  it.each([
    {
      path: '/',
      heading: /Chantez juste/,
      title: 'Accueil — Karascope',
    },
    {
      path: '/session',
      heading: 'Session de chant',
      title: 'Session de chant — Karascope',
    },
    {
      path: '/reglages',
      heading: 'Réglages',
      title: 'Réglages — Karascope',
    },
    {
      path: '/stockage',
      heading: 'Stockage',
      title: 'Stockage — Karascope',
    },
    {
      path: '/tuner',
      heading: 'Tuner',
      title: 'Tuner — Karascope',
    },
    {
      path: '/session/',
      heading: 'Session de chant',
      title: 'Session de chant — Karascope',
    },
    {
      path: '/adresse-inconnue',
      heading: 'Page introuvable',
      title: 'Page introuvable — Karascope',
    },
  ])('ouvre directement $path avec un titre unique', ({ path, heading, title }) => {
    window.history.pushState({}, '', path);
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(document.title).toBe(title);
  });

  it('respecte une base de déploiement sous-chemin dans le routeur (#51)', () => {
    window.history.pushState({}, '', '/karascope/session');
    render(<App basename="/karascope" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Session de chant' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).getByRole('link', { name: 'Session' })).toHaveAttribute(
      'href',
      '/karascope/session',
    );
    expect(within(nav).getByRole('link', { name: 'Réglages' })).toHaveAttribute(
      'href',
      '/karascope/reglages',
    );
  });

  it('donne un titre de document différent à chaque écran', async () => {
    const user = userEvent.setup();
    render(<App />);
    const titles = new Set<string>([document.title]);

    await user.click(screen.getByRole('link', { name: 'Session' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Session de chant' })).toBeInTheDocument();
    titles.add(document.title);

    await user.click(screen.getByRole('link', { name: 'Réglages' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Réglages' })).toBeInTheDocument();
    titles.add(document.title);

    expect(titles.size).toBe(3);
    expect(titles).toEqual(
      new Set(['Accueil — Karascope', 'Session de chant — Karascope', 'Réglages — Karascope']),
    );
  });
});

describe('App — navigation souris et clavier', () => {
  it('navigue entre les trois écrans à la souris et met à jour le lien actif', async () => {
    const user = userEvent.setup();
    render(<App />);
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });

    await user.click(within(nav).getByRole('link', { name: 'Session' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Session de chant' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Session' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Accueil' })).not.toHaveAttribute('aria-current');

    await user.click(within(nav).getByRole('link', { name: 'Réglages' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Réglages' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Réglages' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await user.click(within(nav).getByRole('link', { name: 'Accueil' }));
    expect(screen.getByRole('heading', { level: 1, name: /Chantez juste/ })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Accueil' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(document.title).toBe('Accueil — Karascope');
  });

  it('atteint les liens au clavier et active la navigation avec Entrée', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(document.body).toHaveFocus();

    await user.tab();
    expect(screen.getByRole('link', { name: 'Aller au contenu principal' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'Karascope — Accueil' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'Accueil' })).toHaveFocus();
    await user.tab();
    const sessionLink = screen.getByRole('link', { name: 'Session' });
    expect(sessionLink).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(screen.getByRole('heading', { level: 1, name: 'Session de chant' })).toBeInTheDocument();
    expect(document.title).toBe('Session de chant — Karascope');
    // Le focus est replacé sur le contenu principal après la navigation.
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('relie les appels à l’action de l’accueil aux écrans correspondants', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('link', { name: /Ouvrir la session/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'Session de chant' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Retour à l’accueil' }));
    await user.click(screen.getByRole('link', { name: /Préparer les réglages/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'Réglages' })).toBeInTheDocument();
    expect(screen.getByLabelText('Décalage de latence')).toBeEnabled();
    expect(screen.getByLabelText('Sensibilité du micro')).toBeEnabled();
  });
});

describe('App — modale de la démo', () => {
  it('ouvre la modale, piège le focus, la ferme avec Échap et restaure le focus', async () => {
    const user = userEvent.setup();
    render(<App />);
    const trigger = screen.getByRole('button', { name: 'Découvrir la démo' });

    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'La démo incluse' });
    expect(dialog).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Mélodie guide et accompagnement entièrement synthétisés/),
    ).toBeInTheDocument();
    const closeButton = within(dialog).getByRole('button', { name: 'Fermer la fenêtre' });
    expect(closeButton).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('navigue vers la session depuis la modale et referme celle-ci', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Découvrir la démo' }));
    await user.click(screen.getByRole('link', { name: 'Voir l’écran Session' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Session de chant' })).toBeInTheDocument();
  });
});

describe('App — préférences d’affichage globales (#40)', () => {
  it('applique contraste et mouvement réduit à toute la coque immédiatement', () => {
    window.localStorage.clear();
    window.localStorage.setItem(
      ONBOARDING_STORAGE_KEY,
      JSON.stringify({ onboardingDone: true, version: ONBOARDING_VERSION, micDenied: false }),
    );
    const { container } = render(<App />);
    const shell = container.querySelector('.app-shell');
    expect(shell).toHaveAttribute('data-high-contrast', 'false');
    expect(shell).toHaveAttribute('data-reduced-motion', 'false');

    act(() => {
      updatePreferences({ highContrast: true, reducedMotion: true });
    });
    expect(shell).toHaveAttribute('data-high-contrast', 'true');
    expect(shell).toHaveAttribute('data-reduced-motion', 'true');
    window.localStorage.clear();
  });
});

describe('App — onboarding au premier lancement (#41)', () => {
  it('affiche l’installation avant l’accueil, étape 1 sur 3, puis laisse accéder à la bibliothèque', async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    window.history.pushState({}, '', '/');
    render(<App />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Bienvenue dans Karascope' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Étape 1 sur 3');
    expect(
      screen.queryByRole('heading', { level: 1, name: /Chantez juste/ }),
    ).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/bienvenue');

    await user.click(screen.getByTestId('onboarding-skip'));
    expect(screen.getByRole('heading', { level: 1, name: /Chantez juste/ })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    expect(isOnboardingDone()).toBe(true);
  });

  it('respecte le mouvement réduit et le clavier pendant l’installation', async () => {
    window.localStorage.clear();
    updatePreferences({ reducedMotion: true, highContrast: true });
    const user = userEvent.setup();
    window.history.pushState({}, '', '/');
    const { container } = render(<App />);
    const shell = container.querySelector('.app-shell');
    expect(shell).toHaveAttribute('data-reduced-motion', 'true');
    expect(shell).toHaveAttribute('data-high-contrast', 'true');
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Étape 1 sur 3');

    expect(screen.getByRole('main')).toHaveFocus();
    await user.tab();
    expect(screen.getByTestId('onboarding-skip')).toHaveFocus();
  });

  it('rouvre l’installation depuis les Réglages avec le lien « Revoir l’installation »', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', '/reglages');
    render(<App />);
    const link = screen.getByTestId('review-onboarding');
    expect(link).toHaveAttribute('href', '/bienvenue');
    await user.click(link);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Revoir l’installation' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-progress')).toHaveTextContent('Étape 1 sur 3');
  });
});
