import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Chart } from '../../song/types';
import { loadSessionSong } from '../../session/songLoader';
import { deleteKarascopeDatabase, openSongStorage, StorageQuotaError } from '../../storage';
import { AutoChartAbortError, AutoChartError } from '../../import';
import { ImportPage, type ChartGenerator } from './ImportPage';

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

function generatedChart(
  input: Parameters<ChartGenerator>[0],
  duration = input.audio.duration || 12.5,
): Chart {
  return {
    schemaVersion: 1,
    id: input.id?.trim() || 'chanson-generee',
    title: input.title,
    ...(input.artist ? { artist: input.artist } : {}),
    duration,
    lyrics: [...input.lyrics],
    notes: [
      { start: 0, end: Math.min(1, duration), midi: 60, confidence: 0.9 },
      {
        start: Math.min(1.1, duration * 0.5),
        end: Math.min(2, duration),
        midi: 64,
        confidence: 0.88,
      },
    ],
  };
}

function stubGenerator(chartFactory: ChartGenerator = async (input) => generatedChart(input)) {
  return vi.fn(chartFactory);
}

const decodeOk = vi.fn(async () => ({ duration: 12.5 }));

async function goToFilesStep(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
  await screen.findByTestId('import-audio-ok');
  await user.click(screen.getByTestId('import-next-audio'));
  expect(screen.getByTestId('import-step-files')).toBeInTheDocument();
}

describe('ImportPage — import simplifié audio + sous-titres (#79)', () => {
  it('importe audio + LRC, génère la partition, affiche le résumé et ouvre la session', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-test-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    const generateChart = stubGenerator();
    renderImport({ decodeAudio: decodeOk, storageFactory, generateChart });

    expect(screen.getByTestId('audio-required')).toHaveTextContent(/obligatoire/);
    expect(screen.getByTestId('import-next-audio')).toBeDisabled();
    const audioInput = screen.getByLabelText(/Fichier audio/);
    await user.upload(audioInput, makeAudio());
    expect(await screen.findByTestId('import-audio-ok')).toHaveTextContent(/12,5|12\.50|0:12/);
    expect(screen.getByTestId('import-next-audio')).toBeEnabled();
    await user.click(screen.getByTestId('import-next-audio'));

    // Aucun contrôle de partition, MIDI ou tap-to-sync n'est proposé.
    expect(screen.getByTestId('import-step-files')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Partition chart\.json/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('import-chart')).not.toBeInTheDocument();
    expect(screen.queryByTestId('import-midi-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('open-lrc-assistant')).not.toBeInTheDocument();
    expect(screen.queryByTestId('example-chart-download')).not.toBeInTheDocument();
    expect(screen.queryByText(/Import MIDI/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/tap-to-sync/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('lrc-required')).toHaveTextContent(/obligatoires/);
    expect(screen.getByTestId('import-next-files')).toBeDisabled();

    const lrc =
      '[ti:Chanson importée]\n[ar:Artiste]\n[00:00.50]Bonjour le monde\n[00:04.00]Encore une ligne\n';
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', lrc),
    );
    expect(await screen.findByTestId('import-lrc-ok')).toHaveTextContent(/2 ligne/);
    expect(screen.getByLabelText(/Titre de la chanson/)).toHaveValue('Chanson importée');
    expect(screen.getByLabelText(/Artiste/)).toHaveValue('Artiste');
    expect(screen.getByTestId('import-next-files')).toBeEnabled();
    expect(storageFactory).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('import-next-files'));
    await waitFor(() => expect(generateChart).toHaveBeenCalledTimes(1));
    const [generatorInput] = generateChart.mock.calls[0] as unknown as [
      Parameters<ChartGenerator>[0],
    ];
    expect(generatorInput).toMatchObject({
      title: 'Chanson importée',
      artist: 'Artiste',
      audio: { duration: 12.5 },
    });
    expect(generatorInput.lyrics.map((line) => line.text)).toEqual([
      'Bonjour le monde',
      'Encore une ligne',
    ]);

    expect(await screen.findByTestId('import-step-summary')).toBeInTheDocument();
    expect(screen.getByTestId('summary-title')).toHaveTextContent('Chanson importée');
    expect(screen.getByTestId('summary-artist')).toHaveTextContent('Artiste');
    expect(screen.getByTestId('summary-duration')).toHaveTextContent('0:12');
    expect(screen.getByTestId('summary-notes')).toHaveTextContent('2 note');
    expect(screen.getByTestId('summary-lrc')).toHaveTextContent(/2 ligne/);
    expect(screen.getByTestId('summary-audio')).toHaveTextContent(/ma-voix\.wav/);
    expect(screen.getByTestId('summary-chart')).toHaveTextContent(/Générée automatiquement/);
    expect(screen.getByTestId('import-preview')).toHaveTextContent(/Bonjour le monde/);

    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/session\?song=/),
    );
    expect(storageFactory).toHaveBeenCalledTimes(1);

    const check = await openSongStorage({ databaseName });
    const songs = await check.listSongs();
    expect(songs).toHaveLength(1);
    expect(songs[0]).toMatchObject({
      title: 'Chanson importée',
      artist: 'Artiste',
      hasLrc: true,
    });
    const stored = await check.getSong(songs[0]!.id);
    expect(stored.lrcText).toBe(lrc);
    expect(stored.audio.size).toBe(4096);
    expect(stored.chart.notes).toHaveLength(2);
    check.close();
    await deleteKarascopeDatabase(databaseName);
  });

  it('bloque la génération sans sous-titres ou sans titre, avec messages français explicites', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const storageFactory = vi.fn();
    const generateChart = stubGenerator();
    renderImport({ decodeAudio: decodeOk, storageFactory, generateChart });
    await goToFilesStep(user);

    expect(screen.getByTestId('import-next-files')).toBeDisabled();
    expect(screen.getByTestId('lrc-required')).toHaveTextContent(
      /sous-titres LRC ou SRT sont obligatoires/i,
    );

    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.pdf', 'contenu', 'application/pdf'),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Format de paroles non pris en charge/,
    );
    expect(screen.getByTestId('import-next-files')).toBeDisabled();

    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('ok.lrc', '[00:00.50]Bonjour 😀 filtré\n'),
    );
    expect(await screen.findByTestId('import-lrc-ok')).toHaveTextContent(/LRC valide/);
    const title = screen.getByLabelText(/Titre de la chanson/);
    expect(title).toHaveValue('');
    expect(screen.getByTestId('import-next-files')).toBeDisabled();
    await user.type(title, 'Mon titre');
    expect(screen.getByTestId('import-next-files')).toBeEnabled();
    await user.clear(title);
    expect(screen.getByTestId('import-next-files')).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/titre de la chanson est obligatoire/i);
    expect(generateChart).not.toHaveBeenCalled();
    expect(storageFactory).not.toHaveBeenCalled();
  });

  it('refuse un audio trop lourd ou indécodable et bloque la suite sans écriture', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn();
    const view = renderImport({ decodeAudio: decodeOk, storageFactory });
    const audioInput = screen.getByLabelText(/Fichier audio/);

    await user.upload(audioInput, makeAudio('trop-lourd.wav', 'audio/wav', 51 * 1024 * 1024));
    expect(await screen.findByRole('alert')).toHaveTextContent(/trop volumineux.*50 Mo/);
    expect(screen.getByTestId('import-next-audio')).toBeDisabled();
    view.unmount();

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

  it('affiche la progression, annule la génération puis permet de réessayer', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn(async () => ({
      createSong: vi.fn(async () => ({}) as never),
      close: vi.fn(),
    }));
    let capturedSignal: AbortSignal | undefined;
    let callCount = 0;
    const generateChart = vi.fn<ChartGenerator>((input, options) => {
      callCount += 1;
      if (callCount === 1) {
        capturedSignal = options?.signal;
        options?.onProgress?.({
          phase: 'pitch',
          ratio: 0.42,
          message: 'Analyse de la hauteur… 21/50 trames',
        });
        return new Promise<Chart>((_resolvePromise, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new AutoChartAbortError()));
        });
      }
      options?.onProgress?.({ phase: 'validate', ratio: 1, message: 'Partition générée.' });
      return Promise.resolve(generatedChart(input));
    });
    renderImport({ decodeAudio: decodeOk, storageFactory, generateChart });
    await goToFilesStep(user);
    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Essai annulé');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.50]Bonjour\n'),
    );
    await screen.findByTestId('import-lrc-ok');
    await user.click(screen.getByTestId('import-next-files'));

    expect(await screen.findByTestId('import-generation')).toBeInTheDocument();
    expect(screen.getByTestId('import-generation-progress')).toHaveTextContent(/42 %/);
    expect(screen.getByTestId('import-generation-message')).toHaveTextContent(
      'Analyse de la hauteur… 21/50 trames',
    );
    expect(screen.getByTestId('import-next-files')).toBeDisabled();

    await user.click(screen.getByTestId('import-generation-cancel'));
    expect(await screen.findByTestId('import-generation-cancelled')).toHaveTextContent(
      /Génération annulée/,
    );
    expect(capturedSignal?.aborted).toBe(true);
    expect(screen.queryByTestId('import-step-summary')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('import-next-files'));
    expect(await screen.findByTestId('import-step-summary')).toBeInTheDocument();
    expect(generateChart).toHaveBeenCalledTimes(2);
    expect(storageFactory).not.toHaveBeenCalled();
  });

  it('affiche une erreur française claire en cas d’échec d’extraction et permet de réessayer', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn();
    let callCount = 0;
    const generateChart = vi.fn<ChartGenerator>((input) => {
      callCount += 1;
      if (callCount === 1) {
        return Promise.reject(
          new AutoChartError(
            'NO_VOICE',
            'Aucune voix chantée n’a été détectée dans cet audio. Vérifiez qu’il contient une mélodie audible puis réessayez.',
          ),
        );
      }
      return Promise.resolve(generatedChart(input));
    });
    renderImport({ decodeAudio: decodeOk, storageFactory, generateChart });
    await goToFilesStep(user);
    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Essai échoué');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.50]Bonjour\n'),
    );
    await screen.findByTestId('import-lrc-ok');
    await user.click(screen.getByTestId('import-next-files'));

    const error = await screen.findByTestId('import-generation-error');
    expect(error).toHaveTextContent(/Génération impossible/);
    expect(error).toHaveTextContent(/Aucune voix chantée/);
    expect(screen.getByTestId('import-step-files')).toBeInTheDocument();
    expect(screen.queryByTestId('import-step-summary')).not.toBeInTheDocument();
    expect(storageFactory).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('import-generation-retry'));
    expect(await screen.findByTestId('import-step-summary')).toBeInTheDocument();
    expect(generateChart).toHaveBeenCalledTimes(2);
  });

  it('annule à n’importe quelle étape sans créer de chanson ni de blob orphelin', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-cancel-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    const view = renderImport({
      decodeAudio: decodeOk,
      storageFactory,
      generateChart: stubGenerator(),
    });
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/');
    expect(storageFactory).not.toHaveBeenCalled();
    view.unmount();

    const second = renderImport({
      decodeAudio: decodeOk,
      storageFactory,
      generateChart: stubGenerator(),
    });
    await goToFilesStep(user);
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.50]Bonjour\n'),
    );
    await screen.findByTestId('import-lrc-ok');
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
    renderImport({
      decodeAudio: decodeOk,
      storageFactory,
      generateChart: stubGenerator(),
    });
    const dropzone = screen.getByTestId('import-audio-dropzone');
    fireEvent.dragOver(dropzone);
    expect(dropzone).toHaveAttribute('data-dragging', 'true');
    fireEvent.drop(dropzone, { dataTransfer: { files: [makeAudio()] } });
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Quota');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.50]Bonjour\n'),
    );
    await screen.findByTestId('import-lrc-ok');
    await user.click(screen.getByTestId('import-next-files'));
    await screen.findByTestId('import-step-summary');
    await user.click(screen.getByTestId('import-save'));
    const error = await screen.findByTestId('import-save-error');
    expect(error).toHaveTextContent(/stockage du navigateur est plein/i);
    expect(error).toHaveTextContent(/Supprimez une chanson/i);
    expect(screen.getByTestId('import-step-summary')).toBeInTheDocument();
  });

  it('permet de personnaliser titre et artiste avant la génération', async () => {
    const user = userEvent.setup();
    const createSong = vi.fn(async () => ({}) as never);
    const storageFactory = vi.fn(async () => ({ createSong, close: vi.fn() }));
    const generateChart = stubGenerator();
    renderImport({ decodeAudio: decodeOk, storageFactory, generateChart });
    await goToFilesStep(user);
    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Mon titre');
    await user.type(screen.getByLabelText(/Artiste/), 'Moi-même');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.50]Bonjour\n'),
    );
    await screen.findByTestId('import-lrc-ok');
    await user.click(screen.getByTestId('import-next-files'));
    expect(await screen.findByTestId('summary-title')).toHaveTextContent('Mon titre');
    expect(screen.getByTestId('summary-artist')).toHaveTextContent('Moi-même');
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() => expect(createSong).toHaveBeenCalled());
    const draft = (
      createSong.mock.calls[0] as unknown as [{ chart: { title: string; artist: string } }]
    )[0];
    expect(draft.chart).toMatchObject({ title: 'Mon titre', artist: 'Moi-même' });
  });

  it('génère une partition réelle depuis un PCM synthétique décodé dans le navigateur', async () => {
    const user = userEvent.setup();
    const sampleRate = 16000;
    const samples = new Float32Array(sampleRate);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = 0.5 * Math.sin((2 * Math.PI * 440 * index) / sampleRate);
    }
    const createSong = vi.fn(async () => ({}) as never);
    const storageFactory = vi.fn(async () => ({ createSong, close: vi.fn() }));
    renderImport({
      decodeAudio: async () => ({ duration: 1, samples, sampleRate }),
      storageFactory,
    });
    await goToFilesStep(user);
    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Sinus réel');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.00]La\n'),
    );
    await screen.findByTestId('import-lrc-ok');
    await user.click(screen.getByTestId('import-next-files'));
    expect(await screen.findByTestId('import-step-summary')).toBeInTheDocument();
    expect(screen.getByTestId('summary-notes')).not.toHaveTextContent('0 note');
    expect(screen.getByTestId('summary-alignment')).toHaveTextContent(/1 ligne/);
  });
});

describe('ImportPage — paroles SRT et filtrage', () => {
  it('importe un SRT filtré, l’enregistre avec ses fins de cue et le recharge pour la session', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-srt-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    const generateChart = stubGenerator();
    renderImport({ decodeAudio: decodeOk, storageFactory, generateChart });
    await goToFilesStep(user);

    const parolesInput = screen.getByLabelText(/Sous-titres LRC ou SRT/);
    expect(parolesInput).toHaveAttribute('accept', expect.stringContaining('.srt'));
    expect(parolesInput).toHaveAttribute('accept', expect.stringContaining('.lrc'));
    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Chanson SRT');

    const srt = [
      '\uFEFF1',
      '00:00:00,500 --> 00:00:02,000 X1:10',
      '<i>Bonjour</i> 😀 le monde',
      '',
      '2',
      '00:00:04.000 --> 00:00:06.000',
      'Encore &amp; une ligne ❤️',
      '',
    ].join('\r\n');
    await user.upload(parolesInput, makeText('paroles.srt', srt, 'application/x-subrip'));
    expect(await screen.findByTestId('import-lrc-ok')).toHaveTextContent(/SRT valide/);
    expect(screen.getByTestId('import-lrc-ok')).toHaveTextContent(/2 ligne/);
    expect(screen.getByTestId('import-next-files')).toBeEnabled();

    await user.click(screen.getByTestId('import-next-files'));
    await screen.findByTestId('import-step-summary');
    expect(screen.getByTestId('summary-lrc')).toHaveTextContent(/SRT/);
    expect(screen.getByTestId('summary-lrc')).toHaveTextContent(/2 ligne/);
    const preview = screen.getByTestId('import-preview');
    expect(preview).toHaveTextContent('Bonjour le monde');
    expect(preview).toHaveTextContent('Encore & une ligne');
    expect(preview).not.toHaveTextContent('😀');
    expect(preview).not.toHaveTextContent('❤️');

    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/session\?song=/),
    );

    const check = await openSongStorage({ databaseName });
    const songs = await check.listSongs();
    expect(songs[0]).toMatchObject({ title: 'Chanson SRT', hasLrc: true });
    const stored = await check.getSong(songs[0]!.id);
    expect(stored.lrcText).toBe('[00:00.500] Bonjour le monde\n[00:04.000] Encore & une ligne\n');
    expect(stored.lyricsLines).toEqual([
      { start: 0.5, end: 2, text: 'Bonjour le monde' },
      { start: 4, end: 6, text: 'Encore & une ligne' },
    ]);
    check.close();

    const loaded = await loadSessionSong({
      songId: songs[0]!.id,
      storageFactory: () => openSongStorage({ databaseName }),
    });
    expect(loaded.lyrics).toEqual([
      { start: 0.5, end: 2, text: 'Bonjour le monde' },
      { start: 4, end: 6, text: 'Encore & une ligne' },
    ]);

    await deleteKarascopeDatabase(databaseName);
  });

  it('affiche des erreurs claires pour un SRT vide, invalide, hors durée ou de mauvais type', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const storageFactory = vi.fn();
    const generateChart = stubGenerator();
    renderImport({ decodeAudio: decodeOk, storageFactory, generateChart });
    await goToFilesStep(user);
    const parolesInput = screen.getByLabelText(/Sous-titres LRC ou SRT/);

    await user.upload(parolesInput, makeText('vide.srt', '', 'application/x-subrip'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/fichier SRT.*est vide/i);
    expect(screen.getByTestId('import-next-files')).toBeDisabled();

    await user.upload(
      parolesInput,
      makeText('casse.srt', '00:00:aa,000 --> 00:00:02,000\nTexte', 'text/plain'),
    );
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/horodatage invalide/));
    expect(screen.getByTestId('import-next-files')).toBeDisabled();

    await user.upload(
      parolesInput,
      makeText('tard.srt', '00:00:20,000 --> 00:00:21,000\nTrop tard', 'text/plain'),
    );
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/au-delà de la durée/));
    expect(screen.getByTestId('import-next-files')).toBeDisabled();

    await user.upload(parolesInput, makeText('ok.lrc', '[00:01.00]LRC 😀 filtré\n', 'text/plain'));
    expect(await screen.findByTestId('import-lrc-ok')).toHaveTextContent(/LRC valide/);
    expect(screen.getByTestId('import-lrc-ok')).toHaveTextContent(/1 ligne/);
    expect(generateChart).not.toHaveBeenCalled();
    expect(storageFactory).not.toHaveBeenCalled();
  });
});

describe('ImportPage — alignement syllabique généré (#78, #79)', () => {
  it('affiche le résumé d’alignement, le conserve et l’expose au chargement', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-align-test-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    const alignedChart = JSON.parse(
      readFileSync(resolve(process.cwd(), 'e2e', 'fixtures', 'aligned-melody.chart.json'), 'utf8'),
    ) as Chart;
    const generated: Chart = {
      ...alignedChart,
      title: 'Mélodie alignée',
      artist: 'Synthétique',
    };
    const generateChart = vi.fn<ChartGenerator>(async (input) => ({
      ...generated,
      id: input.id ?? 'alignement-fixture',
      title: input.title,
      artist: input.artist,
    }));
    renderImport({
      decodeAudio: async () => ({ duration: 3 }),
      storageFactory,
      generateChart,
    });
    await goToFilesStep(user);
    const alignedLrc = [
      '[ti:Mélodie alignée]',
      '[ar:Synthétique]',
      '[00:00.000]<00:00.000>Oh <00:00.988>là',
      '',
    ].join('\n');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('lyrics-aligned.lrc', alignedLrc),
    );
    await screen.findByTestId('import-lrc-ok');
    expect(screen.getByLabelText(/Titre de la chanson/)).toHaveValue('Mélodie alignée');
    await user.click(screen.getByTestId('import-next-files'));
    await screen.findByTestId('import-step-summary');
    expect(screen.getByTestId('summary-alignment')).toHaveTextContent(
      '1 ligne(s), 2 syllabe(s), 1 mélisme(s)',
    );
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/session\?song=/),
    );

    const check = await openSongStorage({ databaseName });
    const songs = await check.listSongs();
    const stored = await check.getSong(songs[0]!.id);
    expect(stored.chart.alignment).toEqual(alignedChart.alignment);
    check.close();

    const loaded = await loadSessionSong({
      songId: songs[0]!.id,
      storageFactory: () => openSongStorage({ databaseName }),
    });
    expect(loaded.alignment?.lines[0]?.syllables[1]?.melisma).toBe(true);
    expect(loaded.lyrics[0]?.text).toBe('Oh là');
    await deleteKarascopeDatabase(databaseName);
  });
});

describe('ImportPage — séparation voix / instrumental (#81)', () => {
  function pcmAt(frequency: number, sampleRate = 16000, seconds = 1): Float32Array {
    const samples = new Float32Array(Math.round(sampleRate * seconds));
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = 0.5 * Math.sin((2 * Math.PI * frequency * index) / sampleRate);
    }
    return samples;
  }

  it('génère la partition depuis le PCM du stem voix seul et enregistre les deux streams', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-stems-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    const vocalSamples = pcmAt(440);
    const mixSamples = pcmAt(110);
    const decodeAudio = vi.fn(async (file: Blob) => {
      const name = file instanceof File ? file.name : '';
      if (name === 'vocals.wav') {
        return { duration: 1, samples: vocalSamples, sampleRate: 16000 };
      }
      return { duration: 1, samples: mixSamples, sampleRate: 16000 };
    });
    const generateChart = vi.fn<ChartGenerator>(async (input) => generatedChart(input, 1));
    renderImport({ decodeAudio, storageFactory, generateChart });

    await user.upload(
      screen.getByLabelText(/Fichier audio/),
      makeAudio('instrumental.wav', 'audio/wav'),
    );
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));

    // Avant tout stem voix : le statut annonce un repli explicite (pas de fausse IA).
    expect(screen.getByTestId('import-separation-status')).toHaveAttribute(
      'data-separation-status',
      'fallback',
    );
    expect(screen.getByTestId('import-separation-status')).toHaveTextContent(/Repli explicite/);
    expect(screen.getByTestId('import-separation-status')).not.toHaveTextContent(/\bIA\b/);

    await user.upload(
      screen.getByLabelText(/Stem voix isolé/),
      makeAudio('vocals.wav', 'audio/wav'),
    );
    expect(await screen.findByTestId('import-vocal-ok')).toHaveTextContent(/vocals\.wav/);
    expect(screen.getByTestId('import-separation-status')).toHaveAttribute(
      'data-separation-status',
      'separated',
    );
    expect(screen.getByTestId('import-separation-status')).toHaveTextContent(/Séparation réelle/);

    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Chanson séparée');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.00]Bonjour\n'),
    );
    await screen.findByTestId('import-lrc-ok');
    await user.click(screen.getByTestId('import-next-files'));
    expect(await screen.findByTestId('import-step-summary')).toBeInTheDocument();

    const [generatorInput] = generateChart.mock.calls[0] as unknown as [
      Parameters<ChartGenerator>[0],
    ];
    // Le PCM fourni au générateur est exactement celui du stem voix (440 Hz), pas du mix (110 Hz).
    expect(Array.from(generatorInput.audio.samples.slice(0, 16))).toEqual(
      Array.from(vocalSamples.slice(0, 16)),
    );
    expect(screen.getByTestId('summary-separation')).toHaveAttribute(
      'data-separation-status',
      'separated',
    );
    expect(screen.getByTestId('summary-chart-source')).toHaveTextContent(/vocals\.wav/);

    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/session\?song=/),
    );

    const check = await openSongStorage({ databaseName });
    const songs = await check.listSongs();
    const stored = await check.getSong(songs[0]!.id);
    expect(stored.audioFileName).toBe('instrumental.wav');
    expect(stored.vocal).toBeInstanceOf(Blob);
    expect(stored.vocalFileName).toBe('vocals.wav');
    expect(stored.separation).toEqual({
      status: 'separated',
      engine: 'imported',
      instrumentalSource: 'source',
    });
    const summary = songs[0]!;
    expect(summary.hasVocal).toBe(true);
    expect(summary.vocalSize).toBe(stored.vocal!.size);
    check.close();

    // En session, l'audio de lecture reste l'instrumental et la voix n'est pas jouée.
    const loaded = await loadSessionSong({
      songId: songs[0]!.id,
      storageFactory: () => openSongStorage({ databaseName }),
    });
    expect(loaded.audio).toBeInstanceOf(Blob);
    expect(loaded.vocal).toBeInstanceOf(Blob);
    expect(loaded.audio).not.toBe(loaded.vocal);
    expect(loaded.separation?.status).toBe('separated');
    await deleteKarascopeDatabase(databaseName);
  });

  it('enregistre un stem instrumental distinct pour la lecture quand fourni séparément', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-stems-sep-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    const decodeAudio = vi.fn(async () => ({ duration: 12.5 }));
    const generateChart = stubGenerator();
    renderImport({ decodeAudio, storageFactory, generateChart });

    await goToFilesStep(user);
    await user.upload(
      screen.getByLabelText(/Stem voix isolé/),
      makeAudio('vocals.wav', 'audio/wav'),
    );
    await screen.findByTestId('import-vocal-ok');
    await user.upload(
      screen.getByLabelText(/Stem instrumental distinct/),
      makeAudio('instrumental.wav', 'audio/wav'),
    );
    await screen.findByTestId('import-instrumental-ok');
    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Stems séparés');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.50]Bonjour le monde\n'),
    );
    await screen.findByTestId('import-lrc-ok');
    await user.click(screen.getByTestId('import-next-files'));
    await screen.findByTestId('import-step-summary');
    expect(screen.getByTestId('summary-audio')).toHaveTextContent(/instrumental\.wav/);
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/session\?song=/),
    );
    const check = await openSongStorage({ databaseName });
    const songs = await check.listSongs();
    expect(songs[0]).toMatchObject({ hasVocal: true, hasInstrumental: true });
    expect(songs[0]!.separation).toEqual({
      status: 'separated',
      engine: 'imported',
      instrumentalSource: 'imported',
    });
    check.close();
    await deleteKarascopeDatabase(databaseName);
  });

  it('sans stem voix, affiche le repli explicite et génère depuis le mix', async () => {
    const user = userEvent.setup();
    const mixSamples = pcmAt(220);
    const createSong = vi.fn(async () => ({}) as never);
    const storageFactory = vi.fn(async () => ({ createSong, close: vi.fn() }));
    const generateChart = vi.fn<ChartGenerator>(async (input, options) => {
      options?.onProgress?.({ phase: 'validate', ratio: 1, message: 'ok' });
      return generatedChart(input, 1);
    });
    renderImport({
      decodeAudio: async () => ({ duration: 1, samples: mixSamples, sampleRate: 16000 }),
      storageFactory,
      generateChart,
    });
    await goToFilesStep(user);
    expect(screen.getByTestId('import-separation-status')).toHaveAttribute(
      'data-separation-status',
      'fallback',
    );
    expect(screen.getByTestId('import-separation-status')).toHaveTextContent(
      /pas de séparation neuronale/i,
    );
    await user.type(screen.getByLabelText(/Titre de la chanson/), 'Repli mix');
    await user.upload(
      screen.getByLabelText(/Sous-titres LRC ou SRT/),
      makeText('paroles.lrc', '[00:00.00]Bonjour\n'),
    );
    await screen.findByTestId('import-lrc-ok');
    await user.click(screen.getByTestId('import-next-files'));
    await screen.findByTestId('import-step-summary');
    const [generatorInput] = generateChart.mock.calls[0] as unknown as [
      Parameters<ChartGenerator>[0],
    ];
    expect(Array.from(generatorInput.audio.samples.slice(0, 16))).toEqual(
      Array.from(mixSamples.slice(0, 16)),
    );
    expect(screen.getByTestId('summary-separation')).toHaveAttribute(
      'data-separation-status',
      'fallback',
    );
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() => expect(createSong).toHaveBeenCalled());
    const [draft] = createSong.mock.calls[0] as unknown as [
      { vocal?: Blob; instrumental?: Blob; separation?: { status: string } },
    ];
    expect(draft.vocal).toBeUndefined();
    expect(draft.instrumental).toBeUndefined();
    expect(draft.separation).toMatchObject({ status: 'fallback' });
  });
});
