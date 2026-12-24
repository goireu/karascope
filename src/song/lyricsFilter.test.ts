import { describe, expect, it } from 'vitest';
import {
  decodeHtmlEntities,
  filterLyricsLines,
  filterLyricsText,
  filterLyricsTextLines,
  stripLyricsStyleTags,
} from './lyricsFilter';

describe('filtrage des paroles — texte et ponctuation uniquement', () => {
  it('retire les emojis simples et composés sans laisser de résidus', () => {
    expect(filterLyricsText('Bonjour 😀 le monde 👋')).toBe('Bonjour le monde');
    expect(filterLyricsText('Famille 👨‍👩‍👧‍👦 unie')).toBe('Famille unie');
    expect(filterLyricsText('Métier 👩🏽‍🚀 spatial')).toBe('Métier spatial');
    expect(filterLyricsText('Vive la 🇫🇷 et le 🇪🇺')).toBe('Vive la et le');
    expect(filterLyricsText('Salut 👍🏽 à tous')).toBe('Salut à tous');
    expect(filterLyricsText('Top 1️⃣ et #️⃣')).toBe('Top et');
    expect(filterLyricsText('Cœur ❤️ et ✨')).toBe('Cœur et');
    expect(filterLyricsText('🎉✨🥳')).toBe('');
    expect(filterLyricsText('   😀  ')).toBe('');
  });

  it('retire pictogrammes, dingbats et symboles décoratifs, monétaires ou mathématiques', () => {
    expect(filterLyricsText('Note ♪ ★ ✅ ✈ ☎')).toBe('Note');
    expect(filterLyricsText('Prix : 12 € / 15 $ / 10 £ / 100 ¥')).toBe('Prix : 12 / 15 / 10 / 100');
    expect(filterLyricsText('a + b = c × d ÷ e ± f ° g')).toBe('a b c d e f g');
    expect(filterLyricsText('Marque © ® ™ €')).toBe('Marque');
  });

  it('retire contrôles, caractères invisibles et sélecteurs de variation', () => {
    expect(filterLyricsText('a\u200Bb\u200Ec\u200Fd\u202Ee\u00ADf\uFEFFg')).toBe('abcdefg');
    expect(filterLyricsText('\u0000\u0007Bonjour\tle\r\nmonde\u001F')).toBe('Bonjour le monde');
    expect(filterLyricsText('a\uFE0Fb\uFE0Ec')).toBe('abc');
    expect(filterLyricsText('\uFEFFTexte\u200B')).toBe('Texte');
  });

  it('conserve lettres accentuées, ligatures, apostrophes et marques combinantes', () => {
    const decomposed = 'e\u0301le\u0300ve';
    expect(filterLyricsText(decomposed)).toBe(decomposed);
    expect(filterLyricsText('L’été où l’on appelle le cœur')).toBe('L’été où l’on appelle le cœur');
    expect(filterLyricsText("L'école d'Élise, déjà là")).toBe("L'école d'Élise, déjà là");
    expect(filterLyricsText('Noël à l’Opéra')).toBe('Noël à l’Opéra');
  });

  it('conserve les alphabets non latins et leurs marques', () => {
    const text = 'Привет, мир! こんにちは世界 你好，世界 مرحبًا بالعالم';
    expect(filterLyricsText(text)).toBe(text);
    expect(filterLyricsText('Ελληνικά — שלום')).toBe('Ελληνικά — שלום');
    expect(filterLyricsText('हिन्दी गाना')).toBe('हिन्दी गाना');
  });

  it('conserve toute la ponctuation Unicode et les chiffres utiles', () => {
    const punctuation = "« L'été » (version 2) : oui/non ; quoi ?! — “fin”… ‘ok’ [x] & @ # 100 %";
    expect(filterLyricsText(punctuation)).toBe(punctuation);
    expect(filterLyricsText('Virgule, point. Tirets – — slash / barre')).toBe(
      'Virgule, point. Tirets – — slash / barre',
    );
  });

  it('retire les balises de style en conservant leur contenu textuel', () => {
    expect(filterLyricsText('<i>Bonjour</i> le <b>monde</b>')).toBe('Bonjour le monde');
    expect(filterLyricsText('<font color="#ffffff">Texte</font> utile')).toBe('Texte utile');
    expect(filterLyricsText('{\\an8}Ligne en haut')).toBe('Ligne en haut');
    expect(filterLyricsText('Un<br>Deux</br>Trois')).toBe('Un Deux Trois');
    expect(stripLyricsStyleTags('<i>Salut</i>')).toBe('Salut');
    expect(stripLyricsStyleTags('<00:01.00>Mot', { keepWordTimestamps: true })).toBe(
      '<00:01.00>Mot',
    );
    expect(filterLyricsText('<00:01.00>Mot')).toBe('Mot');
  });

  it('décode les entités HTML usuelles et numériques avant filtrage', () => {
    expect(decodeHtmlEntities('&amp; &quot; &apos; &eacute; &laquo; &raquo;')).toBe('& " \' é « »');
    expect(decodeHtmlEntities('&#233; &#x00E9; &#x1F600;')).toBe('é é 😀');
    expect(filterLyricsText('Tom &amp; Jerry &laquo; ok &raquo;')).toBe('Tom & Jerry « ok »');
    expect(filterLyricsText('Caf&eacute;&nbsp;cr&egrave;me')).toBe('Café crème');
    expect(filterLyricsText('&#x1F600; Bonjour &#128512;')).toBe('Bonjour');
    expect(filterLyricsText('&lt;i&gt;Texte&lt;/i&gt;')).toBe('Texte');
  });

  it('normalise les espaces multiples et supprime les lignes vides', () => {
    expect(filterLyricsText('  Bonjour\t\t le   monde \u00A0!  ')).toBe('Bonjour le monde !');
    expect(filterLyricsTextLines('  Bonjour 😀 \n\n🎉\r\n  Monde  \r')).toEqual([
      'Bonjour',
      'Monde',
    ]);
    expect(filterLyricsTextLines('🎉\n  \n😀')).toEqual([]);
    expect(filterLyricsTextLines(null as unknown as string)).toEqual([]);
  });

  it('filtre des lignes typées en conservant ordre et horodatages', () => {
    const lines = filterLyricsLines([
      {
        start: 1,
        end: 2.5,
        text: '<i>Bonjour</i> 😀',
        words: [
          { start: 1, end: 1.5, text: 'Bonjour' },
          { start: 1.6, text: '😀' },
        ],
      },
      { start: 2, text: '🎉' },
      { start: 3, end: 4, text: 'Monde &amp; amis' },
    ]);
    expect(lines).toEqual([
      {
        start: 1,
        end: 2.5,
        text: 'Bonjour',
        words: [{ start: 1, end: 1.5, text: 'Bonjour' }],
      },
      { start: 3, end: 4, text: 'Monde & amis' },
    ]);
  });
});
