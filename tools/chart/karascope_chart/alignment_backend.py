"""Point d'extension optionnel pour un backend IA local d'alignement (#76).

Ce module définit le contrat d'un backend d'alignement (`AlignmentBackend`),
un adaptateur local strictement hors ligne (`LocalAiAlignmentBackend`) et la
sélection avec repli automatique sur l'aligneur déterministe (#75).

Aucun poids de modèle, aucun téléchargement et aucune requête réseau ne sont
effectués ici. Un modèle local doit être installé séparément et son chemin
explicite fourni ; sans runtime/modèle disponible, le pipeline retombe sur le
programme dynamique déterministe en journalisant clairement le repli.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Protocol, runtime_checkable

from .align import (
    ENGINE_DETERMINISTIC,
    AlignmentOptions,
    AlignmentResult,
    align_lyrics,
    summarize_alignment,
    with_backend_metadata,
)
from .chart import validate_chart_dict
from .errors import BackendError, ConfigError

ALIGNMENT_BACKENDS = ("deterministic", "local-ai")
ALIGNMENT_DEVICES = ("auto", "cpu", "gpu", "mps")
LOCAL_AI_ENGINE = "local-ai-adapter-v1"
LOCAL_AI_BACKEND = "local-ai"


class AlignmentBackendError(BackendError):
    """Erreur attendue d'un backend d'alignement (déclenche le repli)."""


class AlignmentBackendUnavailable(AlignmentBackendError):
    """Backend demandé non disponible (modèle, runtime ou configuration absents)."""


class AlignmentBackendDeviceError(AlignmentBackendError):
    """Périphérique demandé indisponible pour le backend."""


class AlignmentBackendMalformedOutput(AlignmentBackendError):
    """Sortie du backend non conforme au contrat d'alignement #73."""


class AlignmentBackendExecutionError(AlignmentBackendError):
    """Échec d'exécution du backend."""


@dataclass(frozen=True)
class AlignmentRequest:
    """Entrée complète d'un backend d'alignement local."""

    audio_path: Path
    lyrics: list[dict[str, Any]]
    notes: list[dict[str, Any]]
    duration: float
    language: str = "auto"
    device: str = "auto"
    model_path: Path | None = None
    #: Toujours vrai : le contrat interdit réseau, télémétrie et téléchargement.
    offline_only: bool = True
    options: AlignmentOptions = field(default_factory=AlignmentOptions)


@dataclass
class AlignmentBackendResult:
    """Sortie d'un backend : lignes/syllabes horodatées avec confiance (#73)."""

    engine: str
    lines: list[dict[str, Any]]
    raw_metadata: dict[str, Any] = field(default_factory=dict)


@runtime_checkable
class AlignmentBackend(Protocol):
    """Contrat d'un backend d'alignement (déterministe ou IA local)."""

    name: str

    def align(self, request: AlignmentRequest) -> AlignmentBackendResult:
        """Retourne des lignes/syllabes alignées ou lève `AlignmentBackendError`."""
        ...


class DeterministicAlignmentBackend:
    """Adaptateur du programme dynamique déterministe derrière le même contrat."""

    name = "deterministic"

    def __init__(self, options: AlignmentOptions | None = None) -> None:
        self.options = options or AlignmentOptions()

    def align(self, request: AlignmentRequest) -> AlignmentBackendResult:
        result = align_lyrics(
            request.lyrics,
            request.notes,
            duration=request.duration,
            options=request.options,
        )
        return AlignmentBackendResult(
            engine=result.alignment.get("engine", ENGINE_DETERMINISTIC),
            lines=result.alignment.get("lines", []),
        )


def _default_device_probe(device: str) -> bool:
    # Par défaut, seuls le CPU et le mode auto sont considérés disponibles :
    # aucune dépendance GPU/MPS n'est chargée et aucun modèle n'est fourni.
    return device in ("auto", "cpu")


class LocalAiAlignmentBackend:
    """Adaptateur d'un modèle IA local installé séparément.

    - ``model_path`` doit être explicite et exister (fichier ou dossier de
      modèle) ; aucun téléchargement n'est tenté.
    - Le mode hors ligne est imposé : ce module n'importe aucun client réseau.
    - Le runtime d'inférence réel n'est pas fourni dans le dépôt ; un
      ``runner`` injectable (ou un runtime installé par l'utilisateur via
      l'adaptateur) reçoit ``AlignmentRequest`` et retourne soit
      ``AlignmentBackendResult``, soit un dictionnaire ``{"engine": str, "lines":
      [...]}``. Sans runner, le backend est déclaré indisponible et le repli
      déterministe s'applique.
    - ``device_probe`` permet de tester/injecter la disponibilité CPU/GPU/MPS.
    """

    name = LOCAL_AI_BACKEND
    offline_only = True

    def __init__(
        self,
        model_path: Path | None,
        *,
        device: str = "auto",
        runner: Callable[[AlignmentRequest], Any] | None = None,
        device_probe: Callable[[str], bool] | None = None,
        engine: str = LOCAL_AI_ENGINE,
    ) -> None:
        self.model_path = Path(model_path) if model_path is not None else None
        self.device = device
        self.runner = runner
        self.device_probe = device_probe or _default_device_probe
        self.engine = engine

    def _validate_configuration(self) -> None:
        if self.device not in ALIGNMENT_DEVICES:
            raise AlignmentBackendDeviceError(
                f"Périphérique IA local inconnu : {self.device!r} "
                f"(attendu : {', '.join(ALIGNMENT_DEVICES)})."
            )
        if self.model_path is None:
            raise AlignmentBackendUnavailable(
                "Aucun modèle IA local fourni : renseignez un chemin explicite avec "
                "--alignment-model ; aucun téléchargement automatique n'est effectué."
            )
        if not self.model_path.exists():
            raise AlignmentBackendUnavailable(
                f"Modèle IA local introuvable : {self.model_path} ; "
                "installez-le séparément et fournissez son chemin explicite."
            )
        if not (self.model_path.is_file() or self.model_path.is_dir()):
            raise AlignmentBackendUnavailable(
                f"Chemin de modèle IA local invalide : {self.model_path}."
            )
        try:
            device_available = bool(self.device_probe(self.device))
        except Exception as error:  # sonde injectée défaillante
            raise AlignmentBackendDeviceError(
                f"Vérification du périphérique IA local impossible ({self.device}) : {error}."
            ) from error
        if not device_available:
            raise AlignmentBackendDeviceError(
                f"Périphérique indisponible pour le backend IA local : {self.device} "
                "(CPU/auto uniquement sans runtime GPU/MPS installé)."
            )

    def _call_runner(self, request: AlignmentRequest) -> AlignmentBackendResult:
        if self.runner is None:
            raise AlignmentBackendUnavailable(
                "Runtime d'inférence IA local non installé : le dépôt ne fournit ni poids "
                "ni moteur neuronal. Installez un adaptateur local séparé ou utilisez le "
                "backend déterministe."
            )
        try:
            raw = self.runner(request)
        except AlignmentBackendError:
            raise
        except Exception as error:
            message = str(error).lower()
            if any(token in message for token in ("cuda", "gpu", "mps", "device", "périphérique")):
                raise AlignmentBackendDeviceError(
                    f"Erreur de périphérique du backend IA local ({self.device}) : {error}."
                ) from error
            raise AlignmentBackendExecutionError(
                f"Échec d'exécution du backend IA local : {error}."
            ) from error
        if isinstance(raw, AlignmentBackendResult):
            return raw
        if isinstance(raw, dict):
            engine = raw.get("engine")
            lines = raw.get("lines")
            if (
                "engine" in raw
                and "lines" in raw
                and isinstance(engine, str)
                and engine.strip()
                and isinstance(lines, list)
            ):
                return AlignmentBackendResult(
                    engine=engine,
                    lines=lines,
                    raw_metadata={
                        key: value
                        for key, value in raw.items()
                        if key not in ("engine", "lines")
                    },
                )
        raise AlignmentBackendMalformedOutput(
            "Sortie du backend IA local malformée : objet {engine, lines} ou "
            "AlignmentBackendResult attendu."
        )

    def align(self, request: AlignmentRequest) -> AlignmentBackendResult:
        if not request.offline_only:
            raise AlignmentBackendUnavailable(
                "Le backend IA local impose le mode hors ligne (offline_only=True)."
            )
        self._validate_configuration()
        result = self._call_runner(request)
        if not isinstance(result.engine, str) or not result.engine.strip():
            raise AlignmentBackendMalformedOutput(
                "Sortie du backend IA local malformée : moteur manquant."
            )
        if not isinstance(result.lines, list):
            raise AlignmentBackendMalformedOutput(
                "Sortie du backend IA local malformée : lignes absentes."
            )
        return result


def _validate_local_result(
    result: AlignmentBackendResult,
    request: AlignmentRequest,
) -> list[dict[str, Any]]:
    if not isinstance(result, AlignmentBackendResult):
        raise AlignmentBackendMalformedOutput(
            "Sortie du backend IA local malformée : type de résultat inattendu."
        )
    if not isinstance(result.engine, str) or not result.engine.strip():
        raise AlignmentBackendMalformedOutput(
            "Sortie du backend IA local malformée : nom de moteur absent."
        )
    if not isinstance(result.lines, list):
        raise AlignmentBackendMalformedOutput(
            "Sortie du backend IA local malformée : lignes absentes."
        )
    if request.lyrics and not result.lines:
        raise AlignmentBackendMalformedOutput(
            "Sortie du backend IA local malformée : aucune ligne alignée pour les paroles fournies."
        )
    alignment = {
        "version": 1,
        "engine": result.engine.strip(),
        "backend": LOCAL_AI_BACKEND,
        "fallback": False,
        "lines": result.lines,
    }
    chart = {
        "schemaVersion": 1,
        "id": "alignement-ia-local",
        "title": "Alignement IA local",
        "duration": request.duration,
        "lyrics": request.lyrics,
        "notes": request.notes,
        "alignment": alignment,
    }
    errors = validate_chart_dict(chart)
    if errors:
        excerpt = "; ".join(errors[:4])
        raise AlignmentBackendMalformedOutput(
            f"Sortie du backend IA local malformée : {excerpt}"
        )
    return result.lines


def _diagnostics_from_alignment(
    alignment: dict[str, Any],
    notes: list[dict[str, Any]],
) -> dict[str, Any]:
    summary = summarize_alignment(alignment)
    assigned: set[int] = set()
    for line in alignment.get("lines", []):
        if not isinstance(line, dict):
            continue
        for syllable in line.get("syllables", []):
            if not isinstance(syllable, dict):
                continue
            indices = syllable.get("noteIndices", [])
            if isinstance(indices, list):
                assigned.update(int(index) for index in indices if isinstance(index, int))
    note_indices = [index for index, note in enumerate(notes) if isinstance(note, dict)]
    unassigned = sorted(index for index in note_indices if index not in assigned)
    lines_payload = []
    for line in summary["lines"]:
        lines_payload.append(
            {
                **line,
                "sharedNoteGroups": 0,
            }
        )
    return {
        "lines": lines_payload,
        "warnings": [],
        "assignedNotes": len(assigned),
        "unassignedNotes": unassigned,
        "noteIndicesUnassigned": unassigned,
        "syllableCount": summary["syllableCount"],
        "melismaCount": summary["melismaCount"],
    }


def align_with_backend(
    lyrics: list[dict[str, Any]] | None,
    notes: list[dict[str, Any]] | None,
    *,
    duration: float,
    options: AlignmentOptions | None = None,
    backend_name: str = "deterministic",
    model_path: Path | None = None,
    device: str = "auto",
    audio_path: Path | None = None,
    backend: AlignmentBackend | None = None,
    logger: Any = None,
) -> AlignmentResult:
    """Sélectionne le backend demandé et retombe sur le déterministe si besoin.

    Le repli est toujours explicite : ``engine`` devient ``deterministic-dp-v1``,
    ``backend`` vaut ``deterministic``, ``fallback`` vaut ``true`` et
    ``fallbackReason`` contient la raison lisible. Aucune sortie ne prétend à un
    alignement IA lorsque le backend local a échoué.
    """

    if options is None:
        options = AlignmentOptions()
    options = options.validated()
    if backend_name not in ALIGNMENT_BACKENDS:
        raise ConfigError(
            f"Backend d'alignement inconnu : {backend_name!r} "
            f"(attendu : {', '.join(ALIGNMENT_BACKENDS)})."
        )
    lyrics_list = [line for line in (lyrics or []) if isinstance(line, dict)]
    notes_list = [note for note in (notes or []) if isinstance(note, dict)]
    if backend_name == "deterministic":
        return align_lyrics(lyrics_list, notes_list, duration=duration, options=options)

    request = AlignmentRequest(
        audio_path=audio_path or Path("audio.wav"),
        lyrics=lyrics_list,
        notes=notes_list,
        duration=float(duration) if isinstance(duration, (int, float)) else 0.0,
        language=options.language,
        device=device,
        model_path=model_path,
        offline_only=True,
        options=options,
    )
    selected_backend: AlignmentBackend = backend or LocalAiAlignmentBackend(
        model_path, device=device
    )
    try:
        result = selected_backend.align(request)
        lines = _validate_local_result(result, request)
        alignment = {
            "version": 1,
            "engine": result.engine.strip(),
            "backend": LOCAL_AI_BACKEND,
            "fallback": False,
            "lines": lines,
        }
        diagnostics = _diagnostics_from_alignment(alignment, notes_list)
        diagnostics["backendRequested"] = LOCAL_AI_BACKEND
        diagnostics["fallback"] = False
        if logger is not None:
            logger.info(
                "Alignement IA local : moteur=%s, %d ligne(s)",
                alignment["engine"],
                len(lines),
            )
        return AlignmentResult(alignment=alignment, diagnostics=diagnostics)
    except AlignmentBackendError as error:
        reason = str(error.message if hasattr(error, "message") else error).strip()[:500]
        fallback_options = with_backend_metadata(
            options,
            engine=ENGINE_DETERMINISTIC,
            backend="deterministic",
            fallback=True,
            fallback_reason=reason,
        )
        fallback = align_lyrics(
            lyrics_list,
            notes_list,
            duration=duration,
            options=fallback_options,
        )
        warning = (
            f"Repli du backend IA local vers l'aligneur déterministe : {reason}"
        )
        fallback.diagnostics["warnings"] = [warning, *fallback.diagnostics.get("warnings", [])]
        fallback.diagnostics["backendRequested"] = LOCAL_AI_BACKEND
        fallback.diagnostics["fallback"] = True
        fallback.diagnostics["fallbackReason"] = reason
        if logger is not None:
            logger.warning("%s", warning)
        return fallback


def backend_capabilities() -> dict[str, Any]:
    """Description sérialisable des backends d'alignement disponibles."""

    return {
        "backends": list(ALIGNMENT_BACKENDS),
        "devices": list(ALIGNMENT_DEVICES),
        "default": "deterministic",
        "offlineOnly": True,
        "networkAllowed": False,
        "bundledModels": False,
        "modelWeightsInRepository": False,
    }
