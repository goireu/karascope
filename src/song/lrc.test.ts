import { describe, expect, it } from 'vitest';
import { LrcParseError, parseLrc } from './lrc';

describe('parseLrc — LRC standard', () => {
  it('extrait les métadonnées et trie les lignes par temps croissant', () => {
    const parsed = parseLrc(
      [
        '[ti:Ma chanson]',
        '[ar:Artiste test]',
        '[al:Album test]',
        '[by:Quelqu’un]',
        '[00:12.50]Troisième ligne',
        '[00:01.00]Première ligne',
        '[00:05.25]Deuxième ligne',
      ].join('\n'),
    );

    expect(parsed.metadata).toEqual({
      title: 'Ma chanson',
      artist: 'Artiste test',
      album: 'Album test',
      offsetMs: 0,
      extra: { by: 'Quelqu’un' },
    });
    expect(parsed.lines).toEqual([
      { start: 1, text: 'Première ligne' },
      { start: 5.25, text: 'Deuxième ligne' },
      { start: 12.5, text: 'Troisième ligne' },
    ]);
    expect(parsed.lines.every((line) => line.words === undefined)).toBe(true);
  });

  it('nettoie les espaces et tabulations du texte des lignes', () => {
    const parsed = parseLrc('[00:01.00]   Bonjour\t  le   monde   ');
    expect(parsed.lines).toEqual([{ start: 1, text: 'Bonjour le monde' }]);
  });

  it('accepte les fractions de 0 à 3 chiffres et les minutes à plusieurs chiffres', () => {
    const parsed = parseLrc(
      [
        '[00:01]Sans fraction',
        '[00:02.5]Dixième',
        '[00:03.25]Centième',
        '[01:04.125]Millième',
        '[123:00.00]Long',
      ].join('\n'),
    );
    expect(parsed.lines.map((line) => line.start)).toEqual([1, 2.5, 3.25, 64.125, 7380]);
  });

  it('génère une entrée par horodatage quand une ligne en porte plusieurs', () => {
    const parsed = parseLrc('[00:10.00][00:25.50][00:40.25]Refrain commun');
    expect(parsed.lines).toEqual([
      { start: 10, text: 'Refrain commun' },
      { start: 25.5, text: 'Refrain commun' },
      { start: 40.25, text: 'Refrain commun' },
    ]);
  });

  it('trie les entrées issues d’horodatages multiples avec les autres lignes', () => {
    const parsed = parseLrc(
      ['[00:20.00]Seule', '[00:05.00][00:30.00]Refrain', '[00:25.00]Après'].join('\n'),
    );
    expect(parsed.lines.map((line) => [line.start, line.text])).toEqual([
      [5, 'Refrain'],
      [20, 'Seule'],
      [25, 'Après'],
      [30, 'Refrain'],
    ]);
  });

  it('préserve l’ordre d’apparition pour deux lignes au même instant', () => {
    const parsed = parseLrc('[00:01.00]Première\n[00:01.00]Deuxième');
    expect(parsed.lines.map((line) => line.text)).toEqual(['Première', 'Deuxième']);
  });

  it('ignore les lignes vides, commentaires et lignes horodatées sans texte', () => {
    const parsed = parseLrc(
      [
        '',
        '# commentaire',
        '// autre commentaire',
        '[00:01.00]',
        '[00:02.00]   ',
        '[00:03.00]Gardée',
        '',
      ].join('\r\n'),
    );
    expect(parsed.lines).toEqual([{ start: 3, text: 'Gardée' }]);
  });

  it('accepte un fichier réduit à des métadonnées', () => {
    const parsed = parseLrc('[ti:Titre seul]\n[ar:Personne]');
    expect(parsed.metadata.title).toBe('Titre seul');
    expect(parsed.metadata.artist).toBe('Personne');
    expect(parsed.lines).toEqual([]);
  });

  it('ignore un tag connu à valeur vide sans l’exposer dans les paroles', () => {
    const parsed = parseLrc('[ti:]\n[ar:]');
    expect(parsed.metadata.title).toBeUndefined();
    expect(parsed.metadata.artist).toBeUndefined();
    expect(parsed.lines).toEqual([]);
  });

  it('lit les tags de métadonnées sans tenir compte de la casse', () => {
    const parsed = parseLrc('[TI:Titre]\n[Ar:Artiste]\n[AL:Album]\n[Offset:250]');
    expect(parsed.metadata).toMatchObject({
      title: 'Titre',
      artist: 'Artiste',
      album: 'Album',
      offsetMs: 250,
    });
  });
});

describe('parseLrc — BOM, fins de ligne et offset', () => {
  it('donne le même résultat avec BOM et CRLF qu’avec LF', () => {
    const lf = parseLrc('[ti:Titre]\n[00:01.00]Première\n[00:02.50]Deuxième\n');
    const crlf = parseLrc('\uFEFF[ti:Titre]\r\n[00:01.00]Première\r\n[00:02.50]Deuxième\r\n');
    expect(crlf).toEqual(lf);
  });

  it('accepte aussi les fins de ligne CR seules', () => {
    const parsed = parseLrc('[00:01.00]Un\r[00:02.00]Deux\r');
    expect(parsed.lines.map((line) => line.text)).toEqual(['Un', 'Deux']);
  });

  it('ajoute un offset positif à tous les temps', () => {
    const parsed = parseLrc('[offset:500]\n[00:01.00]Ligne\n[00:02.25]Autre');
    expect(parsed.metadata.offsetMs).toBe(500);
    expect(parsed.lines.map((line) => line.start)).toEqual([1.5, 2.75]);
  });

  it('retire un offset négatif sans jamais produire de temps négatif', () => {
    const parsed = parseLrc(
      '[offset:-2500]\n[00:01.00]Tôt\n[00:04.00]Tard\n[00:12.50]<00:12.50>Mot <00:13.00>tardif',
    );
    expect(parsed.lines[0]?.start).toBe(0);
    expect(parsed.lines[1]?.start).toBe(1.5);
    expect(parsed.lines[2]).toEqual({
      start: 10,
      text: 'Mot tardif',
      words: [
        { start: 10, text: 'Mot' },
        { start: 10.5, text: 'tardif' },
      ],
    });
  });
});

describe('parseLrc — LRC enrichi (mots)', () => {
  it('remplit les mots horodatés et reconstruit le texte complet de la ligne', () => {
    const parsed = parseLrc(
      '[00:01.00]<00:01.00>Au <00:01.30>clair <00:01.60>de <00:01.90>la <00:02.20>lune',
    );
    expect(parsed.lines).toEqual([
      {
        start: 1,
        text: 'Au clair de la lune',
        words: [
          { start: 1, text: 'Au' },
          { start: 1.3, text: 'clair' },
          { start: 1.6, text: 'de' },
          { start: 1.9, text: 'la' },
          { start: 2.2, text: 'lune' },
        ],
      },
    ]);
  });

  it('associe le texte précédant la première balise au début de la ligne', () => {
    const parsed = parseLrc('[00:01.00]Oh <00:01.50>là <00:02.00>bas');
    expect(parsed.lines[0]?.text).toBe('Oh là bas');
    expect(parsed.lines[0]?.words).toEqual([
      { start: 1, text: 'Oh' },
      { start: 1.5, text: 'là' },
      { start: 2, text: 'bas' },
    ]);
  });

  it('décale les mots de chaque horodatage quand la ligne en porte plusieurs', () => {
    const parsed = parseLrc('[00:10.00][00:20.50]<00:10.00>Un <00:10.50>deux');
    expect(parsed.lines).toEqual([
      {
        start: 10,
        text: 'Un deux',
        words: [
          { start: 10, text: 'Un' },
          { start: 10.5, text: 'deux' },
        ],
      },
      {
        start: 20.5,
        text: 'Un deux',
        words: [
          { start: 20.5, text: 'Un' },
          { start: 21, text: 'deux' },
        ],
      },
    ]);
  });

  it('trie les mots par heure de début et ignore les espaces entre balises', () => {
    const parsed = parseLrc('[00:01.00] <00:02.00>monde  <00:01.50>beau <00:02.50>');
    expect(parsed.lines).toEqual([
      {
        start: 1,
        text: 'beau monde',
        words: [
          { start: 1.5, text: 'beau' },
          { start: 2, text: 'monde' },
        ],
      },
    ]);
  });
});

describe('parseLrc — erreurs localisées', () => {
  it('signale un horodatage mal formé avec le numéro de ligne et l’extrait fautif', () => {
    let error: unknown;
    try {
      parseLrc('[00:01.00]Valide\n# commentaire\n[00:1.00]Cassé');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(LrcParseError);
    const parseError = error as LrcParseError;
    expect(parseError.line).toBe(3);
    expect(parseError.excerpt).toBe('[00:1.00]Cassé');
    expect(parseError.message).toContain('Ligne 3');
    expect(parseError.message).toContain('[00:1.00]Cassé');
    expect(parseError.message).toMatch(/horodatage invalide/);
  });

  it('signale un crochet fermant manquant', () => {
    expect(() => parseLrc('[00:01.00]Texte\n[00:02.00')).toThrowError(
      /Ligne 2 : crochet fermant manquant/,
    );
  });

  it('signale un tag inconnu', () => {
    expect(() => parseLrc('[inconnu]Texte')).toThrowError(/Ligne 1 : tag non reconnu/);
  });

  it('signale un offset non entier', () => {
    expect(() => parseLrc('[offset:abc]\n[00:01.00]Texte')).toThrowError(
      /Ligne 1 : offset invalide/,
    );
  });

  it('signale un texte sans horodatage', () => {
    expect(() => parseLrc('Bonjour sans crochets')).toThrowError(/Ligne 1 : horodatage manquant/);
  });

  it('signale une métadonnée suivie de texte sur la même ligne', () => {
    expect(() => parseLrc('[ti:Titre]Texte parasite')).toThrowError(
      /Ligne 1 : texte sans horodatage/,
    );
  });

  it('signale une métadonnée placée après un horodatage', () => {
    expect(() => parseLrc('[00:01.00][ti:Titre]Texte')).toThrowError(
      /Ligne 1 : tag de métadonnée placé après un horodatage/,
    );
  });

  it('signale un horodatage de mot invalide', () => {
    expect(() => parseLrc('[00:01.00]Bonjour <00:01.0x>monde')).toThrowError(
      /Ligne 1 : horodatage de mot invalide/,
    );
  });

  it('signale une balise de mot non fermée', () => {
    const error = (() => {
      try {
        parseLrc('[00:01.00]Bonjour <00:01.50');
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(LrcParseError);
    expect((error as LrcParseError).line).toBe(1);
    expect((error as LrcParseError).message).toMatch(/balise de mot non fermée/);
  });

  it('compte les lignes vides et les commentaires dans la numérotation', () => {
    expect(() => parseLrc('\n\n# commentaire\n[00:01.00]Ok\n[99:99.00]Faux')).toThrowError(
      /Ligne 5/,
    );
  });

  it('refuse une entrée qui n’est pas une chaîne', () => {
    expect(() => parseLrc(42 as unknown as string)).toThrow(TypeError);
  });
});

describe('parseLrc — filtrage des paroles', () => {
  it('filtre emojis, balises et entités tout en conservant texte et ponctuation', () => {
    const parsed = parseLrc(
      [
        '[00:01.00]<i>Bonjour</i> 😀 le monde &amp; amis !',
        '[00:02.00]<font color="#fff">L’été</font> {\\an8}à Paris ❤️',
        '[00:03.00]🎉✨',
        '[00:04.00]Привет, мир !',
      ].join('\n'),
    );
    expect(parsed.lines).toEqual([
      { start: 1, text: 'Bonjour le monde & amis !' },
      { start: 2, text: 'L’été à Paris' },
      { start: 4, text: 'Привет, мир !' },
    ]);
  });

  it('filtre les mots horodatés et retire les mots devenus vides', () => {
    const parsed = parseLrc(
      '[00:01.00]<i>Au</i> <00:01.30>😀 <00:01.60>clair &amp; <00:02.00>lune',
    );
    expect(parsed.lines).toEqual([
      {
        start: 1,
        text: 'Au clair & lune',
        words: [
          { start: 1, text: 'Au' },
          { start: 1.6, text: 'clair &' },
          { start: 2, text: 'lune' },
        ],
      },
    ]);
  });

  it('ignore une ligne horodatée devenue vide après filtrage', () => {
    expect(parseLrc('[00:01.00]😀\n[00:02.00]Texte utile')).toEqual({
      metadata: { offsetMs: 0, extra: {} },
      lines: [{ start: 2, text: 'Texte utile' }],
    });
  });
});
