import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { validChart } from '../../song/__fixtures__/charts';
import { deleteKarascopeDatabase, openSongStorage, StorageQuotaError } from '../../storage';
import { ImportPage } from './ImportPage';

function makeAudio(name = 'ma-voix.wav', type = 'audio/wav', bytes = 4096): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function makeText(name: string, content: string, type = 'text/plain'): File {
  return new File([content], name, { type });
}

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderImport(options: Parameters<typeof ImportPage>[0] = {}) {
  return render(
    <MemoryRouter initialEntries={['/import']}>
      <Routes>
        <Route path="/import" element={<ImportPage {...options} />} />
        <Route path="/" element={<LocationDisplay />} />
        <Route path="/session" element={<LocationDisplay />} />
      </Routes>
    </MemoryRouter>,
  );
}

const decodeOk = vi.fn(async () => ({ duration: 12.5 }));

describe('ImportPage — parcours complet (#38)', () => {
  it('importe audio + LRC + chart, affiche le résumé et ouvre la session enregistrée', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-test-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    renderImport({ decodeAudio: decodeOk, storageFactory });

    const audioInput = screen.getByLabelText(/Fichier audio/);
    await user.upload(audioInput, makeAudio());
    expect(await screen.findByTestId('import-audio-ok')).toHaveTextContent(/12,5|12\.50|0:12/);
    expect(screen.getByTestId('import-next-audio')).toBeEnabled();
    await user.click(screen.getByTestId('import-next-audio'));

    expect(screen.getByTestId('import-step-files')).toBeInTheDocument();
    expect(screen.getByTestId('chart-required')).toHaveTextContent(/obligatoire/);
    expect(screen.getByTestId('import-next-files')).toBeDisabled();
    expect(screen.getByTestId('example-chart-download')).toHaveAttribute(
      'href',
      '/exemple-chart.json',
    );
    expect(screen.getByTestId('example-chart-download')).toHaveAttribute('download');

    const chart = { ...validChart, id: 'import-1', title: 'Chanson importée', artist: 'Artiste' };
    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('chart.json', JSON.stringify(chart), 'application/json'),
    );
    expect(await screen.findByTestId('import-chart-ok')).toHaveTextContent(/5 note/);
    expect(screen.getByLabelText(/Titre de la chanson/)).toHaveValue('Chanson importée');
    expect(screen.getByLabelText(/Artiste/)).toHaveValue('Artiste');

    const lrc = '[00:00.50]Bonjour le monde\n[00:04.00]Encore une ligne\n';
    await user.upload(screen.getByLabelText(/Paroles LRC/), makeText('paroles.lrc', lrc));
    expect(await screen.findByTestId('import-lrc-ok')).toHaveTextContent(/2 ligne/);
    expect(screen.getByTestId('import-next-files')).toBeEnabled();
    expect(storageFactory).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('import-next-files'));

    expect(screen.getByTestId('import-step-summary')).toBeInTheDocument();
    expect(screen.getByTestId('summary-title')).toHaveTextContent('Chanson importée');
    expect(screen.getByTestId('summary-artist')).toHaveTextContent('Artiste');
    expect(screen.getByTestId('summary-duration')).toHaveTextContent('0:12');
    expect(screen.getByTestId('summary-notes')).toHaveTextContent('5 note');
    expect(screen.getByTestId('summary-lrc')).toHaveTextContent(/2 ligne/);
    expect(screen.getByTestId('summary-audio')).toHaveTextContent(/ma-voix\.wav/);
    expect(screen.getByTestId('summary-chart')).toHaveTextContent(/chart\.json/);
    expect(screen.getByTestId('import-preview')).toHaveTextContent(/Bonjour le monde/);

    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/session?song=import-1'),
    );
    expect(storageFactory).toHaveBeenCalledTimes(1);

    const check = await openSongStorage({ databaseName });
    const songs = await check.listSongs();
    expect(songs).toHaveLength(1);
    expect(songs[0]).toMatchObject({ id: 'import-1', title: 'Chanson importée', hasLrc: true });
    const stored = await check.getSong('import-1');
    expect(stored.lrcText).toBe(lrc);
    expect(stored.audio.size).toBe(4096);
    check.close();
    await deleteKarascopeDatabase(databaseName);
  });

  it('bloque l’étape suivante sans chart ou avec un chart invalide, avec message français', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn();
    renderImport({ decodeAudio: decodeOk, storageFactory });
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));

    expect(screen.getByTestId('import-next-files')).toBeDisabled();
    expect(screen.getByTestId('chart-required')).toHaveTextContent(/obligatoire/);

    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('invalide.json', JSON.stringify({ ...validChart, schemaVersion: 99 })),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalide|version de schéma/);
    expect(screen.getByTestId('import-next-files')).toBeDisabled();

    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('long.json', JSON.stringify({ ...validChart, duration: 20 })),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/annonce une durée de 20 s/);
    expect(screen.getByTestId('import-next-files')).toBeDisabled();
    expect(storageFactory).not.toHaveBeenCalled();
  });

  it('refuse un LRC hors durée, un audio trop lourd ou indécodable sans écriture', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn();
    renderImport({ decodeAudio: decodeOk, storageFactory });

    const audioInput = screen.getByLabelText(/Fichier audio/);
    await user.upload(audioInput, makeAudio('trop-lourd.wav', 'audio/wav', 51 * 1024 * 1024));
    expect(await screen.findByRole('alert')).toHaveTextContent(/trop volumineux.*50 Mo/);
    expect(screen.getByTestId('import-next-audio')).toBeDisabled();

    await user.upload(audioInput, makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('chart.json', JSON.stringify(validChart), 'application/json'),
    );
    await screen.findByTestId('import-chart-ok');
    await user.upload(
      screen.getByLabelText(/Paroles LRC/),
      makeText('tard.lrc', '[00:30.00]Trop tard\n'),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/au-delà de la durée/);
    expect(screen.getByTestId('import-next-files')).toBeDisabled();

    await user.upload(screen.getByLabelText(/Paroles LRC/), makeText('ok.lrc', '[00:01.00]Ok\n'));
    await screen.findByTestId('import-lrc-ok');
    expect(screen.getByTestId('import-next-files')).toBeEnabled();
    expect(storageFactory).not.toHaveBeenCalled();
  });

  it('annonce un audio indécodable avec explication et bloque la suite', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn();
    renderImport({
      decodeAudio: async () => {
        throw new Error('indécodable');
      },
      storageFactory,
    });
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    expect(await screen.findByRole('alert')).toHaveTextContent(/n'a pas pu être décodé/);
    expect(screen.getByTestId('import-next-audio')).toBeDisabled();
    expect(storageFactory).not.toHaveBeenCalled();
  });

  it('annule à n’importe quelle étape sans créer de chanson ni de blob orphelin', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-cancel-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    const view = renderImport({ decodeAudio: decodeOk, storageFactory });
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/');
    expect(storageFactory).not.toHaveBeenCalled();
    view.unmount();

    const second = renderImport({ decodeAudio: decodeOk, storageFactory });
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('chart.json', JSON.stringify(validChart), 'application/json'),
    );
    await screen.findByTestId('import-chart-ok');
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/');
    expect(storageFactory).not.toHaveBeenCalled();
    second.unmount();

    const check = await openSongStorage({ databaseName });
    expect(await check.listSongs()).toEqual([]);
    check.close();
    await deleteKarascopeDatabase(databaseName);
  });

  it('accepte le glisser-déposer et affiche une erreur française si le quota est dépassé', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn(async () => ({
      createSong: async () => {
        throw new StorageQuotaError();
      },
      close: vi.fn(),
    }));
    renderImport({ decodeAudio: decodeOk, storageFactory });
    const dropzone = screen.getByTestId('import-audio-dropzone');
    fireEvent.dragOver(dropzone);
    expect(dropzone).toHaveAttribute('data-dragging', 'true');
    fireEvent.drop(dropzone, { dataTransfer: { files: [makeAudio()] } });
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('chart.json', JSON.stringify(validChart), 'application/json'),
    );
    await screen.findByTestId('import-chart-ok');
    await user.click(screen.getByTestId('import-next-files'));
    await user.click(screen.getByTestId('import-save'));
    const error = await screen.findByTestId('import-save-error');
    expect(error).toHaveTextContent(/stockage du navigateur est plein/i);
    expect(error).toHaveTextContent(/Supprimez une chanson/i);
    expect(screen.getByTestId('import-step-summary')).toBeInTheDocument();
  });

  it('permet de personnaliser titre et artiste dans le résumé final', async () => {
    const user = userEvent.setup();
    const createSong = vi.fn(async () => ({}) as never);
    const storageFactory = vi.fn(async () => ({ createSong, close: vi.fn() }));
    renderImport({ decodeAudio: decodeOk, storageFactory });
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('chart.json', JSON.stringify(validChart), 'application/json'),
    );
    await screen.findByTestId('import-chart-ok');
    const title = screen.getByLabelText(/Titre de la chanson/);
    await user.clear(title);
    expect(screen.getByTestId('import-next-files')).toBeDisabled();
    await user.type(title, 'Mon titre');
    const artist = screen.getByLabelText(/Artiste/);
    await user.clear(artist);
    await user.type(artist, 'Moi-même');
    await user.click(screen.getByTestId('import-next-files'));
    expect(screen.getByTestId('summary-title')).toHaveTextContent('Mon titre');
    expect(screen.getByTestId('summary-artist')).toHaveTextContent('Moi-même');
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() => expect(createSong).toHaveBeenCalled());
    const draft = (
      createSong.mock.calls[0] as unknown as [{ chart: { title: string; artist: string } }]
    )[0];
    expect(draft.chart).toMatchObject({ title: 'Mon titre', artist: 'Moi-même' });
  });
});
