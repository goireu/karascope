import type { LyricsLine, LyricWord } from './types';

/**
 * Moteur pur de filtrage des paroles.
 *
 * Objectif : ne conserver que le texte et la ponctuation légitime d'une parole
 * (lettres Unicode, marques combinantes, chiffres, ponctuation Unicode et
 * espaces normaux), en retirant les emojis, pictogrammes, symboles décoratifs
 * ou mathématiques, caractères de contrôle/invisibles et balises de style.
 *
 * Le pipeline est volontairement déterministe et sans dépendance :
 * 1. décodage des entités HTML usuelles et numériques ;
 * 2. suppression des balises de style SRT/LRC/ASS en conservant leur contenu ;
 * 3. suppression des séquences emoji complètes (keycaps, drapeaux, ZWJ, peau) ;
 * 4. suppression des sélecteurs de variation et caractères invisibles/contrôles ;
 * 5. conservation des catégories Unicode L, M, N, P et de l'espace normal ;
 * 6. normalisation des espaces multiples et des lignes vides.
 */

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  hairsp: ' ',
  shy: '',
  zwj: '',
  zwnj: '',
  lrm: '',
  rlm: '',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  bull: '•',
  middot: '·',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  lsaquo: '‹',
  rsaquo: '›',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  sup2: '²',
  sup3: '³',
  micro: 'µ',
  sect: '§',
  para: '¶',
  cent: '¢',
  pound: '£',
  yen: '¥',
  euro: '€',
  iexcl: '¡',
  iquest: '¿',
  ordf: 'ª',
  ordm: 'º',
  not: '¬',
  macr: '¯',
  acute: '´',
  cedil: '¸',
  uml: '¨',
  brvbar: '¦',
  curren: '¤',
  Aacute: 'Á',
  aacute: 'á',
  Acirc: 'Â',
  acirc: 'â',
  Agrave: 'À',
  agrave: 'à',
  Auml: 'Ä',
  auml: 'ä',
  Aring: 'Å',
  aring: 'å',
  AElig: 'Æ',
  aelig: 'æ',
  Ccedil: 'Ç',
  ccedil: 'ç',
  Eacute: 'É',
  eacute: 'é',
  Ecirc: 'Ê',
  ecirc: 'ê',
  Egrave: 'È',
  egrave: 'è',
  Euml: 'Ë',
  euml: 'ë',
  Iacute: 'Í',
  iacute: 'í',
  Icirc: 'Î',
  icirc: 'î',
  Igrave: 'Ì',
  igrave: 'ì',
  Iuml: 'Ï',
  iuml: 'ï',
  Ntilde: 'Ñ',
  ntilde: 'ñ',
  Oacute: 'Ó',
  oacute: 'ó',
  Ocirc: 'Ô',
  ocirc: 'ô',
  Ograve: 'Ò',
  ograve: 'ò',
  Ouml: 'Ö',
  ouml: 'ö',
  Oslash: 'Ø',
  oslash: 'ø',
  Oelig: 'Œ',
  oelig: 'œ',
  Uacute: 'Ú',
  uacute: 'ú',
  Ucirc: 'Û',
  ucirc: 'û',
  Ugrave: 'Ù',
  ugrave: 'ù',
  Uuml: 'Ü',
  uuml: 'ü',
  Yacute: 'Ý',
  yacute: 'ý',
  yuml: 'ÿ',
  szlig: 'ß',
};

const ENTITY_RE = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]+));/g;

/** Décode les entités HTML usuelles et numériques (décimales ou hexadécimales). */
export function decodeHtmlEntities(input: string): string {
  if (typeof input !== 'string') return '';
  return input.replace(
    ENTITY_RE,
    (
      match: string,
      decimal: string | undefined,
      hex: string | undefined,
      name: string | undefined,
    ) => {
      if (decimal !== undefined) {
        const codePoint = Number.parseInt(decimal, 10);
        if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return '';
        if (codePoint >= 0xd800 && codePoint <= 0xdfff) return '';
        return String.fromCodePoint(codePoint);
      }
      if (hex !== undefined) {
        const codePoint = Number.parseInt(hex, 16);
        if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return '';
        if (codePoint >= 0xd800 && codePoint <= 0xdfff) return '';
        return String.fromCodePoint(codePoint);
      }
      if (name !== undefined) {
        const decoded = NAMED_HTML_ENTITIES[name];
        if (decoded !== undefined) return decoded;
      }
      return match;
    },
  );
}

// Balises de style SRT/LRC/ASS : leur contenu textuel est conservé.
const STYLE_TAG_RE = /<(?:br\s*\/?|!--[\s\S]*?--|\/?[A-Za-z][^<>]*?)>/gi;
const STYLE_AND_TIMESTAMP_TAG_RE =
  /<(?:br\s*\/?|!--[\s\S]*?--|\/?[A-Za-z][^<>]*?|\d{1,3}:[0-5]\d(?:[.:]\d{1,3})?)>/gi;
const BR_TAG_RE = /<\/?br\s*\/?>/gi;
const ASS_TAG_RE = /\{\\[^}]*\}/g;

/**
 * Retire les balises de style (HTML/SRT/LRC/ASS) sans toucher au texte utile.
 * Par défaut, les balises d'horodatage de mots LRC `<mm:ss.xx>` sont aussi
 * retirées ; `keepWordTimestamps` les conserve pour le parseur LRC enrichi.
 */
export function stripLyricsStyleTags(
  input: string,
  options: { keepWordTimestamps?: boolean } = {},
): string {
  if (typeof input !== 'string') return '';
  const tagPattern = options.keepWordTimestamps ? STYLE_TAG_RE : STYLE_AND_TIMESTAMP_TAG_RE;
  return input.replace(BR_TAG_RE, ' ').replace(tagPattern, '').replace(ASS_TAG_RE, '');
}

// Séquences emoji composées : keycaps, drapeaux, ZWJ, modificateurs de peau.
const KEYCAP_RE = /[#*0-9]\uFE0F?\u20E3/g;
const REGIONAL_INDICATOR_RE = /[\u{1F1E6}-\u{1F1FF}]+/gu;
const PICTOGRAPHIC_SEQUENCE_RE =
  /\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:[\u{1F3FB}-\u{1F3FF}])?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:[\u{1F3FB}-\u{1F3FF}])?)*/gu;
const VARIATION_SELECTOR_RE = /[\uFE00-\uFE0F\u20E3]|[\u{E0100}-\u{E01EF}]/gu;
const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/gu;
const ALLOWED_CHAR_RE = /[^\p{L}\p{M}\p{N}\p{P} ]/gu;

/**
 * Filtre une parole : texte et ponctuation uniquement.
 * Retourne une chaîne vide si la ligne ne contient plus rien d'utile
 * (par exemple une ligne composée uniquement d'emojis ou de symboles).
 */
export function filterLyricsText(input: string): string {
  if (typeof input !== 'string') return '';
  let text = input.replace(/^\uFEFF/, '');
  text = decodeHtmlEntities(text);
  text = stripLyricsStyleTags(text);
  text = text
    .replace(KEYCAP_RE, '')
    .replace(REGIONAL_INDICATOR_RE, '')
    .replace(PICTOGRAPHIC_SEQUENCE_RE, '')
    .replace(EXTENDED_PICTOGRAPHIC_RE, '')
    .replace(VARIATION_SELECTOR_RE, '')
    // Caractères de format/invisibles (ZWSP, RLM/LRM, BOM, soft hyphen,
    // contrôles bidi…) retirés sans créer d'espace parasite.
    .replace(/\p{Cf}/gu, '');
  // Tous les séparateurs Unicode (tabulations, espaces insécables, sauts de
  // ligne, etc.) deviennent une espace normale avant le filtrage final.
  text = text.replace(/[\s\p{Z}]+/gu, ' ');
  text = text.replace(ALLOWED_CHAR_RE, '');
  text = text.replace(/ {2,}/g, ' ').trim();
  return text;
}

/**
 * Filtre un contenu multi-lignes : chaque ligne est nettoyée, les lignes
 * devenues vides sont supprimées et l'ordre est conservé.
 */
export function filterLyricsTextLines(input: string): string[] {
  if (typeof input !== 'string') return [];
  const lines: string[] = [];
  for (const raw of input.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
    const cleaned = filterLyricsText(raw);
    if (cleaned.length > 0) lines.push(cleaned);
  }
  return lines;
}

function filterWord(word: LyricWord): LyricWord | null {
  if (!word || typeof word !== 'object') return null;
  const text = filterLyricsText(word.text);
  if (text.length === 0) return null;
  const next: LyricWord = { start: word.start, text };
  if (typeof word.end === 'number' && Number.isFinite(word.end)) next.end = word.end;
  return next;
}

/**
 * Filtre une liste de lignes de paroles typées (modèle `chart.json` / LRC/SRT)
 * sans modifier l'ordre ni les horodatages. Les lignes devenues vides sont
 * retirées ; les mots horodatés sont filtrés de la même façon.
 */
export function filterLyricsLines(lines: readonly LyricsLine[]): LyricsLine[] {
  if (!Array.isArray(lines)) return [];
  const result: LyricsLine[] = [];
  for (const line of lines) {
    if (!line || typeof line !== 'object') continue;
    if (typeof line.start !== 'number' || !Number.isFinite(line.start)) continue;
    const rawWords: LyricWord[] | undefined = line.words;
    const words = Array.isArray(rawWords)
      ? rawWords
          .map((word: LyricWord) => filterWord(word))
          .filter((word: LyricWord | null): word is LyricWord => word !== null)
      : undefined;
    const text = filterLyricsText(line.text) || (words?.map((word) => word.text).join(' ') ?? '');
    if (text.length === 0) continue;
    const next: LyricsLine = { start: line.start, text };
    if (typeof line.end === 'number' && Number.isFinite(line.end) && line.end > line.start) {
      next.end = line.end;
    }
    if (words && words.length > 0) next.words = words;
    result.push(next);
  }
  return result;
}
