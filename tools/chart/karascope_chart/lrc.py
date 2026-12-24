"""Analyse minimale des paroles LRC (lignes horodatées) pour l'option --lyrics."""

from __future__ import annotations

import re
from pathlib import Path

from .errors import ChartToolError

TIMESTAMP_RE = re.compile(r"^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]$")
BRACKET_RE = re.compile(r"\[([^\]]+)\]")


def parse_lrc_text(text: str) -> list[dict[str, object]]:
    lines: list[tuple[float, str]] = []
    order = 0
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or line.startswith("//"):
            continue
        match = BRACKET_RE.match(line)
        if not match:
            continue
        timestamps: list[float] = []
        position = 0
        while True:
            bracket = BRACKET_RE.match(line, position)
            if not bracket:
                break
            content = bracket.group(1)
            if ":" in content and not content.split(":", 1)[0].strip().isdigit():
                position = bracket.end()
                continue
            stamp = TIMESTAMP_RE.match(f"[{content}]")
            if not stamp:
                if content.strip().isdigit() or ":" in content:
                    raise ChartToolError(f"Horodatage LRC invalide : [{content}] dans « {raw_line.strip()} ».")
                position = bracket.end()
                continue
            minutes = int(stamp.group(1))
            seconds = int(stamp.group(2))
            if seconds > 59:
                raise ChartToolError(f"Secondes LRC invalides dans [{content}].")
            fraction_text = stamp.group(3) or ""
            fraction = int(fraction_text) / (10 ** len(fraction_text)) if fraction_text else 0.0
            timestamps.append(minutes * 60.0 + seconds + fraction)
            position = bracket.end()
        if not timestamps:
            continue
        lyric_text = " ".join(line[position:].strip().split())
        if not lyric_text:
            continue
        for start in timestamps:
            lines.append((start, lyric_text))
            order += 1
    lines.sort(key=lambda item: item[0])
    return [{"start": round(start, 6), "text": text} for start, text in lines]


def parse_lrc_file(path: Path) -> list[dict[str, object]]:
    try:
        text = path.read_text(encoding="utf-8-sig")
    except OSError as exc:
        raise ChartToolError(f"Lecture du fichier LRC impossible : {path} ({exc}).") from exc
    try:
        return parse_lrc_text(text)
    except ChartToolError as exc:
        raise ChartToolError(f"Fichier LRC {path} : {exc.message}") from exc
