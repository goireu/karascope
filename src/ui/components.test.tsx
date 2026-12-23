import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Field } from './Field';
import { Select } from './Select';
import { ToastProvider } from './Toast';
import { useToast } from './toast-context';

afterEach(() => {
  vi.useRealTimers();
});

describe('Button', () => {
  it('rend un bouton de type button par défaut et transmet les classes de variante', () => {
    render(
      <Button variant="secondary" size="lg" fullWidth className="ma-classe">
        Envoyer
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Envoyer' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass(
      'ui-button',
      'ui-button--secondary',
      'ui-button--lg',
      'ui-button--full',
      'ma-classe',
    );
  });

  it('gère le clic, l’état désactivé et le type submit explicite', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <>
        <Button onClick={onClick}>Cliquer</Button>
        <Button disabled onClick={onClick}>
          Désactivé
        </Button>
        <Button type="submit">Valider</Button>
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Cliquer' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Désactivé' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Valider' })).toHaveAttribute('type', 'submit');
  });
});

describe('Field', () => {
  it('associe le label, le indice et l’erreur au champ', () => {
    const { rerender } = render(
      <Field id="titre" label="Titre" hint="Un titre court" required defaultValue="Ma chanson" />,
    );
    const input = screen.getByLabelText(/Titre/);
    expect(input).toHaveValue('Ma chanson');
    expect(input).toBeRequired();
    expect(input).toHaveAccessibleDescription('Un titre court');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(screen.getByText('*')).toHaveAttribute('aria-hidden', 'true');

    rerender(<Field id="titre" label="Titre" error="Le titre est obligatoire" />);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Le titre est obligatoire');
    expect(screen.getByRole('alert')).toHaveTextContent('Le titre est obligatoire');
  });

  it('conserve un aria-describedby fourni par l’appelant', () => {
    render(
      <>
        <p id="aide-externe">Aide externe</p>
        <Field id="champ" label="Champ" aria-describedby="aide-externe" hint="Indice" />
      </>,
    );
    expect(screen.getByLabelText('Champ')).toHaveAccessibleDescription('Aide externe Indice');
  });
});

describe('Select', () => {
  it('rend les options et signale la sélection', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Select
        id="octave"
        label="Octave"
        defaultValue="auto"
        options={[
          { value: 'auto', label: 'Automatique' },
          { value: '0', label: 'Aucune' },
          { value: '-12', label: 'En dessous', disabled: true },
        ]}
        onChange={onChange}
      />,
    );
    const select = screen.getByLabelText('Octave');
    expect(select).toHaveValue('auto');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.getByRole('option', { name: 'En dessous' })).toBeDisabled();
    await user.selectOptions(select, '0');
    expect(select).toHaveValue('0');
    expect(onChange).toHaveBeenCalled();
  });

  it('affiche une erreur accessible', () => {
    render(
      <Select
        id="entree"
        label="Entrée"
        error="Choisissez un périphérique"
        options={[{ value: 'default', label: 'Par défaut' }]}
      />,
    );
    const select = screen.getByLabelText('Entrée');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAccessibleDescription('Choisissez un périphérique');
    expect(screen.getByRole('alert')).toHaveTextContent('Choisissez un périphérique');
  });
});

function ToastDemo() {
  const { showToast } = useToast();
  return (
    <div>
      <button type="button" onClick={() => showToast({ message: 'Enregistré', tone: 'success' })}>
        Succès
      </button>
      <button
        type="button"
        onClick={() => showToast({ message: 'Erreur de lecture', tone: 'error', durationMs: 0 })}
      >
        Erreur
      </button>
      <button
        type="button"
        onClick={() => showToast({ message: 'Notification avec délai', durationMs: 1000 })}
      >
        Délai
      </button>
    </div>
  );
}

describe('Toast', () => {
  it('affiche une notification annoncée selon sa tonalité et permet de la fermer', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ToastDemo />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Succès' }));
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Enregistré');
    expect(status).toHaveClass('ui-toast--success');

    await user.click(screen.getByRole('button', { name: 'Fermer la notification' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Erreur' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Erreur de lecture');
  });

  it('remplace la notification précédente et se ferme automatiquement après le délai', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <ToastDemo />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Succès' }));
    expect(screen.getByRole('status')).toHaveTextContent('Enregistré');
    fireEvent.click(screen.getByRole('button', { name: 'Délai' }));
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Notification avec délai');

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(screen.getByRole('status')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('laisse une notification sans délai ouverte jusqu’à sa fermeture', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <ToastDemo />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Erreur' }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});
