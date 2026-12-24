import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { validChart } from '../song/__fixtures__/charts';
import {
  buildFinalChart,
  decodeAudioFile,
  ImportValidationError,
  maxLrcTimeSeconds,
  parseChartFile,
  parseLrcFile,
  parseLyricsFile,
  parseSrtFile,
  validateAudioFileBasics,
  validateChartDuration,
  validateLrcDuration,
  validateSrtDuration,
} from './index';
import { parseLrc } from '../song/lrc';

function textFile(content: string, name: string, type = 'text/plain'): File {
  return new File([content], name, { type });
}

function audioFile(name = 'voix.wav', type = 'audio/wav', bytes = 2048): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

describe('validation audio locale (#38)', () => {
  it('accepte MP3, WAV, OGG et décode la durée réelle', async () => {
    const decode = vi.fn(async () => ({ duration: 45 }));
    for (const [name, type] of [
      ['chanson.mp3', 'audio/mpeg'],
      ['chanson.wav', 'audio/wav'],
      ['chanson.ogg', 'audio/ogg'],
    ] as const) {
      const info = await decodeAudioFile(audioFile(name, type), { decode });
      expect(info).toMatchObject({ name, duration: 45, size: 2048 });
    }
    expect(decode).toHaveBeenCalledTimes(3);
  });

  it('refuse un format non pris en charge, un fichier vide et un fichier trop lourd', async () => {
    expect(() =>
      validateAudioFileBasics({ name: 'note.txt', type: 'text/plain', size: 10 }),
    ).toThrowError(/Format audio non pris en charge/);
    expect(() =>
      validateAudioFileBasics({ name: 'vide.wav', type: 'audio/wav', size: 0 }),
    ).toThrowError(/est vide/);
    const decode = vi.fn();
    await expect(
      decodeAudioFile(
        {
          name: 'enorme.wav',
          type: 'audio/wav',
          size: 51 * 1024 * 1024,
          arrayBuffer: async () => new ArrayBuffer(0),
        } as unknown as File,
        { decode },
      ),
    ).rejects.toMatchObject({ code: 'AUDIO_TOO_LARGE' });
    expect(decode).not.toHaveBeenCalled();
  });

  it('signale un audio indécodable ou sans durée exploitable avec un message français', async () => {
    await expect(
      decodeAudioFile(audioFile(), {
        decode: async () => {
          throw new Error('corrompu');
        },
      }),
    ).rejects.toMatchObject({
      name: 'ImportValidationError',
      code: 'AUDIO_UNDECODABLE',
      message: expect.stringContaining("n'a pas pu être décodé"),
    });
    await expect(
      decodeAudioFile(audioFile(), { decode: async () => ({ duration: 0 }) }),
    ).rejects.toMatchObject({ code: 'AUDIO_UNDECODABLE' });
    await expect(
      decodeAudioFile(audioFile(), { decode: async () => ({ duration: Number.NaN }) }),
    ).rejects.toMatchObject({ code: 'AUDIO_UNDECODABLE' });
  });
});

describe('validation chart et LRC (#38)', () => {
  it('valide un chart JSON et refuse JSON cassé, chart invalide ou trop long', async () => {
    const imported = await parseChartFile(
      textFile(JSON.stringify(validChart), 'chart.json', 'application/json'),
    );
    expect(imported.chart).toEqual(validChart);
    expect(imported.fileName).toBe('chart.json');
    expect(imported.size).toBeGreaterThan(0);

    await expect(parseChartFile(textFile('{ cassé', 'chart.json'))).rejects.toMatchObject({
      code: 'CHART_INVALID',
      message: expect.stringContaining('pas un JSON valide'),
    });
    const invalid = { ...validChart, duration: -1 };
    await expect(
      parseChartFile(textFile(JSON.stringify(invalid), 'chart.json')),
    ).rejects.toMatchObject({
      code: 'CHART_INVALID',
      message: expect.stringContaining('est invalide'),
    });
    expect(() => validateChartDuration(validChart, 10)).toThrowError(
      /annonce une durée de 12.5 s.*10.00 s/,
    );
    expect(() => validateChartDuration(validChart, 12.5)).not.toThrow();
    expect(() => validateChartDuration(validChart, 12.52)).not.toThrow();
  });

  it('valide un LRC dans la durée et refuse hors durée ou syntaxe invalide', async () => {
    const valid = await parseLrcFile(
      textFile('[ti:Essai]\n[00:00.50]Bonjour\n[00:04.00]Salut\n', 'essai.lrc'),
      12.5,
    );
    expect(valid.parsed.lines.map((line) => line.text)).toEqual(['Bonjour', 'Salut']);
    expect(valid.parsed.metadata.title).toBe('Essai');
    expect(maxLrcTimeSeconds(valid.parsed)).toBe(4);

    await expect(
      parseLrcFile(textFile('[00:20.00]Trop tard\n', 'tard.lrc'), 12.5),
    ).rejects.toMatchObject({
      code: 'LRC_TOO_LONG',
      message: expect.stringContaining('au-delà de la durée'),
    });
    await expect(
      parseLrcFile(textFile('[00:1.00]Cassé\n', 'casse.lrc'), 12.5),
    ).rejects.toMatchObject({
      code: 'LRC_INVALID',
      message: expect.stringContaining('Ligne 1'),
    });
    expect(() => validateLrcDuration(parseLrc('[00:12.40]Ok\n'), 12.5)).not.toThrow();
    expect(() => validateLrcDuration(parseLrc('[00:12.60]Trop\n'), 12.5)).toThrowError(
      ImportValidationError,
    );
  });

  it('applique titre et artiste saisis et revalide la partition finale', () => {
    const final = buildFinalChart(validChart, {
      title: '  Nouveau titre  ',
      artist: '  Artiste  ',
    });
    expect(final).toMatchObject({ title: 'Nouveau titre', artist: 'Artiste' });
    expect(validChart.title).toBe('Chanson test');
    const withoutArtist = buildFinalChart(validChart, { title: 'Sans artiste', artist: '   ' });
    expect(withoutArtist.artist).toBeUndefined();
    expect(() => buildFinalChart(validChart, { title: '   ', artist: 'X' })).toThrowError(
      /titre de la chanson est obligatoire/,
    );
    expect(() => buildFinalChart(validChart, { title: 'x'.repeat(201), artist: '' })).toThrowError(
      /invalide/,
    );
  });

  it('fournit un exemple de chart.json valide et téléchargeable dans public/', async () => {
    const content = readFileSync(resolve(process.cwd(), 'public', 'exemple-chart.json'), 'utf8');
    const parsed = JSON.parse(content) as unknown;
    const result = await parseChartFile(textFile(content, 'exemple-chart.json'));
    expect(result.chart.title).toBeTruthy();
    expect(parsed).toHaveProperty('notes');
  });
});

describe('import de paroles SRT et filtrage (SRT/LRC)', () => {
  const SRT = [
    '1',
    '00:00:00,500 --> 00:00:02,000 X1:10',
    '<i>Bonjour</i> 😀 le monde',
    '',
    '00:00:04.000 --> 00:00:06.000',
    'Encore &amp; une ligne ❤️',
    '',
  ].join('\r\n');

  it('valide un SRT, convertit en LRC filtré et conserve les fins dans parsed', async () => {
    const imported = await parseLyricsFile(
      textFile(`\uFEFF${SRT}`, 'paroles.srt', 'application/x-subrip'),
      12.5,
    );
    expect(imported.format).toBe('srt');
    expect(imported.parsed.lines).toEqual([
      { start: 0.5, end: 2, text: 'Bonjour le monde' },
      { start: 4, end: 6, text: 'Encore & une ligne' },
    ]);
    expect(imported.text).toBe('[00:00.500] Bonjour le monde\n[00:04.000] Encore & une ligne\n');
    expect(parseLrc(imported.text).lines.map((line) => line.text)).toEqual([
      'Bonjour le monde',
      'Encore & une ligne',
    ]);
    expect(imported.size).toBeGreaterThan(0);
  });

  it('accepte parseSrtFile et parseLrcFile pour un .srt, et détecte le contenu d’un .txt', async () => {
    const fromSrt = await parseSrtFile(textFile(SRT, 'paroles.srt', 'text/plain'), 12.5);
    expect(fromSrt.format).toBe('srt');
    const fromLrcApi = await parseLrcFile(textFile(SRT, 'paroles.srt', 'text/plain'), 12.5);
    expect(fromLrcApi.format).toBe('srt');
    const detectedSrt = await parseLyricsFile(textFile(SRT, 'paroles.txt', 'text/plain'), 12.5);
    expect(detectedSrt.format).toBe('srt');
    const detectedLrc = await parseLyricsFile(
      textFile('[00:01.00]Bonjour 😀\n', 'paroles.txt', 'text/plain'),
      12.5,
    );
    expect(detectedLrc.format).toBe('lrc');
    expect(detectedLrc.parsed.lines).toEqual([{ start: 1, text: 'Bonjour' }]);
    const detectedUnknownExtension = await parseLyricsFile(
      textFile(SRT, 'paroles.lyrics', 'text/plain'),
      12.5,
    );
    expect(detectedUnknownExtension.format).toBe('srt');
    const genericMime = await parseLyricsFile(
      new File([SRT], 'paroles.srt', { type: 'application/octet-stream' }),
      12.5,
    );
    expect(genericMime.format).toBe('srt');
  });

  it('refuse un SRT vide, invalide, hors durée, trop lourd ou de mauvais type', async () => {
    await expect(parseSrtFile(textFile('', 'vide.srt'), 12.5)).rejects.toMatchObject({
      code: 'SRT_INVALID',
      message: expect.stringContaining('est vide'),
    });
    await expect(
      parseSrtFile(textFile('1\n00:00:aa,000 --> 00:00:02,000\nTexte', 'casse.srt'), 12.5),
    ).rejects.toMatchObject({
      code: 'SRT_INVALID',
      message: expect.stringMatching(/Ligne 2.*horodatage invalide/),
    });
    await expect(
      parseSrtFile(textFile('00:00:20,000 --> 00:00:21,000\nTrop tard', 'tard.srt'), 12.5),
    ).rejects.toMatchObject({
      code: 'SRT_TOO_LONG',
      message: expect.stringContaining('au-delà de la durée'),
    });
    const huge = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'enorme.srt', {
      type: 'text/plain',
    });
    await expect(parseLyricsFile(huge, 12.5)).rejects.toMatchObject({ code: 'TEXT_TOO_LARGE' });
    await expect(
      parseLyricsFile(new File(['x'], 'paroles.pdf', { type: 'application/pdf' }), 12.5),
    ).rejects.toMatchObject({ code: 'LYRICS_FORMAT' });
    await expect(
      parseLyricsFile(textFile('Bonjour sans structure', 'paroles.txt'), 12.5),
    ).rejects.toMatchObject({ code: 'LYRICS_FORMAT' });
  });

  it('conserve le comportement LRC existant (métadonnées, erreurs, mots horodatés)', async () => {
    const lrc = await parseLrcFile(
      textFile('[ti:Essai]\n[00:01.00]<i>Bonjour</i> <00:01.50>monde 😀\n', 'essai.lrc'),
      12.5,
    );
    expect(lrc.format).toBe('lrc');
    expect(lrc.parsed.metadata.title).toBe('Essai');
    expect(lrc.parsed.lines).toEqual([
      {
        start: 1,
        text: 'Bonjour monde',
        words: [
          { start: 1, text: 'Bonjour' },
          { start: 1.5, text: 'monde' },
        ],
      },
    ]);
    expect(() => validateSrtDuration(parseLrc('[00:12.60]Trop'), 12.5)).toThrowError(
      /fichier SRT contient des paroles au-delà/,
    );
  });
});
