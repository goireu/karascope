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
from .chart import build_chart, write_chart_json
from .f0 import extract_f0, write_f0_csv
from .lrc import parse_lrc_file
from .quantize import QuantizeParams, format_summary, load_defaults, quantize_frames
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
            "bridgeGapMs": config.bridge_gap_ms,
            "gridMs": config.grid_ms,
            "hysteresisCents": config.hysteresis_cents,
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
        "fmin=%s fmax=%s hop=%.1f ms voisement>=%.2f durée>=%.0f ms grille=%s ms",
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
        config.grid_ms,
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
    progress.step(2, PLANNED_STEPS[1][1])
    f0_result = extract_f0(
        separation.stem_path,
        backend=config.backend,
        fmin=config.fmin,
        fmax=config.fmax,
        hop_ms=config.hop_ms,
        progress=progress,
        logger=logger,
    )
    f0_path = config.out / "f0.csv"
    write_f0_csv(f0_path, f0_result.frames)
    voiced_count = sum(
        1 for frame in f0_result.frames if frame.hz > 0.0 and frame.confidence >= config.min_voicing
    )
    f0_details = {
        "backendRequested": f0_result.backend_requested,
        "backend": f0_result.backend,
        "engine": f0_result.engine,
        "frames": len(f0_result.frames),
        "voicedFrames": voiced_count,
        "elapsedSeconds": round(f0_result.elapsed_seconds, 6),
        "frameSize": f0_result.frame_size,
        "hopMs": f0_result.hop_ms,
        "fmin": f0_result.fmin,
        "fmax": f0_result.fmax,
        "warnings": f0_result.warnings,
    }
    progress.step(3, PLANNED_STEPS[2][1])
    defaults_version, default_params = load_defaults()
    params = QuantizeParams(
        min_voicing=config.min_voicing,
        min_note_ms=config.min_duration_ms,
        median_filter_ms=config.median_filter_ms,
        bridge_gap_ms=config.bridge_gap_ms,
        grid_ms=config.grid_ms,
        hysteresis_cents=config.hysteresis_cents,
    )
    quantized = quantize_frames(
        f0_result.frames,
        duration=info.duration,
        params=params,
        include_pitch_curve=config.include_pitch_curve,
    )
    logger.info(
        "Quantification (paramètres v%d) : %d note(s), courbe brute=%s",
        defaults_version,
        len(quantized.notes),
        "incluse" if quantized.pitch_curve is not None else "omise",
    )

    progress.step(4, PLANNED_STEPS[3][1])
    lyrics = parse_lrc_file(config.lyrics) if config.lyrics is not None else None
    chart = build_chart(
        audio_path=config.audio,
        duration=info.duration,
        notes=quantized.notes,
        title=config.title,
        artist=config.artist,
        credits=config.credits,
        song_id=config.song_id,
        lyrics=lyrics,
        pitch_curve=quantized.pitch_curve,
    )
    chart_path = config.out / "chart.json"
    write_chart_json(chart_path, chart)
    summary_path = config.out / "summary.json"
    summary = dict(quantized.summary)
    summary.update(
        {
            "chart": str(chart_path),
            "f0Csv": str(f0_path),
            "backend": f0_result.backend,
            "engine": f0_result.engine,
            "separationEngine": separation.engine,
            "defaultsVersion": defaults_version,
            "lyricsLines": len(lyrics) if lyrics is not None else 0,
        }
    )
    write_json(summary_path, summary)
    summary_line = format_summary(quantized.summary)
    print(summary_line, flush=True)

    steps = planned_steps("completed")
    steps[0] = {
        "id": "separation",
        "title": PLANNED_STEPS[0][1],
        "status": "completed",
        "details": result_to_dict(separation),
    }
    steps[1] = {
        "id": "f0",
        "title": PLANNED_STEPS[1][1],
        "status": "completed",
        "details": f0_details,
    }
    steps[2] = {
        "id": "quantization",
        "title": PLANNED_STEPS[2][1],
        "status": "completed",
        "details": summary,
    }
    steps[3] = {
        "id": "export",
        "title": PLANNED_STEPS[3][1],
        "status": "completed",
        "details": {
            "chart": str(chart_path),
            "summary": str(summary_path),
            "notesCount": len(quantized.notes),
            "pitchCurveIncluded": quantized.pitch_curve is not None,
            "validatedBy": "karascope-chart/validation-schema-1",
        },
    }
    outputs = [
        {"path": str(separation.stem_path), "kind": "voice-stem"},
        {"path": str(f0_path), "kind": "f0-csv"},
        {"path": str(chart_path), "kind": "chart-json"},
        {"path": str(summary_path), "kind": "summary-json"},
    ]
    manifest = build_manifest(
        config,
        audio_duration=info.duration,
        audio_sha256=audio_sha256,
        steps=steps,
        outputs=outputs,
        extra={
            "separation": result_to_dict(separation),
            "f0": f0_details,
            "quantization": summary,
            "summary": summary_line,
        },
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
