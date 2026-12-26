#!/usr/bin/env python3
"""Génère le rapport de comparaison des backends F0 (JSON + Markdown)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from karascope_chart.f0_report import compare_backends, render_comparison_markdown  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compare les backends F0 sur fixtures synthétiques.")
    parser.add_argument("--markdown", type=Path, default=None, help="rapport Markdown à écrire")
    parser.add_argument("--json", type=Path, default=None, help="données JSON à écrire")
    parser.add_argument("--min-voicing", type=float, default=0.5)
    parser.add_argument("--hop-ms", type=float, default=25.0, help="pas F0 en ms (défaut : 25)")
    args = parser.parse_args(argv)
    report = compare_backends(min_voicing=args.min_voicing, hop_ms=args.hop_ms)
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.markdown:
        args.markdown.parent.mkdir(parents=True, exist_ok=True)
        args.markdown.write_text(render_comparison_markdown(report), encoding="utf-8")
    if not args.markdown and not args.json:
        print(render_comparison_markdown(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
