import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteKarascopeDatabase, openSongStorage } from '../../storage';
import { parseLrc } from '../../song/lrc';
import { validChart } from '../../song/__fixtures__/charts';
import { ImportPage } from './ImportPage';

function makeAudio(name = 'ma-voix.wav'): File {
  return new File([new Uint8Array(4096)], name, { type: 'audio/wav' });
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

function setAudioTime(audio: HTMLAudioElement, time: number): void {
  Object.defineProperty(audio, 'currentTime', {
    configurable: true,
    writable: true,
    value: time,
  });
  fireEvent.timeUpdate(audio);
}

async function openAssistant(): Promise<{
  user: ReturnType<typeof userEvent.setup>;
  storageFactory: ReturnType<typeof vi.fn>;
  databaseName: string;
}> {
  const user = userEvent.setup();
  const databaseName = `karascope-lrc-sync-test-${Date.now()}-${Math.random()}`;
  const storageFactory = vi.fn(() => openSongStorage({ databaseName }));
  renderImport({ decodeAudio: vi.fn(async () => ({ duration: 12.5 })), storageFactory });
  await user.upload(screen.getByLabelText(/Fichier audio/), makeAudio());
  await screen.findByTestId('import-audio-ok');
  await user.click(screen.getByTestId('import-next-audio'));
  await user.upload(
    screen.getByLabelText(/Partition chart.json/),
    makeText(
      'chart.json',
      JSON.stringify({ ...validChart, id: 'sync-lrc', duration: 12 }),
      'application/json',
    ),
  );
  await screen.findByTestId('import-chart-ok');
  await user.click(screen.getByTestId('open-lrc-assistant'));
  expect(screen.getByTestId('lrc-sync-assistant')).toBeInTheDocument();
  return { user, storageFactory, databaseName };
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:lrc-audio'),
      revokeObjectURL: vi.fn(),
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Assistant LRC tap-to-sync — interface et persistance (#62)', () => {
  it('colle, tape avec l’horloge, accepte les taps rapides, ajuste, prévisualise et enregistre le LRC', async () => {
    const { user, storageFactory, databaseName } = await openAssistant();
    expect(screen.getByTestId('lrc-assistant-empty')).toHaveTextContent(/audio sans parole/i);
    expect(screen.getByTestId('lrc-tap')).toBeDisabled();
    expect(screen.getByTestId('lrc-assistant-apply')).toBeDisabled();

    const textarea = screen.getByTestId('lrc-assistant-text');
    await user.type(textarea, 'Premier vers{enter}Deuxième vers{enter}Troisième vers');
    expect(screen.getByTestId('lrc-assistant-remaining')).toHaveTextContent('3 lignes à horodater');
    expect(screen.getByTestId('lrc-line-0')).toHaveAttribute('data-stamped', 'false');

    const audio = screen.getByTestId('lrc-assistant-audio') as HTMLAudioElement;
    // Horloge issue de la lecture audio, pas d'un compteur UI.
    setAudioTime(audio, 1.234);
    await user.click(screen.getByTestId('lrc-tap'));
    expect(screen.getByTestId('lrc-line-0')).toHaveAttribute('data-stamped', 'true');

    // Taps rapides au même temps : le second est décalé du pas minimal sans blocage.
    setAudioTime(audio, 1.234);
    await user.click(screen.getByTestId('lrc-tap'));
    expect(screen.getByTestId('lrc-line-1')).toHaveAttribute('data-stamped', 'true');
    expect(screen.getByTestId('lrc-assistant-remaining')).toHaveTextContent('1 ligne à horodater');
    expect(screen.getByTestId('lrc-tap')).toBeEnabled();

    // Ajustement fin par pas de 0,05 s via bouton, puis retour.
    await user.click(screen.getByTestId('lrc-line-1-earlier'));
    await user.click(screen.getByTestId('lrc-line-1-later'));

    // Prévisualisation : la ligne active suit la position de lecture.
    const seek = screen.getByTestId('lrc-assistant-seek');
    fireEvent.change(seek, { target: { value: '1.25' } });
    expect(screen.getByTestId('lrc-line-0')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('lrc-line-0')).toHaveTextContent(/active/);
    fireEvent.change(seek, { target: { value: '1.3' } });
    expect(screen.getByTestId('lrc-line-0')).toHaveAttribute('data-active', 'false');
    expect(screen.getByTestId('lrc-line-1')).toHaveAttribute('data-active', 'true');
    fireEvent.change(seek, { target: { value: '2' } });
    expect(screen.getByTestId('lrc-line-1')).toHaveAttribute('data-active', 'true');

    // La touche T horodate aussi (raccourci clavier).
    setAudioTime(audio, 4.2);
    fireEvent.keyDown(document, { key: 't' });
    expect(screen.getByTestId('lrc-line-2')).toHaveAttribute('data-stamped', 'true');
    expect(screen.getByTestId('lrc-assistant-remaining')).toHaveTextContent(
      'Toutes les lignes sont horodatées',
    );
    expect(screen.getByTestId('lrc-tap')).toBeDisabled();

    await user.click(screen.getByTestId('lrc-assistant-apply'));
    expect(screen.queryByTestId('lrc-sync-assistant')).not.toBeInTheDocument();
    expect(screen.getByTestId('import-lrc-ok')).toHaveTextContent(/3 ligne/);
    expect(screen.getByTestId('import-next-files')).toBeEnabled();

    await user.click(screen.getByTestId('import-next-files'));
    expect(screen.getByTestId('summary-lrc')).toHaveTextContent(/3 ligne/);
    expect(screen.getByTestId('import-preview')).toHaveTextContent(/Premier vers/);
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/session?song=sync-lrc'),
    );
    expect(storageFactory).toHaveBeenCalledTimes(1);

    const storage = await openSongStorage({ databaseName });
    const songs = await storage.listSongs();
    expect(songs[0]).toMatchObject({ id: 'sync-lrc', hasLrc: true });
    const stored = await storage.getSong('sync-lrc');
    const lrcText = stored.lrcText ?? '';
    expect(lrcText).toContain('[00:01.23] Premier vers');
    expect(lrcText).toContain('[00:01.28] Deuxième vers');
    expect(lrcText).toContain('[00:04.20] Troisième vers');
    const parsed = parseLrc(lrcText);
    expect(parsed.lines.map((line) => line.text)).toEqual([
      'Premier vers',
      'Deuxième vers',
      'Troisième vers',
    ]);
    expect(parsed.lines.map((line) => line.start)).toEqual([1.23, 1.28, 4.2]);
    storage.close();
    await deleteKarascopeDatabase(databaseName);
  });

  it('annule sans modifier le LRC existant et réinitialise l’assistant à la réouverture', async () => {
    const { user } = await openAssistant();
    await user.type(screen.getByTestId('lrc-assistant-text'), 'Vers annulé');
    await user.click(screen.getByTestId('lrc-tap'));
    await user.click(screen.getByTestId('lrc-assistant-cancel'));
    expect(screen.queryByTestId('lrc-sync-assistant')).not.toBeInTheDocument();
    expect(screen.queryByTestId('import-lrc-ok')).not.toBeInTheDocument();
    expect(screen.getByTestId('import-next-files')).toBeEnabled();

    await user.click(screen.getByTestId('open-lrc-assistant'));
    expect(screen.getByTestId('lrc-assistant-text')).toHaveValue('');
    expect(screen.getByTestId('lrc-assistant-empty')).toBeInTheDocument();
  });

  it('gère un audio sans parole et un export partiel sans oubli', async () => {
    const { user } = await openAssistant();
    await user.type(screen.getByTestId('lrc-assistant-text'), '   {enter}  ');
    expect(screen.getByTestId('lrc-assistant-empty')).toBeInTheDocument();
    expect(screen.getByTestId('lrc-tap')).toBeDisabled();
    await user.clear(screen.getByTestId('lrc-assistant-text'));
    await user.type(screen.getByTestId('lrc-assistant-text'), 'Une ligne{enter}Deuxième ligne');
    await user.click(screen.getByTestId('lrc-tap'));
    expect(screen.getByTestId('lrc-assistant-apply')).toBeDisabled();
    expect(screen.getByTestId('lrc-assistant-download')).toBeDisabled();
    expect(screen.getByTestId('lrc-assistant-remaining')).toHaveTextContent('1 ligne à horodater');
  });
});

describe('Assistant LRC tap-to-sync — filtrage des paroles collées', () => {
  it('filtre le texte collé, retire les lignes emoji et exporte un LRC filtré', async () => {
    const { user, databaseName } = await openAssistant();
    await user.type(
      screen.getByTestId('lrc-assistant-text'),
      '<i>Bonjour</i> 😀 le monde{enter}🎉✨{enter}L’été &amp; l’hiver',
    );
    expect(screen.getByTestId('lrc-assistant-remaining')).toHaveTextContent('2 lignes à horodater');
    expect(screen.getByTestId('lrc-line-0')).toHaveTextContent('Bonjour le monde');
    expect(screen.getByTestId('lrc-line-0')).not.toHaveTextContent('😀');
    expect(screen.getByTestId('lrc-line-1')).toHaveTextContent('L’été & l’hiver');

    const audio = screen.getByTestId('lrc-assistant-audio') as HTMLAudioElement;
    setAudioTime(audio, 1.25);
    await user.click(screen.getByTestId('lrc-tap'));
    setAudioTime(audio, 3.5);
    await user.click(screen.getByTestId('lrc-tap'));
    await user.click(screen.getByTestId('lrc-assistant-apply'));
    expect(screen.getByTestId('import-lrc-ok')).toHaveTextContent(/2 ligne/);

    await user.click(screen.getByTestId('import-next-files'));
    await user.click(screen.getByTestId('import-save'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/session?song=sync-lrc'),
    );
    const storage = await openSongStorage({ databaseName });
    const stored = await storage.getSong('sync-lrc');
    const lrcText = stored.lrcText ?? '';
    expect(lrcText).toContain('[00:01.25] Bonjour le monde');
    expect(lrcText).toContain('[00:03.50] L’été & l’hiver');
    expect(lrcText).not.toContain('😀');
    expect(lrcText).not.toContain('<i>');
    expect(parseLrc(lrcText).lines.map((line) => line.text)).toEqual([
      'Bonjour le monde',
      'L’été & l’hiver',
    ]);
    storage.close();
    await deleteKarascopeDatabase(databaseName);
  });
});
