#!/usr/bin/env python3
"""Lance les tests Python de tools/chart sans dépendance externe."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

if __name__ == "__main__":
    suite = unittest.defaultTestLoader.discover(str(TOOLS_DIR / "tests"), top_level_dir=str(TOOLS_DIR / "tests"))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)
