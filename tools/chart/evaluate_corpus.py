#!/usr/bin/env python3
"""Évalue le corpus #56 et écrit le rapport JSON/Markdown versionné."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from karascope_chart.evaluation import (  # noqa: E402
    DEFAULT_MANIFEST,
    evaluate_corpus,
    render_report_markdown,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Évalue le corpus de validation de l'extraction.")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--json", type=Path, default=None, help="rapport JSON à écrire")
    parser.add_argument("--markdown", type=Path, default=None, help="rapport Markdown à écrire")
    parser.add_argument("--backend", action="append", choices=["crepe", "pyin"], default=None)
    parser.add_argument("--setting", action="append", choices=["default", "strict"], default=None)
    parser.add_argument("--excerpt", action="append", default=None, help="limiter à un ou plusieurs identifiants")
    args = parser.parse_args(argv)
    report = evaluate_corpus(
        manifest_path=args.manifest,
        backends=tuple(args.backend) if args.backend else ("crepe", "pyin"),
        setting_names=tuple(args.setting) if args.setting else ("default", "strict"),
        excerpt_ids=tuple(args.excerpt) if args.excerpt else None,
    )
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.markdown:
        args.markdown.parent.mkdir(parents=True, exist_ok=True)
        args.markdown.write_text(render_report_markdown(report), encoding="utf-8")
    if not args.json and not args.markdown:
        print(render_report_markdown(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
