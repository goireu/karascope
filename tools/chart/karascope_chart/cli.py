"""Point d'entrée CLI de tools/chart."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from . import TOOL_NAME, __version__
from .audio import inspect_wav, sha256_file
from .config import ExtractionConfig, ensure_output_dir, parse_args, validate_config
from .errors import ChartToolError
from .logging_utils import Progress, configure_logging
from .separation import purge_cache, result_to_dict, separate_voice

PLANNED_STEPS = [
    ("separation", "Séparation de la voix (stem)"),
    ("f0", "Extraction F0 et courbe de confiance"),
    ("quantization", "Quantification en notes cibles"),
    ("export", "Export de chart.json, f0.csv et résumé"),
]


def build_manifest(
    config: ExtractionConfig,
    *,
    audio_duration: float,
    audio_sha256: str,
    steps: list[dict[str, Any]],
    outputs: list[dict[str, Any]],
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    manifest: dict[str, Any] = {
        "schemaVersion": 1,
        "tool": TOOL_NAME,
        "version": __version__,
        "input": {
            "audio": str(config.audio),
            "sha256": audio_sha256,
            "duration": round(audio_duration, 6),
        },
        "options": {
            "lyrics": str(config.lyrics) if config.lyrics else None,
            "backend": config.backend,
            "separation": config.separation,
            "model": config.model,
            "device": config.device,
            "stem": str(config.stem) if config.stem else None,
            "cacheDir": str(config.cache_dir),
            "useCache": config.use_cache,
            "purgeCache": config.purge_cache,
            "fmin": config.fmin,
            "fmax": config.fmax,
            "hopMs": config.hop_ms,
            "minVoicing": config.min_voicing,
            "minDurationMs": config.min_duration_ms,
            "medianFilterMs": config.median_filter_ms,
            "includePitchCurve": config.include_pitch_curve,
            "dryRun": config.dry_run,
            "segmentSeconds": config.segment_seconds,
        },
        "steps": steps,
        "outputs": outputs,
    }
    if extra:
        manifest.update(extra)
    return manifest


def write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f"{path.name}.tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


def planned_steps(status: str = "pending") -> list[dict[str, Any]]:
    return [
        {"id": step_id, "title": title, "status": status, "details": {}}
        for step_id, title in PLANNED_STEPS
    ]


def log_options(logger: Any, config: ExtractionConfig) -> None:
    logger.info(
        "Options : backend=%s séparation=%s modèle=%s device=%s cache=%s (dossier %s) "
        "fmin=%s fmax=%s hop=%.1f ms voisement>=%.2f durée>=%.0f ms",
        config.backend,
        config.separation,
        config.model,
        config.device,
        "activé" if config.use_cache else "désactivé",
        config.cache_dir,
        config.fmin,
        config.fmax,
        config.hop_ms,
        config.min_voicing,
        config.min_duration_ms,
    )


def run_extraction(config: ExtractionConfig, logger: Any) -> int:
    validate_config(config)
    log_options(logger, config)
    info = inspect_wav(config.audio)
    audio_sha256 = sha256_file(config.audio)
    ensure_output_dir(config)

    progress = Progress(total=len(PLANNED_STEPS), logger=logger)
    logger.info(
        "Entrée : %s (%.3f s, %d Hz, %d canal/canaux) ; sortie : %s",
        config.audio,
        info.duration,
        info.sample_rate,
        info.channels,
        config.out,
    )

    if config.dry_run:
        for index, (_, title) in enumerate(PLANNED_STEPS, start=1):
            progress.step(index, f"{title} (planifié)")
        steps = planned_steps("planned")
        manifest = build_manifest(
            config,
            audio_duration=info.duration,
            audio_sha256=audio_sha256,
            steps=steps,
            outputs=[],
        )
        write_json(config.out / "manifest.json", manifest)
        logger.info("Mode plan seulement : manifeste écrit dans %s", config.out / "manifest.json")
        return 0

    if config.purge_cache:
        logger.info("Purge du cache demandée avant traitement.")
        purge_cache(config.cache_dir, logger=logger)

    progress.step(1, PLANNED_STEPS[0][1])
    separation = separate_voice(
        config.audio,
        mode=config.separation,
        model=config.model,
        device=config.device,
        stem_path=config.stem,
        cache_dir=config.cache_dir,
        use_cache=config.use_cache,
        segment_seconds=config.segment_seconds,
        output_dir=config.out,
        progress=progress,
        logger=logger,
    )
    logger.info(
        "Séparation : moteur=%s device=%s cache=%s stem=%s",
        separation.engine,
        separation.device_used,
        "réutilisé" if separation.cache_hit else "écrit",
        separation.stem_path,
    )
    for index, (_, title) in enumerate(PLANNED_STEPS[1:], start=2):
        progress.step(index, f"{title} (à venir)")

    steps = planned_steps("pending")
    steps[0] = {
        "id": "separation",
        "title": PLANNED_STEPS[0][1],
        "status": "completed",
        "details": result_to_dict(separation),
    }
    outputs = [{"path": str(separation.stem_path), "kind": "voice-stem"}]
    manifest = build_manifest(
        config,
        audio_duration=info.duration,
        audio_sha256=audio_sha256,
        steps=steps,
        outputs=outputs,
        extra={"separation": result_to_dict(separation)},
    )
    write_json(config.out / "manifest.json", manifest)
    logger.info("Manifeste écrit dans %s", config.out / "manifest.json")
    return 0


def main(argv: list[str] | None = None) -> int:
    try:
        config = parse_args(argv)
    except SystemExit as exc:  # argparse gère --help, --version et les options inconnues
        return int(exc.code) if isinstance(exc.code, int) else 2
    logger = None
    try:
        logger = configure_logging(verbose=config.verbose, log_file=config.log_file)
        return run_extraction(config, logger)
    except ChartToolError as exc:
        if logger is not None:
            logger.error("Erreur : %s", exc.message)
        else:
            print(f"Erreur : {exc.message}", file=sys.stderr)
        return exc.exit_code
    except OSError as exc:
        message = f"Erreur d'entrée/sortie : {exc}"
        if logger is not None:
            logger.error("%s", message)
        else:
            print(message, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
