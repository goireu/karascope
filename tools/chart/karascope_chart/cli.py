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
from .align import AlignmentOptions, render_alignment_markdown, summarize_alignment
from .alignment_backend import align_with_backend
from .alignment_export import write_aligned_lrc, write_alignment_export
from .lyrics import parse_lyrics_file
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
        "command": config.command,
        "input": {
            "audio": str(config.audio),
            "sha256": audio_sha256,
            "duration": round(audio_duration, 6),
            "title": config.title,
            "artist": config.artist,
            "id": config.song_id,
            "credits": config.credits,
        },
        "options": {
            "lyrics": str(config.lyrics) if config.lyrics else None,
            "lyricsLanguage": config.lyrics_language,
            "alignmentEnabled": config.alignment_enabled,
            "alignmentToleranceMs": config.alignment_tolerance_ms,
            "alignmentMaxMelismaGapMs": config.alignment_max_melisma_gap_ms,
            "alignmentShortNoteShareMs": config.alignment_short_note_share_ms,
            "alignmentMinNoteConfidence": config.alignment_min_note_confidence,
            "alignmentBackend": config.alignment_backend,
            "alignmentModel": str(config.alignment_model) if config.alignment_model else None,
            "alignmentDevice": config.alignment_device,
            "title": config.title,
            "artist": config.artist,
            "id": config.song_id,
            "credits": config.credits,
            "backend": config.backend,
            "separation": config.separation,
            "model": config.model,
            "device": config.device,
            "stem": str(config.stem) if config.stem else None,
            "weights": str(config.weights) if config.weights else None,
            "instrumentalStem": str(config.instrumental_stem) if config.instrumental_stem else None,
            "offline": config.offline,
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
    logger.info("Commande : %s", config.command)
    logger.info(
        "Entrée et options : audio=%s sortie=%s titre=%s artiste=%s id=%s paroles=%s langue=%s alignement=%s backend=%s device=%s",
        config.audio,
        config.out,
        config.title or "(défaut)",
        config.artist or "(aucun)",
        config.song_id or "(défaut)",
        config.lyrics or "(aucune)",
        config.lyrics_language,
        "activé" if config.alignment_enabled else "désactivé",
        config.alignment_backend,
        config.alignment_device,
    )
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


def render_run_report(
    *,
    config: ExtractionConfig,
    info: Any,
    audio_sha256: str,
    separation: Any,
    f0_result: Any,
    f0_details: dict[str, Any],
    quantized: Any,
    chart_path: Path,
    f0_path: Path,
    summary_path: Path,
    manifest_path: Path,
    report_path: Path,
    alignment: dict[str, Any] | None = None,
    alignment_diagnostics: dict[str, Any] | None = None,
    alignment_json_path: Path | None = None,
    aligned_lrc_path: Path | None = None,
) -> str:
    separation_engine = separation.engine
    fallback_lines: list[str] = []
    if getattr(separation, "fallback", False):
        fallback_lines.append(
            f"- Repli de séparation explicite : {separation.fallback_reason or 'Demucs indisponible'} "
            f"(moteur réellement utilisé : `{separation_engine}`, pas de séparation neuronale)."
        )
    if separation.engine == "simulated" and config.separation in ("auto", "simulated"):
        fallback_lines.append(
            "- Le moteur `simulated` applique un filtrage passe-haut déterministe ; il ne remplace pas Demucs."
        )
    if f0_result.engine.endswith("-reference"):
        fallback_lines.append(
            f"- Backend F0 demandé `{config.backend}` : moteur déterministe intégré `{f0_result.engine}` "
            "utilisé car le moteur réel n'est pas installé."
        )
    lines = [
        "# Rapport auto-chart",
        "",
        "Rapport lisible généré avec les artefacts de la commande `auto-chart` (Karascope, hors web).",
        "",
        "## Entrée",
        "",
        f"- Audio : `{config.audio}` ({info.duration:.3f} s, {info.sample_rate} Hz, {info.channels} canal/canaux)",
        f"- Empreinte SHA-256 : `{audio_sha256}`",
        f"- Titre : {config.title or 'dérivé du nom de fichier'}",
        f"- Artiste : {config.artist or '—'}",
        f"- Identifiant : {config.song_id or 'dérivé du nom de fichier'}",
        f"- Paroles : `{config.lyrics}`" if config.lyrics else "- Paroles : aucune",
        "",
        "## Étapes et moteurs",
        "",
        "1. **Séparation** : mode demandé `%s`, moteur `%s`, device demandé `%s`, device utilisé `%s`, cache %s."
        % (
            config.separation,
            separation.engine,
            separation.device_requested,
            separation.device_used or "—",
            "réutilisé" if separation.cache_hit else "non réutilisé",
        ),
        "2. **F0** : backend demandé `%s`, backend `%s`, moteur `%s`, %d trame(s) dont %d voisée(s), pas %g ms, fenêtre %d échantillons."
        % (
            f0_result.backend_requested,
            f0_result.backend,
            f0_result.engine,
            len(f0_result.frames),
            int(f0_details["voicedFrames"]),
            f0_result.hop_ms,
            f0_result.frame_size,
        ),
        "3. **Segmentation/quantification** : %d note(s), résolution %s ms, paramètres %s."
        % (
            len(quantized.notes),
            quantized.summary.get("resolutionMs", "—"),
            json.dumps(quantized.summary.get("parameters", {}), ensure_ascii=False, sort_keys=True),
        ),
        "4. **Export** : `chart.json`, `f0.csv`, `summary.json`, `report.md`, `manifest.json`.",
        "",
        "## Métriques de segmentation",
        "",
        f"- Notes : {quantized.summary['notesCount']}",
        f"- Durées : min {quantized.summary.get('minNoteDurationMs', 0)} ms, max {quantized.summary.get('maxNoteDurationMs', 0)} ms, moyenne {quantized.summary.get('meanDurationMs', 0)} ms",
        f"- Confiance moyenne des notes : {quantized.summary.get('meanConfidence', 0)}",
        f"- Notes sans trame voisée source : {quantized.summary.get('notesWithoutVoicedFrames', 0)}",
        "",
        "## Fichiers produits",
        "",
        f"- `{chart_path}`",
        f"- `{f0_path}`",
        f"- `{summary_path}`",
        f"- `{report_path}`",
        f"- `{manifest_path}`",
        f"- Stem voix : `{separation.stem_path}`",
    ]
    if separation.instrumental_path is not None:
        lines.append(
            f"- Stem instrumental : `{separation.instrumental_path}` "
            f"(source : {separation.instrumental_source or '—'})"
        )
    if alignment_json_path is not None:
        lines.append(f"- Export d'alignement JSON : `{alignment_json_path}`")
    if aligned_lrc_path is not None:
        lines.append(f"- LRC enrichi aligné : `{aligned_lrc_path}`")
    if getattr(separation, "stems", None):
        lines.append("- Stems : " + ", ".join(f"`{name}`=`{path}`" for name, path in separation.stems.items()))
    if alignment is not None:
        lines.extend(["", render_alignment_markdown(alignment, alignment_diagnostics)])
    lines.extend(
        [
            "",
            "## Replis, avertissements et limites",
            "",
        ]
    )
    if fallback_lines:
        lines.extend(fallback_lines)
    else:
        lines.append("- Aucun repli de moteur enregistré pour cette exécution.")
    for warning in list(getattr(separation, "warnings", [])) + list(f0_result.warnings):
        lines.append(f"- Avertissement : {warning}")
    lines.extend(
        [
            "- Le `chart.json` reste à relire (notes parasites, silences, paroles) avant tout partage.",
            "- Les vrais backends Demucs/torchcrepe/librosa.pyin, les poids et le GPU ne sont utilisés que s'ils sont installés ; sinon les moteurs déterministes indiqués ci-dessus sont appliqués.",
            "",
        ]
    )
    return "\n".join(lines)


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
        instrumental_stem_path=config.instrumental_stem,
        weights=config.weights,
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
        "engineKind": "real" if f0_result.engine in ("torchcrepe", "librosa.pyin") else "deterministic-reference",
        "fallback": f0_result.engine.endswith("-reference"),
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
    lyrics = None
    lyrics_format = None
    if config.lyrics is not None:
        lyrics, lyrics_format = parse_lyrics_file(config.lyrics)
    alignment = None
    alignment_diagnostics = None
    if lyrics is not None and config.alignment_enabled:
        alignment_options = AlignmentOptions(
            language=config.lyrics_language,
            line_tolerance_seconds=config.alignment_tolerance_ms / 1000.0,
            max_melisma_gap_seconds=config.alignment_max_melisma_gap_ms / 1000.0,
            short_note_share_seconds=config.alignment_short_note_share_ms / 1000.0,
            min_note_confidence=config.alignment_min_note_confidence,
        )
        alignment_result = align_with_backend(
            lyrics,
            quantized.notes,
            duration=info.duration,
            options=alignment_options,
            backend_name=config.alignment_backend,
            model_path=config.alignment_model,
            device=config.alignment_device,
            audio_path=config.audio,
            logger=logger,
        )
        alignment = alignment_result.alignment
        alignment_diagnostics = alignment_result.diagnostics
        logger.info(
            "Alignement syllabique : %d ligne(s), %d syllabe(s), %d mélisme(s), moteur=%s",
            len(alignment["lines"]),
            alignment_diagnostics.get("syllableCount", 0),
            alignment_diagnostics.get("melismaCount", 0),
            alignment.get("engine"),
        )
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
        alignment=alignment,
    )
    chart_path = config.out / "chart.json"
    write_chart_json(chart_path, chart)
    alignment_json_path = None
    aligned_lrc_path = None
    if alignment is not None:
        alignment_json_path = config.out / "alignment.json"
        aligned_lrc_path = config.out / "lyrics-aligned.lrc"
        write_alignment_export(alignment_json_path, alignment)
        write_aligned_lrc(
            aligned_lrc_path,
            alignment,
            title=chart.get("title"),
            artist=chart.get("artist"),
        )
    summary_path = config.out / "summary.json"
    summary = dict(quantized.summary)
    alignment_summary = summarize_alignment(alignment) if alignment is not None else None
    summary.update(
        {
            "chart": str(chart_path),
            "f0Csv": str(f0_path),
            "backend": f0_result.backend,
            "engine": f0_result.engine,
            "separationEngine": separation.engine,
            "instrumentalPath": str(separation.instrumental_path) if separation.instrumental_path else None,
            "instrumentalSource": separation.instrumental_source,
            "defaultsVersion": defaults_version,
            "lyricsLines": len(lyrics) if lyrics is not None else 0,
            "lyricsFormat": lyrics_format,
            "alignmentEnabled": bool(alignment is not None),
            "alignmentJson": str(alignment_json_path) if alignment_json_path else None,
            "alignedLrc": str(aligned_lrc_path) if aligned_lrc_path else None,
            "alignment": (
                {
                    "engine": alignment.get("engine"),
                    "backend": alignment.get("backend"),
                    "fallback": bool(alignment.get("fallback")),
                    "fallbackReason": alignment.get("fallbackReason"),
                    "summary": alignment_summary,
                    "assignedNotes": alignment_diagnostics.get("assignedNotes", 0),
                    "unassignedNotes": alignment_diagnostics.get("noteIndicesUnassigned", []),
                    "warnings": alignment_diagnostics.get("warnings", []),
                }
                if alignment is not None and alignment_diagnostics is not None
                else None
            ),
        }
    )
    write_json(summary_path, summary)
    report_path = config.out / "report.md"
    manifest_path = config.out / "manifest.json"
    report_text = render_run_report(
        config=config,
        info=info,
        audio_sha256=audio_sha256,
        separation=separation,
        f0_result=f0_result,
        f0_details=f0_details,
        quantized=quantized,
        chart_path=chart_path,
        f0_path=f0_path,
        summary_path=summary_path,
        manifest_path=manifest_path,
        report_path=report_path,
        alignment=alignment,
        alignment_diagnostics=alignment_diagnostics,
        alignment_json_path=alignment_json_path,
        aligned_lrc_path=aligned_lrc_path,
    )
    report_path.write_text(report_text, encoding="utf-8")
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
            "f0Csv": str(f0_path),
            "summary": str(summary_path),
            "report": str(report_path),
            "manifest": str(manifest_path),
            "notesCount": len(quantized.notes),
            "pitchCurveIncluded": quantized.pitch_curve is not None,
            "alignmentEnabled": alignment is not None,
            "alignmentEngine": alignment.get("engine") if alignment is not None else None,
            "alignmentBackend": alignment.get("backend") if alignment is not None else None,
            "alignmentFallback": bool(alignment.get("fallback")) if alignment is not None else False,
            "alignmentJson": str(alignment_json_path) if alignment_json_path else None,
            "alignedLrc": str(aligned_lrc_path) if aligned_lrc_path else None,
            "validatedBy": "karascope-chart/validation-schema-1",
        },
    }
    outputs = [
        {"path": str(separation.stem_path), "kind": "voice-stem"},
        *(
            [{"path": str(separation.instrumental_path), "kind": "instrumental-stem"}]
            if separation.instrumental_path is not None
            and str(separation.instrumental_path) != str(separation.stem_path)
            else []
        ),
        {"path": str(f0_path), "kind": "f0-csv"},
        {"path": str(chart_path), "kind": "chart-json"},
        {"path": str(summary_path), "kind": "summary-json"},
        {"path": str(report_path), "kind": "report-markdown"},
        {"path": str(manifest_path), "kind": "manifest-json"},
    ]
    if alignment_json_path is not None:
        outputs.append({"path": str(alignment_json_path), "kind": "alignment-json"})
    if aligned_lrc_path is not None:
        outputs.append({"path": str(aligned_lrc_path), "kind": "aligned-lrc"})
    for stem_name, stem_file in getattr(separation, "stems", {}).items():
        if str(stem_file) != str(separation.stem_path):
            outputs.append({"path": str(stem_file), "kind": f"stem-{stem_name}"})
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
            "alignment": summary.get("alignment"),
            "summary": summary_line,
        },
    )
    write_json(manifest_path, manifest)
    logger.info("Rapport écrit dans %s ; manifeste écrit dans %s", report_path, manifest_path)
    return 0


def run_separate(config: ExtractionConfig, logger: Any) -> int:
    """Commande ``separate`` : produit seulement voix + instrumental à importer."""

    validate_config(config)
    info = inspect_wav(config.audio)
    audio_sha256 = sha256_file(config.audio)
    ensure_output_dir(config)
    logger.info(
        "Séparation seule : %s (%.3f s, %d Hz) ; sortie : %s",
        config.audio,
        info.duration,
        info.sample_rate,
        config.out,
    )
    if config.purge_cache:
        purge_cache(config.cache_dir, logger=logger)
    progress = Progress(total=1, logger=logger)
    progress.step(1, "Séparation voix + instrumental")
    separation = separate_voice(
        config.audio,
        mode=config.separation,
        model=config.model,
        device=config.device,
        stem_path=config.stem,
        instrumental_stem_path=config.instrumental_stem,
        weights=config.weights,
        cache_dir=config.cache_dir,
        use_cache=config.use_cache,
        segment_seconds=config.segment_seconds,
        output_dir=config.out,
        progress=progress,
        logger=logger,
    )
    instrumental = separation.instrumental_path
    if instrumental is not None and str(instrumental) == str(separation.stem_path):
        # Mode none : copie l'audio source comme instrumental nominal si besoin.
        instrumental = None
    report = {
        "schemaVersion": 1,
        "tool": TOOL_NAME,
        "version": __version__,
        "command": config.command,
        "input": {
            "audio": str(config.audio),
            "sha256": audio_sha256,
            "duration": round(info.duration, 6),
        },
        "separation": result_to_dict(separation),
        "stems": {
            "vocals": str(separation.stem_path),
            "instrumental": str(instrumental) if instrumental is not None else None,
        },
        "import": {
            "vocalFile": str(separation.stem_path),
            "instrumentalFile": str(instrumental) if instrumental is not None else str(config.audio),
            "mode": (
                "real-demucs"
                if separation.engine == "demucs"
                else "fallback"
                if separation.fallback
                else separation.engine
            ),
            "fallback": separation.fallback,
            "fallbackReason": separation.fallback_reason,
            "instrumentalSource": separation.instrumental_source,
        },
    }
    manifest_path = config.out / "manifest.json"
    write_json(manifest_path, report)
    print(
        f"Stems produits : voix={separation.stem_path} instrumental={instrumental or config.audio} "
        f"(moteur {separation.engine}, repli={separation.fallback})",
        flush=True,
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    try:
        config = parse_args(argv)
    except SystemExit as exc:  # argparse gère --help, --version et les options inconnues
        return int(exc.code) if isinstance(exc.code, int) else 2
    logger = None
    try:
        logger = configure_logging(verbose=config.verbose, log_file=config.log_file)
        if config.command == "separate":
            return run_separate(config, logger)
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
