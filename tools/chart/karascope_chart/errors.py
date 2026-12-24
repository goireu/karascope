"""Erreurs explicites de la CLI d'extraction."""

from __future__ import annotations


class ChartToolError(Exception):
    """Erreur attendue, présentable à l'utilisateur sans trace Python."""

    exit_code = 1

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class ConfigError(ChartToolError):
    """Option ou chemin invalide."""

    exit_code = 2


class AudioInputError(ChartToolError):
    """Fichier audio absent, illisible ou format non pris en charge."""


class BackendError(ChartToolError):
    """Backend de traitement indisponible ou en échec."""


class VoiceStemError(ChartToolError):
    """Stem voix absent ou trop faible pour continuer."""


class ChartValidationError(ChartToolError):
    """Partition produite non conforme au schéma de l'application."""
