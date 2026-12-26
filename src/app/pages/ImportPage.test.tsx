import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { Midi } from '@tonejs/midi';
import { describe, expect, it, vi } from 'vitest';
import { validChart } from '../../song/__fixtures__/charts';
import { loadSessionSong } from '../../session/songLoader';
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

function makeMidiFile(
  tracks: {
    name: string;
    channel?: number;
    notes: { midi: number; ticks: number; durationTicks: number }[];
  }[],
  name = 'melodie.mid',
): File {
  const midi = new Midi();
  midi.header.setTempo(120);
  for (const spec of tracks) {
    const track = midi.addTrack();
    track.name = spec.name;
    track.channel = spec.channel ?? 0;
    for (const note of spec.notes) track.addNote(note);
  }
  return new File([midi.toArray() as BlobPart], name, { type: 'audio/midi' });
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

  it('importe une mélodie MIDI, affiche l’aperçu avec offset puis applique les notes à la partition', async () => {
    const user = userEvent.setup();
    const createSong = vi.fn(async () => ({}) as never);
    const storageFactory = vi.fn(async () => ({ createSong, close: vi.fn() }));
    renderImport({ decodeAudio: decodeOk, storageFactory });
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('chart.json', JSON.stringify({ ...validChart, id: 'midi-1' }), 'application/json'),
    );
    await screen.findByTestId('import-chart-ok');

    expect(screen.getByTestId('import-midi-rhythm-note')).toHaveTextContent(
      /doit suivre le rythme de l’enregistrement audio/,
    );
    const midiFile = makeMidiFile([
      {
        name: 'Lead voix',
        notes: [
          { midi: 60, ticks: 0, durationTicks: 480 },
          { midi: 62, ticks: 480, durationTicks: 480 },
        ],
      },
    ]);
    await user.upload(screen.getByLabelText(/Fichier MIDI/), midiFile);
    const preview = await screen.findByTestId('import-midi-preview');
    await waitFor(() => expect(preview).toHaveTextContent(/2 note/));
    expect(preview).toHaveTextContent(/0\.00 s/);
    expect(preview).toHaveTextContent(/1\.00 s/);
    expect(screen.getByLabelText(/Piste de mélodie/)).toHaveValue('0');

    const offset = screen.getByLabelText(/Offset MIDI/);
    await user.clear(offset);
    await user.type(offset, '0.5');
    await waitFor(() => expect(preview).toHaveTextContent(/0\.50 s/));
    expect(preview).toHaveTextContent(/1\.50 s/);

    await user.click(screen.getByTestId('import-midi-apply'));
    expect(await screen.findByTestId('import-midi-applied')).toHaveTextContent(
      /2 note\(s\) MIDI appliquée\(s\)/,
    );
    await user.click(screen.getByTestId('import-next-files'));
    expect(screen.getByTestId('summary-notes')).toHaveTextContent('2 note');
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() => expect(createSong).toHaveBeenCalled());
    const draft = (createSong.mock.calls[0] as unknown as [{ chart: { notes: unknown[] } }])[0];
    expect(draft.chart.notes).toEqual([
      { start: 0.5, end: 1, midi: 60 },
      { start: 1, end: 1.5, midi: 62 },
    ]);
  });

  it('affiche des erreurs françaises pour un MIDI illisible ou sans piste mélodique', async () => {
    const user = userEvent.setup();
    const storageFactory = vi.fn();
    renderImport({ decodeAudio: decodeOk, storageFactory });
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));

    await user.upload(
      screen.getByLabelText(/Fichier MIDI/),
      makeText('faux.mid', 'ceci nest pas un midi'),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/corrompu ou illisible/);

    await user.upload(
      screen.getByLabelText(/Fichier MIDI/),
      makeMidiFile([
        {
          name: 'Batterie',
          channel: 9,
          notes: [{ midi: 36, ticks: 0, durationTicks: 240 }],
        },
      ]),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Aucune piste mélodique non percussive/,
    );
    expect(storageFactory).not.toHaveBeenCalled();
  });

  it('refuse d’appliquer le MIDI sans partition chargée', async () => {
    const user = userEvent.setup();
    renderImport({ decodeAudio: decodeOk, storageFactory: vi.fn() });
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.upload(
      screen.getByLabelText(/Fichier MIDI/),
      makeMidiFile([
        {
          name: 'Lead',
          notes: [{ midi: 60, ticks: 0, durationTicks: 480 }],
        },
      ]),
    );
    await screen.findByTestId('import-midi-preview');
    await user.click(screen.getByTestId('import-midi-apply'));
    expect(await screen.findByTestId('import-midi-error')).toHaveTextContent(
      /Chargez d’abord une partition chart\.json valide/,
    );
  });
});

describe('ImportPage — paroles SRT et filtrage', () => {
  it('importe un SRT filtré, l’enregistre avec ses fins de cue et le recharge pour la session', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-srt-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    renderImport({ decodeAudio: decodeOk, storageFactory });

    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));

    const parolesInput = screen.getByLabelText(/Paroles LRC/);
    expect(parolesInput).toHaveAttribute('accept', expect.stringContaining('.srt'));
    expect(parolesInput).toHaveAttribute('accept', expect.stringContaining('.lrc'));

    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText(
        'chart.json',
        JSON.stringify({ ...validChart, id: 'srt-1', title: 'Chanson SRT' }),
        'application/json',
      ),
    );
    await screen.findByTestId('import-chart-ok');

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
    expect(screen.getByTestId('summary-lrc')).toHaveTextContent(/SRT/);
    expect(screen.getByTestId('summary-lrc')).toHaveTextContent(/2 ligne/);
    const preview = screen.getByTestId('import-preview');
    expect(preview).toHaveTextContent('Bonjour le monde');
    expect(preview).toHaveTextContent('Encore & une ligne');
    expect(preview).not.toHaveTextContent('😀');
    expect(preview).not.toHaveTextContent('❤️');

    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/session?song=srt-1'),
    );

    const check = await openSongStorage({ databaseName });
    const songs = await check.listSongs();
    expect(songs[0]).toMatchObject({ id: 'srt-1', title: 'Chanson SRT', hasLrc: true });
    const stored = await check.getSong('srt-1');
    expect(stored.lrcText).toBe('[00:00.500] Bonjour le monde\n[00:04.000] Encore & une ligne\n');
    expect(stored.lyricsLines).toEqual([
      { start: 0.5, end: 2, text: 'Bonjour le monde' },
      { start: 4, end: 6, text: 'Encore & une ligne' },
    ]);
    check.close();

    const loaded = await loadSessionSong({
      songId: 'srt-1',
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
    renderImport({ decodeAudio: decodeOk, storageFactory });
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('chart.json', JSON.stringify(validChart), 'application/json'),
    );
    await screen.findByTestId('import-chart-ok');
    const parolesInput = screen.getByLabelText(/Paroles LRC/);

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

    await user.upload(parolesInput, makeText('paroles.pdf', 'contenu', 'application/pdf'));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/Format de paroles non pris en charge/),
    );
    expect(screen.getByTestId('import-next-files')).toBeDisabled();
    expect(storageFactory).not.toHaveBeenCalled();

    await user.upload(parolesInput, makeText('ok.lrc', '[00:01.00]LRC 😀 filtré\n', 'text/plain'));
    expect(await screen.findByTestId('import-lrc-ok')).toHaveTextContent(/LRC valide/);
    expect(screen.getByTestId('import-lrc-ok')).toHaveTextContent(/1 ligne/);
    expect(screen.getByTestId('import-next-files')).toBeEnabled();
  });
});

describe('ImportPage — partition avec alignement syllabique (#78)', () => {
  it('affiche le résumé d’alignement, le conserve et l’expose au chargement', async () => {
    const user = userEvent.setup();
    const databaseName = `karascope-import-align-test-${Date.now()}`;
    const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
    renderImport({ decodeAudio: decodeOk, storageFactory });

    const alignedChart = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'tools', 'chart', 'tests', 'fixtures', 'alignment-valid.json'),
        'utf8',
      ),
    ) as typeof validChart;
    await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
    await screen.findByTestId('import-audio-ok');
    await user.click(screen.getByTestId('import-next-audio'));
    await user.upload(
      screen.getByLabelText(/Partition chart.json/),
      makeText('chart-aligne.json', JSON.stringify(alignedChart), 'application/json'),
    );
    expect(await screen.findByTestId('import-alignment-ok')).toHaveTextContent(
      '2 ligne(s), 5 syllabe(s), 1 mélisme(s)',
    );
    const alignedLrc = [
      '[ti:Alignement fixture]',
      '[00:00.000]<00:00.000>La <00:00.500>lu <00:01.000>ne',
      "[00:02.000]<00:02.000>Oh, <00:02.500>l'é",
      '',
    ].join('\n');
    await user.upload(
      screen.getByLabelText(/Paroles LRC ou SRT/),
      makeText('lyrics-aligned.lrc', alignedLrc),
    );
    expect(await screen.findByTestId('import-lrc-ok')).toHaveTextContent(/LRC valide/);
    await user.click(screen.getByTestId('import-next-files'));
    expect(screen.getByTestId('summary-alignment')).toHaveTextContent(
      '2 ligne(s), 5 syllabe(s), 1 mélisme(s)',
    );
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/session?song=alignement-fixture'),
    );

    const check = await openSongStorage({ databaseName });
    const stored = await check.getSong('alignement-fixture');
    expect(stored.chart.alignment).toEqual(alignedChart.alignment);
    check.close();

    const loaded = await loadSessionSong({
      songId: 'alignement-fixture',
      storageFactory: () => openSongStorage({ databaseName }),
    });
    expect(loaded.alignment?.lines[1]?.syllables[1]?.melisma).toBe(true);
    expect(loaded.lyrics[0]?.text).toBe('La lu ne');
    await deleteKarascopeDatabase(databaseName);
  });
});
