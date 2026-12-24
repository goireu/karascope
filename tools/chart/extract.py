#!/usr/bin/env python3
"""Lanceur de secours sans installation : python3 tools/chart/extract.py ..."""

from __future__ import annotations

import sys
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from karascope_chart.cli import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
