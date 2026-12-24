import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_SONG_ID } from '../../song/demo';
import type { SongSummary } from '../../song/types';
import { StorageQuotaError } from '../../storage';
import { StoragePage } from './StoragePage';

function makeSummary(overrides: Partial<SongSummary> = {}): SongSummary {
  return {
    id: 'chanson-1',
    title: 'Ma chanson',
    artist: 'Moi',
    duration: 42,
    hasLrc: true,
    audioFileName: 'ma-chanson.wav',
    audioMimeType: 'audio/wav',
    audioSize: 2048,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

function renderStorage(props: Parameters<typeof StoragePage>[0] = {}) {
  return render(
    <MemoryRouter>
      <StoragePage {...props} />
    </MemoryRouter>,
  );
}

function createFakeStorage(
  initialSongs: SongSummary[],
  initialOrphans: Array<{ songId: string; size: number; mimeType: string }> = [],
) {
  let songs = [...initialSongs];
  let orphans = [...initialOrphans];
  const deletedSongIds: string[] = [];
  const deletedOrphanIds: string[][] = [];
  const close = vi.fn();
  const storageFactory = vi.fn(async () => ({
    listSongs: async () => [...songs],
    deleteSong: async (id: string) => {
      deletedSongIds.push(id);
      songs = songs.filter((song) => song.id !== id);
    },
    listOrphanFiles: async () => [...orphans],
    deleteOrphanFiles: async (ids: readonly string[]) => {
      deletedOrphanIds.push([...ids]);
      const before = orphans.length;
      const idSet = new Set(ids);
      orphans = orphans.filter((orphan) => !idSet.has(orphan.songId));
      return before - orphans.length;
    },
    close,
  }));
  return { storageFactory, deletedSongIds, deletedOrphanIds, close };
}

describe('StoragePage — espace, tailles et démo (#42)', () => {
  it('affiche l’estimation API, la taille lisible de chaque chanson et la démo non supprimable', async () => {
    const { storageFactory } = createFakeStorage([
      makeSummary({
        id: DEMO_SONG_ID,
        title: 'Au clair de la lune',
        audioSize: 1024,
        createdAt: '2025-12-01T00:00:00.000Z',
      }),
      makeSummary({ id: 'gros', title: 'Gros morceau', audioSize: 2 * 1024 * 1024 }),
      makeSummary({
        id: 'petit',
        title: 'Petite chanson',
        audioSize: 2048,
        createdAt: '2026-02-01T10:00:00.000Z',
      }),
    ]);
    renderStorage({
      storageFactory,
      storageManager: { estimate: async () => ({ usage: 3_000_000, quota: 10_000_000 }) },
    });
    const gauge = await screen.findByTestId('storage-gauge');
    expect(gauge).toHaveAttribute('data-usage-source', 'api');
    expect(gauge).toHaveAttribute('data-used-bytes', '3000000');
    expect(gauge).toHaveAttribute('data-quota-bytes', '10000000');
    expect(within(gauge).getByRole('meter')).toHaveAttribute('aria-valuenow', '30');

    expect(screen.getByTestId(`storage-size-${DEMO_SONG_ID}`)).toHaveTextContent('1 Ko');
    expect(screen.getByTestId('storage-size-gros')).toHaveTextContent('2 Mo');
    expect(screen.getByTestId('storage-size-petit')).toHaveTextContent('2 Ko');

    const demoRow = screen.getByTestId(`storage-song-${DEMO_SONG_ID}`);
    expect(within(demoRow).getByTestId('storage-demo-fixed')).toHaveTextContent('Non supprimable');
    expect(within(demoRow).queryByRole('button', { name: /Supprimer/ })).not.toBeInTheDocument();
    expect(
      within(demoRow).getByRole('link', { name: 'Chanter Au clair de la lune' }),
    ).toHaveAttribute('href', `/session?song=${DEMO_SONG_ID}`);
    expect(screen.getByTestId('orphans-empty')).toHaveTextContent(/Aucun fichier orphelin/);
    expect(screen.getByTestId('storage-quota-help')).toHaveTextContent(
      /supprimez une chanson importée inutilisée ou nettoyez les fichiers orphelins/i,
    );
    expect(screen.queryByTestId('storage-quota-warning')).not.toBeInTheDocument();
  });

  it('affiche le repli local avec mention claire quand l’API d’estimation est absente', async () => {
    const { storageFactory } = createFakeStorage([
      makeSummary({ id: 'chanson-1', title: 'Ma chanson', audioSize: 4096 }),
    ]);
    renderStorage({ storageFactory, storageManager: null });
    const gauge = await screen.findByTestId('storage-gauge');
    expect(gauge).toHaveAttribute('data-usage-source', 'fallback');
    expect(gauge).toHaveAttribute('data-used-bytes', '4096');
    expect(screen.getByTestId('storage-gauge-fallback')).toHaveTextContent(
      /API d'estimation du navigateur indisponible.*calculé à partir des fichiers audio stockés/i,
    );
  });

  it('signale un espace presque plein avec les actions pour libérer de la place', async () => {
    const { storageFactory } = createFakeStorage([]);
    renderStorage({
      storageFactory,
      storageManager: { estimate: async () => ({ usage: 9500, quota: 10000 }) },
    });
    const warning = await screen.findByTestId('storage-quota-warning');
    expect(warning).toHaveTextContent(/Espace presque plein \(95 %\)/);
    expect(warning).toHaveTextContent(/Supprimez une chanson importée inutilisée/);
    expect(warning).toHaveTextContent(/fichiers orphelins/);
  });
});

describe('StoragePage — suppression complète et mise à jour du total (#42)', () => {
  it('demande confirmation puis supprime la chanson et met à jour le total local', async () => {
    const user = userEvent.setup();
    const { storageFactory, deletedSongIds } = createFakeStorage([
      makeSummary({ id: 'chanson-1', title: 'Ma chanson', audioSize: 4096 }),
    ]);
    renderStorage({ storageFactory, storageManager: null });
    const gauge = await screen.findByTestId('storage-gauge');
    expect(gauge).toHaveAttribute('data-used-bytes', '4096');

    await user.click(screen.getByRole('button', { name: 'Supprimer Ma chanson' }));
    let dialog = screen.getByRole('dialog', { name: 'Supprimer cette chanson ?' });
    expect(dialog).toHaveTextContent(/Ma chanson/);
    expect(dialog).toHaveTextContent(/LRC et audio/);
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(deletedSongIds).toEqual([]);
    expect(screen.getByTestId('storage-song-chanson-1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Supprimer Ma chanson' }));
    dialog = screen.getByRole('dialog', { name: 'Supprimer cette chanson ?' });
    expect(deletedSongIds).toEqual([]);
    await user.click(within(dialog).getByTestId('confirm-storage-delete'));
    await waitFor(() =>
      expect(screen.queryByTestId('storage-song-chanson-1')).not.toBeInTheDocument(),
    );
    expect(deletedSongIds).toEqual(['chanson-1']);
    await waitFor(() =>
      expect(screen.getByTestId('storage-gauge')).toHaveAttribute('data-used-bytes', '0'),
    );
    expect(screen.getByTestId('storage-status')).toHaveTextContent(
      /« Ma chanson » a été supprimée : métadonnées, audio, paroles LRC et partition/,
    );
    expect(screen.getByTestId('storage-local-breakdown')).toHaveTextContent(/0 octet/);
  });

  it('affiche l’aide française de quota si la suppression échoue pour dépassement', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn(async () => ({
      listSongs: async () => [makeSummary({ id: 'chanson-1', title: 'Ma chanson' })],
      deleteSong: async () => {
        throw new StorageQuotaError();
      },
      listOrphanFiles: async () => [],
      deleteOrphanFiles: async () => 0,
      close: vi.fn(),
    }));
    renderStorage({ storageFactory });
    await screen.findByTestId('storage-song-chanson-1');
    await user.click(screen.getByRole('button', { name: 'Supprimer Ma chanson' }));
    await user.click(screen.getByTestId('confirm-storage-delete'));
    const error = await screen.findByTestId('storage-delete-error');
    expect(error).toHaveTextContent(/libérer de l.espace/i);
    expect(error).toHaveTextContent(/supprimez une chanson importée/i);
    expect(error).toHaveTextContent(/fichiers orphelins/i);
    expect(screen.getByRole('dialog', { name: 'Supprimer cette chanson ?' })).toBeInTheDocument();
    expect(screen.getByTestId('storage-song-chanson-1')).toBeInTheDocument();
  });
});

describe('StoragePage — contrôle et nettoyage des orphelins (#42)', () => {
  it('liste les blobs orphelins, demande confirmation et ne touche pas aux chansons valides', async () => {
    const user = userEvent.setup();
    const { storageFactory, deletedOrphanIds, deletedSongIds } = createFakeStorage(
      [makeSummary({ id: 'valide', title: 'Valide', audioSize: 2048 })],
      [
        { songId: 'orphelin-1', size: 3072, mimeType: 'audio/wav' },
        { songId: 'orphelin-2', size: 1024, mimeType: 'audio/ogg' },
      ],
    );
    renderStorage({ storageFactory, storageManager: null });
    await screen.findByTestId('storage-song-valide');
    expect(screen.getByTestId('storage-orphans-total')).toHaveTextContent(
      /2 fichiers orphelins détectés \(4 Ko\)/,
    );
    expect(screen.getByTestId('orphan-orphelin-1')).toHaveTextContent(/orphelin-1/);
    expect(screen.getByTestId('orphan-orphelin-1')).toHaveTextContent('3 Ko');
    expect(screen.getByTestId('orphan-orphelin-2')).toHaveTextContent('1 Ko');
    expect(screen.getByTestId('storage-gauge')).toHaveAttribute('data-used-bytes', '6144');

    await user.click(screen.getByTestId('open-orphans-cleanup'));
    let dialog = screen.getByRole('dialog', { name: 'Nettoyer les fichiers orphelins ?' });
    expect(dialog).toHaveTextContent(/2 blobs orphelins \(4 Ko\)/);
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(deletedOrphanIds).toEqual([]);
    expect(screen.getByTestId('orphan-list')).toBeInTheDocument();

    await user.click(screen.getByTestId('open-orphans-cleanup'));
    dialog = screen.getByRole('dialog', { name: 'Nettoyer les fichiers orphelins ?' });
    await user.click(within(dialog).getByTestId('confirm-orphans-cleanup'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('orphans-empty')).toBeInTheDocument());
    expect(deletedOrphanIds).toEqual([['orphelin-1', 'orphelin-2']]);
    expect(deletedSongIds).toEqual([]);
    expect(screen.getByTestId('storage-song-valide')).toBeInTheDocument();
    expect(screen.getByTestId('storage-gauge')).toHaveAttribute('data-used-bytes', '2048');
    expect(screen.getByTestId('storage-status')).toHaveTextContent(
      /2 fichiers orphelins supprimés \(4 Ko libérés\).*chansons valides n’ont pas été modifiées/,
    );
  });

  it('explique en français une erreur de quota au chargement et permet de réessayer', async () => {
    const user = userEvent.setup();
    const storageFactory = vi
      .fn()
      .mockRejectedValueOnce(new StorageQuotaError())
      .mockResolvedValueOnce({
        listSongs: async () => [],
        deleteSong: vi.fn(),
        listOrphanFiles: async () => [],
        deleteOrphanFiles: async () => 0,
        close: vi.fn(),
      });
    renderStorage({ storageFactory, storageManager: null });
    const error = await screen.findByTestId('storage-error');
    expect(error).toHaveTextContent(/espace de stockage du navigateur est plein/i);
    expect(error).toHaveTextContent(/supprimez une chanson importée inutilisée/i);
    expect(error).toHaveTextContent(/fichiers orphelins/i);
    await user.click(screen.getByTestId('storage-retry'));
    await screen.findByTestId('storage-gauge');
    expect(screen.queryByTestId('storage-error')).not.toBeInTheDocument();
  });
});
