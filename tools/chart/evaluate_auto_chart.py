#!/usr/bin/env python3
"""Évalue la chaîne auto-chart (#70) et écrit docs/auto-chart-validation.{json,md}."""

from __future__ import annotations

import sys
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from karascope_chart.auto_chart_evaluation import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
