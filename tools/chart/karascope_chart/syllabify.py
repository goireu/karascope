"""Syllabisation multilingue déterministe des paroles (stdlib uniquement, #74).

Le module découpe une ligne de paroles en syllabes en conservant l'ordre, le
texte exact (accents, apostrophes, ponctuation attachée) et les bornes
`start`/`end` dans la chaîne d'origine. Les règles sont volontairement
heuristiques et documentées : elles préparent l'alignement syllabique sur les
notes, sans prétendre à une transcription phonétique réelle.

Invariants garantis par :func:`syllabify_text` :

- aucun texte de syllabe n'est vide et aucun ne contient d'espace ;
- chaque syllabe vérifie ``syllable.text == text[syllable.start:syllable.end]`` ;
- les bornes sont strictement croissantes et sans recouvrement ;
- concaténés dans l'ordre, les textes des syllabes restituent le texte privé
  de ses espaces (les espaces ne créent jamais de syllabe) ;
- l'ordre des syllabes suit celui des mots et des caractères d'origine.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from dataclasses import dataclass
from typing import Sequence

#: Version des règles, utile pour reproduire un alignement ou un rapport.
SYLLABIFIER_VERSION = "syllabify-v1"

SUPPORTED_LANGUAGES = ("auto", "fr", "en", "es", "it", "ja", "zh", "ar")

_APOSTROPHES = "'’ʼ`´"  # U+0027, U+2019, U+02BC, U+0060, U+00B4
_HYPHENS = "-‐‑‒–—"

# Préfixes d'élision français reconnus uniquement devant une apostrophe suivie
# d'un segment commençant par une voyelle (ou un h muet devant voyelle).
_ELISION_PREFIXES = {"l", "d", "j", "n", "m", "t", "s", "c", "qu"}

_FRENCH_VOWELS = set("aàâäeéèêëiîïoôöuùûüyÿœæ")
_FRENCH_GROUPS = (
    "eau",
    "oeu",
    "œu",
    "oui",
    "ou",
    "au",
    "oi",
    "oî",
    "où",
    "ai",
    "aî",
    "ei",
    "eî",
    "eu",
    "eû",
    "ui",
    "ay",
    "oy",
    "uy",
)
_FRENCH_ONSETS = {
    "bl",
    "br",
    "cl",
    "cr",
    "dr",
    "fl",
    "fr",
    "gl",
    "gr",
    "pl",
    "pr",
    "tr",
    "vr",
    "ch",
    "ph",
    "th",
    "gn",
    "qu",
    "gu",
}

_ENGLISH_VOWELS = set("aeiouy")
_ENGLISH_GROUPS = (
    "eigh",
    "ough",
    "igh",
    "air",
    "ear",
    "ee",
    "ea",
    "ai",
    "ay",
    "oo",
    "ou",
    "ow",
    "oa",
    "oi",
    "oy",
    "au",
    "aw",
    "ew",
    "ie",
    "ei",
    "ue",
    "ui",
    "ey",
)
_ENGLISH_ONSETS = {
    "th",
    "ch",
    "sh",
    "ph",
    "wh",
    "qu",
    "tr",
    "dr",
    "br",
    "cr",
    "fr",
    "gr",
    "pr",
    "pl",
    "cl",
    "bl",
    "fl",
    "sl",
    "sp",
    "st",
    "sk",
    "sm",
    "sn",
    "sw",
    "tw",
    "dw",
    "wr",
    "kn",
    "gn",
}

_SPANISH_VOWELS = set("aeiouáéíóúü")
_SPANISH_GROUPS = (
    "ue",
    "ie",
    "ia",
    "ió",
    "io",
    "iu",
    "ua",
    "uo",
    "ui",
    "ei",
    "ai",
    "oy",
    "uy",
    "au",
    "eu",
    "oi",
)
_SPANISH_ONSETS = {
    "ch",
    "ll",
    "rr",
    "qu",
    "gu",
    "br",
    "cr",
    "dr",
    "fr",
    "gr",
    "pr",
    "tr",
    "pl",
    "cl",
    "fl",
    "gl",
}

_ITALIAN_VOWELS = set("aeiouàèéìòóù")
_ITALIAN_GROUPS = (
    "ie",
    "iù",
    "ia",
    "io",
    "iu",
    "uo",
    "ua",
    "ue",
    "ui",
    "ai",
    "ei",
    "oi",
    "au",
    "eu",
)
_ITALIAN_ONSETS = {
    "ch",
    "gh",
    "gn",
    "gl",
    "sc",
    "zz",
    "br",
    "cr",
    "dr",
    "fr",
    "gr",
    "pr",
    "tr",
    "pl",
    "cl",
    "fl",
    "bl",
}


@dataclass(frozen=True)
class Syllable:
    """Syllabe déterministe avec bornes ``start``/``end`` dans le texte source."""

    text: str
    start: int
    end: int
    word_index: int = 0

    def to_dict(self) -> dict[str, object]:
        return {
            "text": self.text,
            "start": self.start,
            "end": self.end,
            "wordIndex": self.word_index,
        }


@dataclass(frozen=True)
class _LanguageRules:
    vowels: frozenset[str]
    groups: tuple[str, ...]
    onsets: frozenset[str]
    silent_final_e: bool
    keep_syllabic_le_re: bool = False


_FRENCH_RULES = _LanguageRules(
    frozenset(_FRENCH_VOWELS),
    tuple(sorted(_FRENCH_GROUPS, key=len, reverse=True)),
    frozenset(_FRENCH_ONSETS),
    silent_final_e=True,
)
_ENGLISH_RULES = _LanguageRules(
    frozenset(_ENGLISH_VOWELS),
    tuple(sorted(_ENGLISH_GROUPS, key=len, reverse=True)),
    frozenset(_ENGLISH_ONSETS),
    silent_final_e=True,
    keep_syllabic_le_re=True,
)
_SPANISH_RULES = _LanguageRules(
    frozenset(_SPANISH_VOWELS),
    tuple(sorted(_SPANISH_GROUPS, key=len, reverse=True)),
    frozenset(_SPANISH_ONSETS),
    silent_final_e=False,
)
_ITALIAN_RULES = _LanguageRules(
    frozenset(_ITALIAN_VOWELS),
    tuple(sorted(_ITALIAN_GROUPS, key=len, reverse=True)),
    frozenset(_ITALIAN_ONSETS),
    silent_final_e=False,
)

_LANGUAGE_RULES = {
    "fr": _FRENCH_RULES,
    "en": _ENGLISH_RULES,
    "es": _SPANISH_RULES,
    "it": _ITALIAN_RULES,
}


def _is_combining(char: str) -> bool:
    return unicodedata.combining(char) != 0 or unicodedata.category(char) == "Mn"


def _is_letter(char: str) -> bool:
    return unicodedata.category(char).startswith("L")


def _fold_char(char: str) -> str:
    lowered = char.lower()
    return lowered if len(lowered) == 1 else char


def _detect_script(token: str) -> str:
    if any("\u3040" <= char <= "\u30ff" for char in token):
        return "ja"
    if any("\u4e00" <= char <= "\u9fff" or "\u3400" <= char <= "\u4dbf" for char in token):
        return "zh"
    if any("\u0600" <= char <= "\u06ff" or "\u0750" <= char <= "\u077f" for char in token):
        return "ar"
    if any(_is_letter(char) and "LATIN" in unicodedata.name(char, "") for char in token):
        return "latin"
    if any(_is_letter(char) for char in token):
        return "fallback"
    return "neutral"


def _resolve_language(token: str, language: str) -> str:
    script = _detect_script(token)
    if script in ("ja", "zh", "ar"):
        return script
    if language in ("ja", "zh", "ar"):
        return script if script in ("ja", "zh", "ar") else "fallback"
    if language != "auto":
        return language if script == "latin" else "fallback"
    return "fr" if script == "latin" else "fallback"


def _find_nuclei(chunk: str, rules: _LanguageRules) -> list[tuple[int, int]]:
    nuclei: list[tuple[int, int]] = []
    index = 0
    length = len(chunk)
    while index < length:
        char = _fold_char(chunk[index])
        if char not in rules.vowels:
            index += 1
            continue
        end = index + 1
        for group in rules.groups:
            if len(group) > end - index and chunk[index : index + len(group)].lower() == group:
                end = index + len(group)
                break
        while end < length and _is_combining(chunk[end]):
            end += 1
        nuclei.append((index, end))
        index = end
    return nuclei


def _core_end(chunk: str) -> int:
    end = len(chunk)
    while end > 0 and not _is_letter(chunk[end - 1]):
        end -= 1
    return end


def _apply_silent_final_e(
    chunk: str,
    nuclei: list[tuple[int, int]],
    rules: _LanguageRules,
) -> list[tuple[int, int]]:
    if not rules.silent_final_e or len(nuclei) < 2:
        return nuclei
    core_end = _core_end(chunk)
    core = chunk[:core_end].lower()
    if not core:
        return nuclei
    final_e_index: int | None = None
    if core.endswith("e"):
        final_e_index = len(core) - 1
    elif core.endswith("es") and len(core) >= 2:
        final_e_index = len(core) - 2
    if final_e_index is None:
        return nuclei
    last_start, last_end = nuclei[-1]
    if chunk[last_start:last_end].lower() != "e":
        return nuclei
    if last_start != final_e_index:
        return nuclei
    if rules.keep_syllabic_le_re and final_e_index >= 2:
        suffix = core[final_e_index - 1 : final_e_index + 1]
        before = core[final_e_index - 2]
        if suffix in ("le", "re") and before not in rules.vowels:
            return nuclei
    return nuclei[:-1]


def _split_index(
    chunk: str,
    previous_end: int,
    next_start: int,
    rules: _LanguageRules,
) -> int:
    consonants = chunk[previous_end:next_start]
    letter_positions = [index for index, char in enumerate(consonants) if _is_letter(char)]
    if not letter_positions:
        return next_start
    if len(letter_positions) == 1:
        # Une consonne unique est l'attaque de la syllabe suivante.
        return previous_end + letter_positions[0]
    pair_start = letter_positions[-2]
    pair_end = letter_positions[-1]
    tail = consonants[pair_start : pair_end + 1].lower()
    if tail in rules.onsets:
        return previous_end + pair_start
    # Groupe de consonnes non attesté : la dernière consonne attaque la syllabe
    # suivante, les précédentes ferment la syllable courante (ex. bon/jour).
    return previous_end + pair_end


def _syllabify_latin_chunk(
    chunk: str,
    rules: _LanguageRules,
) -> list[tuple[int, int, str]]:
    if not chunk:
        return []
    if not any(_is_letter(char) for char in chunk):
        return [(0, len(chunk), chunk)]
    nuclei = _find_nuclei(chunk, rules)
    nuclei = _apply_silent_final_e(chunk, nuclei, rules)
    if not nuclei:
        return [(0, len(chunk), chunk)]
    pieces: list[tuple[int, int, str]] = []
    for index, (nucleus_start, nucleus_end) in enumerate(nuclei):
        start = 0
        if index > 0:
            previous_end = nuclei[index - 1][1]
            start = _split_index(chunk, previous_end, nucleus_start, rules)
        end = len(chunk)
        if index + 1 < len(nuclei):
            end = _split_index(chunk, nucleus_end, nuclei[index + 1][0], rules)
        if end > start:
            pieces.append((start, end, chunk[start:end]))
    # Les bornes sont déjà contiguës ; la boucle ci-dessus garantit l'absence de
    # segment vide. On force les premier/dernier caractères dans le token.
    if not pieces:
        return [(0, len(chunk), chunk)]
    first_start, first_end, _ = pieces[0]
    if first_start != 0:
        pieces[0] = (0, first_end, chunk[:first_end])
    last_start, last_end, _ = pieces[-1]
    if last_end != len(chunk):
        pieces[-1] = (last_start, len(chunk), chunk[last_start:])
    return pieces


def _syllabify_by_clusters(token: str) -> list[tuple[int, int, str]]:
    """Repli par grappes caractère de base + marques combinantes (ja/zh/ar)."""

    if not token:
        return []
    clusters: list[tuple[int, int]] = []
    index = 0
    length = len(token)
    while index < length:
        char = token[index]
        if _is_letter(char):
            start = index
            index += 1
            while index < length and _is_combining(token[index]):
                index += 1
            clusters.append((start, index))
            continue
        if _is_combining(char):
            index += 1
            continue
        if clusters:
            start, _ = clusters[-1]
            index += 1
            clusters[-1] = (start, index)
            continue
        # Ponctuation/symbole en tête : rattaché à la première grappe.
        start = index
        index += 1
        while index < length and not _is_letter(token[index]):
            index += 1
        clusters.append((start, index))
    if not clusters:
        return [(0, len(token), token)]
    pieces: list[tuple[int, int, str]] = []
    cursor = 0
    for start, end in clusters:
        adjusted_start = cursor if not pieces else min(start, cursor)
        adjusted_end = end
        if adjusted_end > adjusted_start:
            pieces.append(
                (adjusted_start, adjusted_end, token[adjusted_start:adjusted_end])
            )
        cursor = adjusted_end
    if pieces and pieces[-1][1] < len(token):
        start, _, _ = pieces[-1]
        pieces[-1] = (start, len(token), token[start:])
    if pieces and pieces[0][0] > 0:
        _, end, _ = pieces[0]
        pieces[0] = (0, end, token[:end])
    return pieces or [(0, len(token), token)]


def _syllabify_segment(segment: str, rules: _LanguageRules) -> list[tuple[int, int, str]]:
    if not segment:
        return []
    if not any(_is_letter(char) for char in segment):
        return [(0, len(segment), segment)]
    return _syllabify_latin_chunk(segment, rules)


def _split_separators(token: str) -> list[tuple[int, int, str, int, int]]:
    """Retourne ``(sep_start, sep_end, separator, seg_start, seg_end)`` par segment."""

    segments: list[tuple[int, int, str, int, int]] = []
    separator = ""
    sep_start = 0
    current_start = 0
    for index, char in enumerate(token):
        if char in _APOSTROPHES or char in _HYPHENS:
            segments.append(
                (sep_start, sep_start + len(separator), separator, current_start, index)
            )
            separator = char
            sep_start = index
            current_start = index + 1
    segments.append(
        (sep_start, sep_start + len(separator), separator, current_start, len(token))
    )
    return segments


def _letters_only(text: str) -> str:
    return "".join(_fold_char(char) for char in text if _is_letter(char))


def _starts_with_vowel(segment: str, rules: _LanguageRules) -> bool:
    for index, char in enumerate(segment):
        if not _is_letter(char):
            continue
        folded = _fold_char(char)
        if folded in rules.vowels:
            return True
        # h muet français devant voyelle : l'homme, l'heure.
        if rules is _FRENCH_RULES and folded == "h":
            for following in segment[index + 1 :]:
                if _is_letter(following):
                    return _fold_char(following) in rules.vowels
            return False
        return False
    return False


def _is_elision_prefix(prefix_text: str) -> bool:
    return _letters_only(prefix_text) in _ELISION_PREFIXES


def _extend_pending_prefix(
    pending: list[object] | None,
    sep_start: int,
    sep_end: int,
    separator: str,
) -> list[object]:
    if pending is None:
        return [sep_start, sep_end, separator]
    return [pending[0], sep_end, f"{pending[2]}{separator}"]


def _syllabify_latin_token(
    token: str,
    token_start: int,
    word_index: int,
    rules: _LanguageRules,
) -> list[Syllable]:
    segments = _split_separators(token)
    pieces: list[list[object]] = []  # [start, end, text, from_segment_index]
    previous_segment_pieces: list[int] = []  # indices dans `pieces` du segment précédent
    pending_prefix = None  # (start, end, text) pour séparateur en tête

    def append_piece(start: int, end: int, text: str, segment_index: int) -> int:
        if pieces and pieces[-1][1] is not None and start < int(pieces[-1][1]):
            start = int(pieces[-1][1])
        piece = [start, end, text, segment_index]
        pieces.append(piece)
        return len(pieces) - 1

    for segment_index, (sep_start, sep_end, separator, seg_start, seg_end) in enumerate(segments):
        segment = token[seg_start:seg_end]
        local_pieces = _syllabify_segment(segment, rules)

        if separator:
            if separator in _HYPHENS:
                if pieces:
                    start, _, text, _ = pieces[-1]
                    new_end = sep_end
                    pieces[-1] = [int(start), new_end, f"{text}{separator}", pieces[-1][3]]
                else:
                    pending_prefix = _extend_pending_prefix(
                        pending_prefix, sep_start, sep_end, separator
                    )
                previous_segment_pieces = []
            elif separator in _APOSTROPHES:
                can_elide = (
                    len(previous_segment_pieces) == 1
                    and pieces
                    and _is_elision_prefix(str(pieces[-1][2]))
                    and segment
                    and _starts_with_vowel(segment, rules)
                )
                if can_elide and local_pieces:
                    merged_start = int(pieces[-1][0])
                    first_local_start, first_local_end, first_local_text = local_pieces[0]
                    first_global_start = seg_start + first_local_start
                    first_global_end = seg_start + first_local_end
                    merged_text = f"{pieces[-1][2]}{separator}{first_local_text}"
                    pieces[-1] = [merged_start, first_global_end, merged_text, segment_index]
                    # Le séparateur comble l'écart contigu entre l'ancien préfixe
                    # et le début du segment : le texte fusionné reste exact.
                    local_pieces = local_pieces[1:]
                    if not local_pieces:
                        previous_segment_pieces = [len(pieces) - 1]
                    else:
                        previous_segment_pieces = []
                else:
                    if pieces:
                        start, _, text, _ = pieces[-1]
                        pieces[-1] = [
                            int(start),
                            sep_end,
                            f"{text}{separator}",
                            pieces[-1][3],
                        ]
                    else:
                        pending_prefix = _extend_pending_prefix(
                            pending_prefix, sep_start, sep_end, separator
                        )
                    previous_segment_pieces = []
            else:
                if pieces:
                    start, _, text, _ = pieces[-1]
                    pieces[-1] = [int(start), sep_end, f"{text}{separator}", pieces[-1][3]]
                else:
                    pending_prefix = _extend_pending_prefix(
                        pending_prefix, sep_start, sep_end, separator
                    )
                previous_segment_pieces = []

        if local_pieces:
            segment_piece_indices: list[int] = []
            for position, (local_start, local_end, local_text) in enumerate(local_pieces):
                global_start = seg_start + local_start
                global_end = seg_start + local_end
                if position == 0 and pending_prefix is not None:
                    prefix_start = pending_prefix[0]
                    prefix_text = pending_prefix[2]
                    merged_text = f"{prefix_text}{local_text}"
                    merged_end = global_end
                    piece_index = append_piece(prefix_start, merged_end, merged_text, segment_index)
                    pending_prefix = None
                else:
                    piece_index = append_piece(global_start, global_end, local_text, segment_index)
                segment_piece_indices.append(piece_index)
            if separator in _APOSTROPHES and len(segments) > 1 and segment_index > 0:
                # Le segment courant peut servir de préfixe d'élision au suivant
                # uniquement s'il a produit une seule syllabe (ex. l', d', qu').
                previous_segment_pieces = (
                    [segment_piece_indices[-1]] if len(segment_piece_indices) == 1 else []
                )
            elif not separator:
                previous_segment_pieces = (
                    [segment_piece_indices[-1]] if len(segment_piece_indices) == 1 else []
                )
            else:
                previous_segment_pieces = []
        else:
            previous_segment_pieces = []

    if pending_prefix is not None:
        prefix_start, prefix_end, prefix_text = pending_prefix
        if pieces:
            pieces[-1][2] = f"{pieces[-1][2]}{prefix_text}"
            pieces[-1][1] = prefix_end
        else:
            pieces.append([prefix_start, prefix_end, prefix_text, 0])

    result: list[Syllable] = []
    for start, end, text, _ in pieces:
        if not text:
            continue
        result.append(
            Syllable(str(text), token_start + int(start), token_start + int(end), word_index)
        )
    return result or [Syllable(token, token_start, token_start + len(token), word_index)]


def _syllabify_cluster_token(
    token: str,
    token_start: int,
    word_index: int,
) -> list[Syllable]:
    return [
        Syllable(text, token_start + start, token_start + end, word_index)
        for start, end, text in _syllabify_by_clusters(token)
    ]


def _syllabify_token(
    token: str,
    token_start: int,
    word_index: int,
    language: str,
) -> list[Syllable]:
    if not any(_is_letter(char) for char in token):
        # Chiffres, ponctuation isolée, symboles : une syllabe de repli non vide.
        return [Syllable(token, token_start, token_start + len(token), word_index)]
    resolved = _resolve_language(token, language)
    if resolved in _LANGUAGE_RULES:
        return _syllabify_latin_token(token, token_start, word_index, _LANGUAGE_RULES[resolved])
    if resolved in ("ja", "zh", "ar"):
        return _syllabify_cluster_token(token, token_start, word_index)
    # Écriture non prise en charge : repli documenté en une syllabe sans perte.
    return [Syllable(token, token_start, token_start + len(token), word_index)]


def syllabify_text(text: str, *, language: str = "auto") -> list[Syllable]:
    """Découpe une ligne en syllabes déterministes avec offsets dans ``text``.

    ``language`` accepte : ``auto``, ``fr``, ``en``, ``es``, ``it``, ``ja``,
    ``zh`` et ``ar``. En mode ``auto``, les écritures japonaise, chinoise et
    arabe sont détectées par leurs plages Unicode ; un token latin suit les
    règles françaises, les autres écritures un repli documenté.

    Les chaînes vides, composées uniquement d'espaces, ou ``None`` sont
    refusées avec une erreur française claire.
    """

    if text is None:
        raise ValueError("Le texte à syllabiser ne doit pas être nul.")
    if not isinstance(text, str):
        raise TypeError("Le texte à syllabiser doit être une chaîne de caractères.")
    if language not in SUPPORTED_LANGUAGES:
        raise ValueError(
            f"Langue de syllabisation inconnue : {language!r} "
            f"(attendu : {', '.join(SUPPORTED_LANGUAGES)})."
        )
    if not text.strip():
        raise ValueError("Le texte à syllabiser ne doit pas être vide.")

    syllables: list[Syllable] = []
    for word_index, match in enumerate(re.finditer(r"\S+", text)):
        syllables.extend(
            _syllabify_token(match.group(0), match.start(), word_index, language)
        )
    if not syllables:
        raise ValueError("Le texte à syllabiser ne doit pas être vide.")
    return syllables


def syllabify_line(text: str, *, language: str = "auto") -> list[dict[str, object]]:
    """Variante sérialisable pour la CLI, l'aligneur, les exports et les rapports."""

    return [syllable.to_dict() for syllable in syllabify_text(text, language=language)]


def main(argv: Sequence[str] | None = None) -> int:
    """Petite CLI autonome : ``python -m karascope_chart.syllabify``."""

    parser = argparse.ArgumentParser(
        prog="karascope-syllabify",
        description="Découpe une ligne de paroles en syllabes déterministes avec offsets.",
    )
    parser.add_argument("text", nargs="?", help="ligne de paroles ; stdin si absent")
    parser.add_argument(
        "--language",
        default="auto",
        choices=SUPPORTED_LANGUAGES,
        help="langue des règles (auto, fr, en, es, it, ja, zh, ar)",
    )
    parser.add_argument("--json", action="store_true", help="sortie JSON des syllabes")
    args = parser.parse_args(argv)
    raw = args.text if args.text is not None else sys.stdin.read().rstrip("\r\n")
    try:
        syllables = syllabify_line(raw, language=args.language)
    except (TypeError, ValueError) as error:
        parser.error(str(error))
    if args.json:
        print(json.dumps({"language": args.language, "syllables": syllables}, ensure_ascii=False, indent=2))
    else:
        print(" | ".join(str(item["text"]) for item in syllables))
    return 0


if __name__ == "__main__":  # pragma: no cover - point d'entrée CLI
    raise SystemExit(main())
