"""Configuration validée de la CLI d'extraction."""

from __future__ import annotations

import argparse
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path

from . import TOOL_NAME, __version__
from .errors import ConfigError
from .alignment_backend import ALIGNMENT_BACKENDS, ALIGNMENT_DEVICES
from .syllabify import SUPPORTED_LANGUAGES

BACKENDS = ("auto", "crepe", "pyin")
SEPARATIONS = ("auto", "demucs", "simulated", "provided", "none")
COMMANDS = ("auto-chart", "separate")
DEVICES = ("auto", "cpu", "gpu", "mps")
MODELS = ("htdemucs",)

DEFAULT_CACHE_DIR = Path(
    os.environ.get("XDG_CACHE_HOME", str(Path.home() / ".cache"))
) / "karascope-chart"


class FrenchArgumentParser(argparse.ArgumentParser):
    """ArgumentParser avec messages d'erreur français tout en gardant les codes standards."""

    def error(self, message: str) -> None:  # type: ignore[override]
        translated = (
            message.replace("the following arguments are required", "arguments obligatoires manquants")
            .replace("unrecognized arguments", "option inconnue")
            .replace("invalid choice", "choix invalide (invalid choice)")
            .replace("expected one argument", "une valeur est attendue")
        )
        self.print_usage(sys.stderr)
        self.exit(2, f"{self.prog}: erreur : {translated}\n")


@dataclass
class ExtractionConfig:
    audio: Path
    out: Path
    command: str = "auto-chart"
    lyrics: Path | None = None
    lyrics_language: str = "auto"
    alignment_enabled: bool = True
    alignment_tolerance_ms: float = 150.0
    alignment_max_melisma_gap_ms: float = 200.0
    alignment_short_note_share_ms: float = 250.0
    alignment_min_note_confidence: float = 0.05
    alignment_backend: str = "deterministic"
    alignment_model: Path | None = None
    alignment_device: str = "auto"
    title: str | None = None
    artist: str | None = None
    credits: str | None = None
    song_id: str | None = None
    backend: str = "auto"
    separation: str = "auto"
    model: str = "htdemucs"
    device: str = "auto"
    stem: Path | None = None
    # Poids Demucs locaux explicites (fichier .th ou dossier) ; aucun téléchargement automatique.
    weights: Path | None = None
    # Stem instrumental fourni avec --separation provided (optionnel).
    instrumental_stem: Path | None = None
    cache_dir: Path = field(default_factory=lambda: DEFAULT_CACHE_DIR)
    use_cache: bool = True
    purge_cache: bool = False
    fmin: float = 65.0
    fmax: float = 1200.0
    hop_ms: float = 25.0
    min_voicing: float = 0.5
    min_duration_ms: float = 80.0
    median_filter_ms: float = 50.0
    bridge_gap_ms: float = 50.0
    grid_ms: float = 0.0
    hysteresis_cents: float = 15.0
    include_pitch_curve: bool = False
    dry_run: bool = False
    log_file: Path | None = None
    verbose: bool = False
    segment_seconds: float = 10.0
    offline: bool = True


def build_parser(mode: str | None = None) -> argparse.ArgumentParser:
    parser = FrenchArgumentParser(
        prog=f"extract {mode}" if mode in COMMANDS else "extract",
        description=(
            "Commande auto-chart : isole la voix (Demucs réel optionnel ou repli simulé explicite), "
            "extrait la courbe F0 fine (25 ms par défaut), segmente les notes et produit chart.json, "
            "f0.csv, summary.json, report.md et manifest.json, localement, sans compte ni service "
            "externe. Le mode direct sans le mot-clé auto-chart reste équivalent. L'outil vit dans "
            "tools/chart et n'est jamais embarqué dans l'application web Karascope."
        ),
        epilog=(
            "Exemples :\n"
            "  python3 tools/chart/extract.py auto-chart audio.wav --out sortie\n"
            "  uv run extract auto-chart audio.wav --out sortie --title \"Ma chanson\" --artist \"Moi\"\n"
            "  python3 tools/chart/extract.py auto-chart audio.wav --out sortie --lyrics paroles.lrc\n"
            "  python3 tools/chart/extract.py audio.wav --out sortie --lyrics paroles.lrc\n"
            "  python3 tools/chart/extract.py voix.wav --out sortie --backend pyin --device cpu\n"
            "  python3 tools/chart/extract.py audio.wav --out sortie --separation provided --stem voix.wav\n"
            "  python3 tools/chart/extract.py separate audio.wav --out sortie --separation simulated\n"
            "  python3 tools/chart/extract.py audio.wav --out sortie --separation demucs --weights poids/htdemucs.th\n"
            "\nCodes de sortie : 0 succès, 1 erreur de traitement/entrée, 2 option invalide."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        add_help=True,
    )
    parser.add_argument("audio", type=Path, help="fichier audio d'entrée (WAV PCM en mode hors-ligne)")
    parser.add_argument("--out", required=True, type=Path, help="dossier de sortie (créé si besoin)")
    parser.add_argument(
        "--auto-chart",
        action="store_true",
        help="alias explicite de la commande auto-chart (le pipeline complet est déjà le comportement par défaut)",
    )
    parser.add_argument("--lyrics", type=Path, default=None, help="fichier LRC ou SRT optionnel (lignes horodatées)")
    parser.add_argument(
        "--language",
        choices=SUPPORTED_LANGUAGES,
        default="auto",
        help="langue de syllabisation des paroles (auto, fr, en, es, it, ja, zh, ar ; défaut : auto)",
    )
    parser.add_argument(
        "--no-alignment",
        dest="alignment_enabled",
        action="store_false",
        help="désactive l'alignement syllabique même si --lyrics est fourni",
    )
    parser.add_argument(
        "--alignment",
        dest="alignment_enabled",
        action="store_true",
        help="active l'alignement syllabique quand --lyrics est fourni (comportement par défaut)",
    )
    parser.add_argument(
        "--alignment-tolerance-ms",
        type=float,
        default=150.0,
        help="tolérance autour des fenêtres de lignes LRC/SRT en ms, 0 à 1000 (défaut : 150)",
    )
    parser.add_argument(
        "--alignment-max-melisma-gap-ms",
        type=float,
        default=200.0,
        help="coupure de silence maximale à l'intérieur d'un mélisme en ms (défaut : 200)",
    )
    parser.add_argument(
        "--alignment-short-note-share-ms",
        type=float,
        default=250.0,
        help="durée maximale d'une note partageable entre syllabes consécutives en ms (défaut : 250)",
    )
    parser.add_argument(
        "--alignment-min-note-confidence",
        type=float,
        default=0.05,
        help="confiance minimale d'une note pour l'alignement, 0 à 1 (défaut : 0.05)",
    )
    parser.add_argument(
        "--alignment-backend",
        choices=ALIGNMENT_BACKENDS,
        default="deterministic",
        help="backend d'alignement : deterministic (défaut) ou local-ai (modèle local explicite, repli auto)",
    )
    parser.add_argument(
        "--alignment-model",
        type=Path,
        default=None,
        help="chemin explicite d'un modèle IA local déjà installé (local-ai uniquement ; aucun téléchargement)",
    )
    parser.add_argument(
        "--alignment-device",
        choices=ALIGNMENT_DEVICES,
        default="auto",
        help="périphérique du backend IA local : auto, cpu, gpu ou mps (défaut : auto)",
    )
    parser.add_argument("--title", default=None, help="titre de la partition (défaut : nom du fichier)")
    parser.add_argument("--artist", default=None, help="artiste de la partition")
    parser.add_argument("--credits", default=None, help="crédits/droits inscrits dans la partition")
    parser.add_argument("--id", dest="song_id", default=None, help="identifiant de partition (défaut : dérivé du nom)")
    parser.add_argument("--backend", choices=BACKENDS, default="auto", help="backend F0 (auto, crepe ou pyin)")
    parser.add_argument(
        "--separation",
        choices=SEPARATIONS,
        default="auto",
        help="séparation de la voix (auto, demucs, simulated, provided ou none)",
    )
    parser.add_argument("--model", choices=MODELS, default="htdemucs", help="modèle Demucs (htdemucs uniquement)")
    parser.add_argument("--device", choices=DEVICES, default="auto", help="matériel de calcul (auto, cpu, gpu/cuda ou mps)")
    parser.add_argument("--stem", type=Path, default=None, help="stem voix déjà séparé (implique --separation provided)")
    parser.add_argument(
        "--weights",
        type=Path,
        default=None,
        help="poids Demucs locaux explicites (.th ou dossier ; aucun téléchargement automatique)",
    )
    parser.add_argument(
        "--instrumental-stem",
        type=Path,
        default=None,
        help="stem instrumental déjà séparé (avec --separation provided, optionnel)",
    )
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=DEFAULT_CACHE_DIR,
        help=f"dossier du cache des stems (défaut : {DEFAULT_CACHE_DIR})",
    )
    parser.add_argument("--no-cache", action="store_true", help="désactive la lecture et l'écriture du cache")
    parser.add_argument("--purge-cache", action="store_true", help="purge le cache des stems avant de traiter")
    parser.add_argument("--fmin", type=float, default=65.0, help="fréquence minimale F0 en Hz (défaut : 65)")
    parser.add_argument("--fmax", type=float, default=1200.0, help="fréquence maximale F0 en Hz (défaut : 1200)")
    parser.add_argument("--hop-ms", type=float, default=25.0, help="pas d'analyse F0 en ms, 10 à 100 (défaut : 25)")
    parser.add_argument("--min-voicing", type=float, default=0.5, help="seuil de confiance de voisement [0, 1] (défaut : 0.5)")
    parser.add_argument("--min-duration-ms", type=float, default=80.0, help="durée minimale d'une note en ms (défaut : 80)")
    parser.add_argument(
        "--median-filter-ms",
        type=float,
        default=50.0,
        help="fenêtre du filtre médian anti-vibrato en ms (défaut : 50)",
    )
    parser.add_argument(
        "--bridge-gap-ms",
        type=float,
        default=50.0,
        help="fusion d'un trou court de même hauteur en ms, 0 pour désactiver (défaut : 50)",
    )
    parser.add_argument(
        "--grid-ms",
        type=float,
        default=0.0,
        help="grille de quantification en ms (0 = bornes à mi-trame F0 ; ex. 25 ou 50)",
    )
    parser.add_argument(
        "--hysteresis-cents",
        type=float,
        default=15.0,
        help="hystérésis anti-vibrato autour du demi-ton en cents (défaut : 15)",
    )
    parser.add_argument(
        "--include-pitch-curve",
        action="store_true",
        help="inclure la courbe F0 brute dans chart.json (pitchCurve)",
    )
    parser.add_argument("--segment-seconds", type=float, default=10.0, help="taille des segments de séparation en s (défaut : 10)")
    parser.add_argument("--dry-run", action="store_true", help="valider et écrire seulement le manifeste des étapes prévues")
    parser.add_argument("--log-file", type=Path, default=None, help="journal détaillé supplémentaire dans un fichier")
    parser.add_argument("-v", "--verbose", action="store_true", help="journalisation détaillée")
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__} ({TOOL_NAME})")
    return parser


def parse_args(argv: list[str] | None = None) -> ExtractionConfig:
    raw = list(sys.argv[1:] if argv is None else argv)
    invoked_mode: str | None = None
    if raw and raw[0] in COMMANDS:
        invoked_mode = raw[0]
        raw = raw[1:]
    parser = build_parser(invoked_mode)
    namespace = parser.parse_args(raw)
    separation = namespace.separation
    stem = namespace.stem
    if stem is not None and separation == "auto":
        separation = "provided"
    return ExtractionConfig(
        audio=namespace.audio,
        out=namespace.out,
        command=invoked_mode or "auto-chart",
        lyrics=namespace.lyrics,
        lyrics_language=namespace.language,
        alignment_enabled=namespace.alignment_enabled,
        alignment_tolerance_ms=namespace.alignment_tolerance_ms,
        alignment_max_melisma_gap_ms=namespace.alignment_max_melisma_gap_ms,
        alignment_short_note_share_ms=namespace.alignment_short_note_share_ms,
        alignment_min_note_confidence=namespace.alignment_min_note_confidence,
        alignment_backend=namespace.alignment_backend,
        alignment_model=namespace.alignment_model,
        alignment_device=namespace.alignment_device,
        title=namespace.title,
        artist=namespace.artist,
        credits=namespace.credits,
        song_id=namespace.song_id,
        backend=namespace.backend,
        separation=separation,
        model=namespace.model,
        device=namespace.device,
        stem=stem,
        weights=namespace.weights,
        instrumental_stem=namespace.instrumental_stem,
        cache_dir=namespace.cache_dir,
        use_cache=not namespace.no_cache,
        purge_cache=namespace.purge_cache,
        fmin=namespace.fmin,
        fmax=namespace.fmax,
        hop_ms=namespace.hop_ms,
        min_voicing=namespace.min_voicing,
        min_duration_ms=namespace.min_duration_ms,
        median_filter_ms=namespace.median_filter_ms,
        bridge_gap_ms=namespace.bridge_gap_ms,
        grid_ms=namespace.grid_ms,
        hysteresis_cents=namespace.hysteresis_cents,
        include_pitch_curve=namespace.include_pitch_curve,
        dry_run=namespace.dry_run,
        log_file=namespace.log_file,
        verbose=namespace.verbose,
        segment_seconds=namespace.segment_seconds,
    )


def validate_config(config: ExtractionConfig) -> None:
    """Valide toutes les options et chemins avant tout traitement ou création de dossier."""

    if config.backend not in BACKENDS:
        raise ConfigError(f"Backend F0 inconnu : {config.backend!r} (attendu : {', '.join(BACKENDS)}).")
    if config.separation not in SEPARATIONS:
        raise ConfigError(
            f"Mode de séparation inconnu : {config.separation!r} (attendu : {', '.join(SEPARATIONS)})."
        )
    if config.device not in DEVICES:
        raise ConfigError(f"Périphérique inconnu : {config.device!r} (attendu : {', '.join(DEVICES)}).")
    if config.model not in MODELS:
        raise ConfigError(f"Modèle non pris en charge : {config.model!r} (seul htdemucs est accepté).")
    if not config.audio.exists():
        raise ConfigError(f"Fichier audio introuvable : {config.audio}")
    if not config.audio.is_file():
        raise ConfigError(f"Le chemin audio n'est pas un fichier : {config.audio}")
    if config.lyrics is not None and not config.lyrics.is_file():
        raise ConfigError(f"Fichier de paroles (LRC/SRT) introuvable : {config.lyrics}")
    if config.lyrics_language not in SUPPORTED_LANGUAGES:
        raise ConfigError(
            f"Langue de syllabisation inconnue : {config.lyrics_language!r} "
            f"(attendu : {', '.join(SUPPORTED_LANGUAGES)})."
        )
    if not (0.0 <= config.alignment_tolerance_ms <= 1000.0):
        raise ConfigError(
            f"Tolérance d'alignement invalide ({config.alignment_tolerance_ms} ms) : attendu entre 0 et 1000 ms."
        )
    if not (0.0 <= config.alignment_max_melisma_gap_ms <= 2000.0):
        raise ConfigError(
            f"Coupure de silence de mélisme invalide ({config.alignment_max_melisma_gap_ms} ms) : attendu entre 0 et 2000 ms."
        )
    if not (0.0 <= config.alignment_short_note_share_ms <= 1000.0):
        raise ConfigError(
            f"Seuil de note courte invalide ({config.alignment_short_note_share_ms} ms) : attendu entre 0 et 1000 ms."
        )
    if not (0.0 <= config.alignment_min_note_confidence <= 1.0):
        raise ConfigError(
            f"Confiance minimale de note invalide ({config.alignment_min_note_confidence}) : attendu entre 0 et 1."
        )
    if config.alignment_backend not in ALIGNMENT_BACKENDS:
        raise ConfigError(
            f"Backend d'alignement inconnu : {config.alignment_backend!r} "
            f"(attendu : {', '.join(ALIGNMENT_BACKENDS)})."
        )
    if config.alignment_device not in ALIGNMENT_DEVICES:
        raise ConfigError(
            f"Périphérique d'alignement inconnu : {config.alignment_device!r} "
            f"(attendu : {', '.join(ALIGNMENT_DEVICES)})."
        )
    if config.alignment_model is not None and config.alignment_backend != "local-ai":
        raise ConfigError(
            "--alignment-model n'est accepté qu'avec --alignment-backend local-ai."
        )
    if config.separation == "provided":
        if config.stem is None:
            raise ConfigError("--separation provided exige --stem <fichier.wav>.")
        if not config.stem.is_file():
            raise ConfigError(f"Stem voix introuvable : {config.stem}")
        if config.instrumental_stem is not None and not config.instrumental_stem.is_file():
            raise ConfigError(f"Stem instrumental introuvable : {config.instrumental_stem}")
    elif config.stem is not None and config.separation != "provided":
        raise ConfigError("--stem n'est accepté qu'avec --separation provided.")
    elif config.instrumental_stem is not None and config.separation != "provided":
        raise ConfigError("--instrumental-stem n'est accepté qu'avec --separation provided.")
    if config.weights is not None and config.separation not in ("demucs", "auto"):
        raise ConfigError("--weights n'est accepté qu'avec --separation demucs ou auto.")
    if config.separation == "demucs" and config.weights is None:
        raise ConfigError(
            "--separation demucs exige --weights <fichier de poids local> : aucun téléchargement automatique."
        )
    if config.weights is not None and not config.weights.exists():
        raise ConfigError(
            f"Poids Demucs locaux introuvables : {config.weights} (aucun téléchargement automatique)."
        )
    if config.out.exists() and not config.out.is_dir():
        raise ConfigError(f"Le dossier de sortie est invalide (ce n'est pas un dossier) : {config.out}")
    if config.cache_dir.exists() and not config.cache_dir.is_dir():
        raise ConfigError(f"Le dossier de cache est invalide (ce n'est pas un dossier) : {config.cache_dir}")
    if not (config.fmin > 0 and config.fmax > config.fmin):
        raise ConfigError(
            f"Bornes F0 invalides : fmin={config.fmin} Hz et fmax={config.fmax} Hz ; il faut 0 < fmin < fmax."
        )
    if config.fmax > 8000:
        raise ConfigError(f"Borne fmax trop élevée ({config.fmax} Hz) : 8000 Hz maximum.")
    if not (10.0 <= config.hop_ms <= 100.0):
        raise ConfigError(f"Pas d'analyse invalide ({config.hop_ms} ms) : attendu entre 10 et 100 ms.")
    if not (0.0 <= config.min_voicing <= 1.0):
        raise ConfigError(f"Seuil de voisement invalide ({config.min_voicing}) : attendu entre 0 et 1.")
    if not (10.0 <= config.min_duration_ms <= 2000.0):
        raise ConfigError(
            f"Durée minimale de note invalide ({config.min_duration_ms} ms) : attendu entre 10 et 2000 ms."
        )
    if not (0.0 <= config.median_filter_ms <= 1000.0):
        raise ConfigError(
            f"Fenêtre de filtre médian invalide ({config.median_filter_ms} ms) : attendu entre 0 et 1000 ms."
        )
    if not (0.0 <= config.bridge_gap_ms <= 1000.0):
        raise ConfigError(
            f"Fusion de trou invalide ({config.bridge_gap_ms} ms) : attendu entre 0 et 1000 ms."
        )
    if config.grid_ms != 0.0 and not (5.0 <= config.grid_ms <= 1000.0):
        raise ConfigError(
            f"Grille de quantification invalide ({config.grid_ms} ms) : 0 (désactivée) ou entre 5 et 1000 ms."
        )
    if not (0.0 <= config.hysteresis_cents <= 100.0):
        raise ConfigError(
            f"Hystérésis de hauteur invalide ({config.hysteresis_cents} cents) : attendu entre 0 et 100 cents."
        )
    if not (1.0 <= config.segment_seconds <= 120.0):
        raise ConfigError(
            f"Taille de segment invalide ({config.segment_seconds} s) : attendu entre 1 et 120 s."
        )
    if config.song_id is not None and len(config.song_id.strip()) == 0:
        raise ConfigError("--id ne doit pas être vide.")
    if config.title is not None and len(config.title.strip()) == 0:
        raise ConfigError("--title ne doit pas être vide.")


def ensure_output_dir(config: ExtractionConfig) -> None:
    try:
        config.out.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ConfigError(f"Impossible de créer le dossier de sortie {config.out} : {exc}") from exc
    if not config.out.is_dir():
        raise ConfigError(f"Le dossier de sortie est invalide : {config.out}")
