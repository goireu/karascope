"""Journalisation et progression non interactives de la CLI."""

from __future__ import annotations

import logging
import sys
from pathlib import Path
from typing import TextIO

LOGGER_NAME = "karascope_chart"


def configure_logging(
    *,
    verbose: bool = False,
    log_file: Path | None = None,
    stream: TextIO | None = None,
) -> logging.Logger:
    """Configure un logger stderr lisible, y compris sans terminal interactif (pipe)."""

    logger = logging.getLogger(LOGGER_NAME)
    logger.setLevel(logging.DEBUG if verbose else logging.INFO)
    logger.propagate = False
    for handler in list(logger.handlers):
        logger.removeHandler(handler)
        handler.close()

    formatter = logging.Formatter("[%(levelname)s] %(message)s")
    stream_handler = logging.StreamHandler(stream or sys.stderr)
    stream_handler.setLevel(logging.DEBUG if verbose else logging.INFO)
    stream_handler.setFormatter(formatter)
    logger.addHandler(stream_handler)

    if log_file is not None:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        file_handler = logging.FileHandler(log_file, encoding="utf-8")
        file_handler.setLevel(logging.DEBUG)
        file_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        logger.addHandler(file_handler)
    return logger


class Progress:
    """Affiche des étapes numérotées en texte brut, sans séquences TTY ni animation."""

    def __init__(self, total: int, *, stream: TextIO | None = None, logger: logging.Logger | None = None) -> None:
        self.total = total
        self.stream = stream or sys.stderr
        self.logger = logger

    def step(self, index: int, label: str) -> None:
        line = f"[{index}/{self.total}] {label}"
        print(line, file=self.stream, flush=True)

    def detail(self, message: str) -> None:
        print(f"    {message}", file=self.stream, flush=True)

    def warn(self, message: str) -> None:
        if self.logger is not None:
            self.logger.warning(message)
        else:
            print(f"[AVERTISSEMENT] {message}", file=self.stream, flush=True)
