import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { SongSummary } from '../../song/types';
import { DEMO_SONG_ID } from '../../song/demo';
import { openSongStorage, deleteKarascopeDatabase } from '../../storage';
import { LibrarySection } from './LibrarySection';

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

function renderLibrary(
  storageFactory: Parameters<typeof LibrarySection>[0] extends infer P
    ? P extends { storageFactory?: infer S }
      ? S
      : never
    : never,
  storageManager: Parameters<typeof LibrarySection>[0] extends infer P
    ? P extends { storageManager?: infer S }
      ? S
      : never
    : never = null,
) {
  return render(
    <MemoryRouter>
      <LibrarySection storageFactory={storageFactory} storageManager={storageManager} />
    </MemoryRouter>,
  );
}

describe('LibrarySection — bibliothèque locale (#37)', () => {
  it('affiche la démo épinglée, une invitation à importer et une jauge cohérente', async () => {
    renderLibrary(
      async () => ({ listSongs: async () => [], deleteSong: vi.fn(), close: vi.fn() }),
      { estimate: async () => ({ usage: 1024, quota: 4096 }) },
    );
    const demoCard = await screen.findByTestId(`library-card-${DEMO_SONG_ID}`);
    expect(
      within(demoCard).getByRole('heading', { name: 'Au clair de la lune' }),
    ).toBeInTheDocument();
    expect(within(demoCard).getByText('Traditionnel')).toBeInTheDocument();
    expect(within(demoCard).getByText('Démo épinglée')).toBeInTheDocument();
    expect(
      within(demoCard).getByRole('link', { name: 'Chanter Au clair de la lune' }),
    ).toHaveAttribute('href', `/session?song=${DEMO_SONG_ID}`);
    expect(within(demoCard).queryByRole('button', { name: /Supprimer/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('library-empty')).toHaveTextContent(/Aucune chanson importée/);
    expect(screen.getByRole('link', { name: /Importer ma première chanson/ })).toHaveAttribute(
      'href',
      '/import',
    );
    const gauge = screen.getByTestId('library-storage-gauge');
    expect(gauge).toHaveAttribute('data-usage-source', 'api');
    expect(within(gauge).getByRole('meter')).toHaveAttribute('aria-valuenow', '25');
    expect(within(gauge).getByText(/1 Ko sur 4 Ko/)).toBeInTheDocument();
  });

  it('liste les chansons importées triées par ajout, avec durée du chart et action Chanter', async () => {
    const listSongs = async () => [
      makeSummary({ id: 'old', title: 'Ancienne', createdAt: '2026-01-01T10:00:00.000Z' }),
      makeSummary({
        id: 'new',
        title: 'Nouvelle',
        duration: 125,
        createdAt: '2026-02-01T10:00:00.000Z',
      }),
    ];
    renderLibrary(async () => ({ listSongs, deleteSong: vi.fn(), close: vi.fn() }));
    await screen.findByTestId('library-card-new');
    const cards = screen.getAllByRole('article');
    expect(cards).toHaveLength(3);
    expect(cards[1]).toHaveAttribute('data-testid', 'library-card-new');
    const card = screen.getByTestId('library-card-new');
    expect(within(card).getByText('Nouvelle')).toBeInTheDocument();
    expect(within(card).getByText('2:05')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Chanter Nouvelle' })).toHaveAttribute(
      'href',
      '/session?song=new',
    );
  });

  it('demande confirmation avant de supprimer une chanson puis retire la carte', async () => {
    const user = userEvent.setup();
    let deleted: string | null = null;
    const storageFactory = vi.fn(async () => ({
      listSongs: async () =>
        deleted ? [] : [makeSummary({ id: 'chanson-1', title: 'Ma chanson' })],
      deleteSong: async (id: string) => {
        deleted = id;
      },
      close: vi.fn(),
    }));
    renderLibrary(storageFactory);
    await screen.findByTestId('library-card-chanson-1');
    await user.click(screen.getByRole('button', { name: 'Supprimer Ma chanson' }));
    const dialog = screen.getByRole('dialog', { name: 'Supprimer cette chanson ?' });
    expect(dialog).toHaveTextContent(/Ma chanson/);
    expect(deleted).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(deleted).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Supprimer Ma chanson' }));
    await user.click(screen.getByTestId('confirm-delete-song'));
    await waitFor(() => expect(deleted).toBe('chanson-1'));
    await waitFor(() =>
      expect(screen.queryByTestId('library-card-chanson-1')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('library-empty')).toBeInTheDocument();
  });

  it('affiche une erreur IndexedDB française avec Réessayer', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const storageFactory = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('IndexedDB est bloqué.');
      return {
        listSongs: async () => [makeSummary({ id: 'ok', title: 'Revenue' })],
        deleteSong: vi.fn(),
        close: vi.fn(),
      };
    });
    renderLibrary(storageFactory);
    const error = await screen.findByTestId('library-error');
    expect(error).toHaveTextContent('Bibliothèque indisponible');
    expect(error).toHaveTextContent('IndexedDB est bloqué.');
    expect(screen.getByTestId(`library-card-${DEMO_SONG_ID}`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    await screen.findByTestId('library-card-ok');
    expect(screen.queryByTestId('library-error')).not.toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it('fonctionne de bout en bout avec fake-indexeddb et supprime réellement la chanson', async () => {
    const user = userEvent.setup();
    const databaseName = 'karascope-library-ui-test';
    const storage = await openSongStorage({ databaseName });
    await storage.createSong({
      chart: {
        schemaVersion: 1,
        id: 'local-1',
        title: 'Locale',
        artist: 'Testeur',
        duration: 3,
        notes: [{ start: 0, end: 1, midi: 60 }],
      },
      audio: new Blob(['audio-local'], { type: 'audio/wav' }),
      audioFileName: 'locale.wav',
    });
    storage.close();

    render(
      <MemoryRouter>
        <LibrarySection
          storageFactory={() => openSongStorage({ databaseName })}
          storageManager={null}
        />
      </MemoryRouter>,
    );
    const card = await screen.findByTestId('library-card-local-1');
    expect(within(card).getByText('Locale')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Supprimer Locale' }));
    await user.click(screen.getByTestId('confirm-delete-song'));
    await waitFor(() =>
      expect(screen.queryByTestId('library-card-local-1')).not.toBeInTheDocument(),
    );

    const check = await openSongStorage({ databaseName });
    expect(await check.listSongs()).toEqual([]);
    check.close();
    await deleteKarascopeDatabase(databaseName);
  });
});
