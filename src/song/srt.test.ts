import { describe, expect, it } from 'vitest';
import { parseLrc } from './lrc';
import { parseSrt, SrtParseError, srtLinesToLrc } from './srt';

describe('parseSrt — format SRT robuste', () => {
  it('analyse un SRT standard avec numéros, virgules, multi-lignes et réglages ignorés', () => {
    const source = [
      '1',
      '00:00:01,250 --> 00:00:03,500 X1:100 X2:200',
      'Première ligne',
      'sur deux lignes',
      '',
      '2',
      '00:01:04.125 --> 00:01:06.000 align:start position:0%',
      'Deuxième cue',
      '',
    ].join('\n');
    const parsed = parseSrt(source);
    expect(parsed.lines).toEqual([
      { start: 1.25, end: 3.5, text: 'Première ligne sur deux lignes' },
      { start: 64.125, end: 66, text: 'Deuxième cue' },
    ]);
  });

  it('accepte les numéros de séquence optionnels, le BOM, CRLF et l’absence de saut final', () => {
    const source =
      '\uFEFF00:00:00,500 --> 00:00:01,000\r\nSans numéro\r\n\r\n00:00:02.000 --> 00:00:03.000\r\nAvec point';
    expect(parseSrt(source).lines).toEqual([
      { start: 0.5, end: 1, text: 'Sans numéro' },
      { start: 2, end: 3, text: 'Avec point' },
    ]);
  });

  it('ignore les entrées vides, trie chronologiquement et gère les chevauchements', () => {
    const source = [
      '1',
      '00:00:05,000 --> 00:00:07,000',
      'Troisième',
      '',
      '2',
      '00:00:05,000 --> 00:00:06,000',
      'Même instant',
      '',
      '3',
      '00:00:03,000 --> 00:00:08,000',
      '',
      '',
      '4',
      '00:00:01,000 --> 00:00:02,000',
      'Première',
    ].join('\n');
    const lines = parseSrt(source).lines;
    expect(lines.map((line) => line.text)).toEqual(['Première', 'Troisième', 'Même instant']);
    expect(lines.map((line) => [line.start, line.end])).toEqual([
      [1, 2],
      [5, 7],
      [5, 6],
    ]);
  });

  it('filtre le texte des cues (emojis, balises, entités) et retire les cues vides', () => {
    const source = [
      '1',
      '00:00:01,000 --> 00:00:02,000',
      '<i>Bonjour</i> 😀 &amp; bienvenue',
      '{\\an8}Ici',
      '',
      '2',
      '00:00:02,000 --> 00:00:03,000',
      '🎉✨',
      '',
      '3',
      '00:00:03,000 --> 00:00:04,000',
      'Final &laquo; propre &raquo;',
    ].join('\n');
    expect(parseSrt(source).lines).toEqual([
      { start: 1, end: 2, text: 'Bonjour & bienvenue Ici' },
      { start: 3, end: 4, text: 'Final « propre »' },
    ]);
  });

  it('accepte des cues collés sans ligne vide', () => {
    const source = [
      '1',
      '00:00:01,000 --> 00:00:02,000',
      'Un',
      '2',
      '00:00:03,000 --> 00:00:04,000',
      'Deux',
    ].join('\n');
    expect(parseSrt(source).lines.map((line) => line.text)).toEqual(['Un', 'Deux']);
  });

  it('convertit en LRC relisible par parseLrc en conservant les débuts', () => {
    const lines = parseSrt(
      '00:00:01,250 --> 00:00:03,500\nPremière\n\n00:01:04,125 --> 00:01:06,000\nDeuxième',
    ).lines;
    const lrc = srtLinesToLrc(lines);
    expect(lrc).toBe('[00:01.250] Première\n[01:04.125] Deuxième\n');
    const parsed = parseLrc(lrc);
    expect(parsed.lines.map((line) => [line.start, line.text])).toEqual([
      [1.25, 'Première'],
      [64.125, 'Deuxième'],
    ]);
  });

  it('rejette explicitement un SRT vide, sans cue, au timestamp invalide ou à la fin antérieure', () => {
    expect(() => parseSrt('')).toThrowError(SrtParseError);
    expect(() => parseSrt('  \n\t\r\n')).toThrowError(/fichier SRT est vide/);
    expect(() => parseSrt('Bonjour sans horodatage')).toThrowError(
      /Ligne 1.*horodatage SRT attendu/,
    );
    expect(() => parseSrt('1\nBonjour')).toThrowError(/numéro de séquence/);
    expect(() => parseSrt('00:00:aa,000 --> 00:00:02,000\nTexte')).toThrowError(
      /horodatage invalide/,
    );
    expect(() => parseSrt('00:00:61,000 --> 00:00:02,000\nTexte')).toThrowError(
      /horodatage invalide/,
    );
    expect(() => parseSrt('00:00:01,000 --> 00:00:01,000\nTexte')).toThrowError(
      /strictement postérieure/,
    );
    expect(() => parseSrt('00:00:01,000 --> 00:00:02,000\n🎉😀')).toThrowError(
      /aucun cue exploitable/,
    );
    expect(() => parseSrt('00:00:01,000 -->\nTexte')).toThrowError(/horodatage SRT/);
    expect(() => parseSrt(42 as unknown as string)).toThrow(TypeError);
  });
});
