import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Modal } from './Modal';

interface HarnessProps {
  onClose?: () => void;
  initialFocusSelector?: string;
}

function ModalHarness({ onClose, initialFocusSelector }: HarnessProps) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Ouvrir la modale
      </button>
      <button type="button">Bouton extérieur</button>
      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          onClose?.();
        }}
        title="Confirmation"
        description="Cette action est définitive."
        initialFocusSelector={initialFocusSelector}
        footer={<Button>Valider</Button>}
      >
        <Button>Action A</Button>
        <Button variant="secondary">Action B</Button>
      </Modal>
    </div>
  );
}

function getDialog(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Confirmation' });
}

describe('Modal', () => {
  it('ne rend rien tant qu’elle est fermée', () => {
    render(<ModalHarness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('s’ouvre dans un portail avec un titre, une description et le focus initial', async () => {
    const user = userEvent.setup();
    render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: 'Ouvrir la modale' });
    await user.click(trigger);

    const dialog = getDialog();
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('Cette action est définitive.');
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    expect(dialog.closest('.ui-modal__overlay')?.parentElement).toBe(document.body);
    expect(screen.getByRole('button', { name: 'Fermer la fenêtre' })).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('utilise initialFocusSelector quand il est fourni', async () => {
    const user = userEvent.setup();
    render(<ModalHarness initialFocusSelector=".ui-button--secondary" />);
    await user.click(screen.getByRole('button', { name: 'Ouvrir la modale' }));
    expect(screen.getByRole('button', { name: 'Action B' })).toHaveFocus();
  });

  it('piège le focus dans la modale avec Tab et Maj+Tab', async () => {
    const user = userEvent.setup();
    render(<ModalHarness />);
    await user.click(screen.getByRole('button', { name: 'Ouvrir la modale' }));

    const close = screen.getByRole('button', { name: 'Fermer la fenêtre' });
    const actionA = screen.getByRole('button', { name: 'Action A' });
    const actionB = screen.getByRole('button', { name: 'Action B' });
    const validate = screen.getByRole('button', { name: 'Valider' });

    expect(close).toHaveFocus();
    await user.tab();
    expect(actionA).toHaveFocus();
    await user.tab();
    expect(actionB).toHaveFocus();
    await user.tab();
    expect(validate).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();

    await user.tab({ shift: true });
    expect(validate).toHaveFocus();
    await user.tab({ shift: true });
    expect(actionB).toHaveFocus();
  });

  it('se ferme avec Échap et restitue le focus au déclencheur', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<ModalHarness onClose={onClose} />);
    const trigger = screen.getByRole('button', { name: 'Ouvrir la modale' });
    await user.click(trigger);
    expect(getDialog()).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(document.body.style.overflow).toBe('');
  });

  it('se ferme avec le bouton de fermeture et restaure le focus', async () => {
    const user = userEvent.setup();
    render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: 'Ouvrir la modale' });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Fermer la fenêtre' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('se ferme au clic sur le voile, mais pas au clic à l’intérieur', async () => {
    const user = userEvent.setup();
    render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: 'Ouvrir la modale' });
    await user.click(trigger);
    const dialog = getDialog();
    const overlay = dialog.parentElement;
    expect(overlay).not.toBeNull();

    await user.click(screen.getByText('Cette action est définitive.'));
    expect(getDialog()).toBeInTheDocument();

    if (overlay) {
      fireEvent.mouseDown(dialog);
      expect(getDialog()).toBeInTheDocument();
      fireEvent.mouseDown(overlay);
    }
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
