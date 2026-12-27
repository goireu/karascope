from __future__ import annotations

import re
import unittest
from pathlib import Path

from support import TOOLS_DIR

REPO_ROOT = TOOLS_DIR.parents[1]


class DocumentationTests(unittest.TestCase):
    def test_creating_charts_guide_covers_required_sections(self) -> None:
        path = REPO_ROOT / "docs" / "creating-charts.md"
        self.assertTrue(path.is_file())
        text = path.read_text(encoding="utf-8")
        lowered = text.lower()
        # Sources : au moins trois lignes de sources avec avantages et limites.
        self.assertIn("sources possibles", lowered)
        self.assertIn("enregistrement personnel a cappella", lowered)
        self.assertIn("instrumental ou karaoké", lowered)
        self.assertIn("sous-titres", lowered)
        self.assertIn("génération automatique", lowered)
        self.assertIn("avantages", lowered)
        self.assertIn("limites", lowered)
        # Droits explicites.
        self.assertIn("ne diffusez, ne partagez et ne publiez pas d’audio protégé sans autorisation", lowered)
        self.assertIn("paroles protégées", lowered)
        self.assertIn("pas un avis juridique", lowered)
        # Tutoriel CLI et validation dans l'application.
        self.assertIn("tools/chart/extract.py", text)
        self.assertIn("melodie-trois-notes.wav", text)
        self.assertIn("validateChart", text)
        self.assertIn("Résumé : 3 note(s)", text)
        # Checklist : durée, notes manquantes/parasites, silences, paroles, écoute finale.
        for keyword in ("**durée**", "notes manquantes ou parasites", "**silences**", "**paroles**", "**écoute finale**"):
            self.assertIn(keyword, lowered)
        # Retouches sans casser le schéma.
        self.assertIn("ne pas ajouter de clés inconnues", lowered)
        self.assertIn("schemaVersion", text)
        self.assertIn("docs/chart-format.md", text)
        # Limites et seuils issus du rapport #56.
        self.assertIn("docs/extraction-validation.md", text)
        for keyword in ("voix mixée", "chœurs", "fausses notes", "instruments graves", "0,85"):
            self.assertIn(keyword, lowered)

    def test_auto_chart_guide_covers_sections_commands_licenses_rights_and_paths(self) -> None:
        path = REPO_ROOT / "docs" / "auto-chart.md"
        self.assertTrue(path.is_file())
        text = path.read_text(encoding="utf-8")
        lowered = text.lower()
        for section in (
            "## 1. Prérequis",
            "## 2. Installation optionnelle (sans casser le mode stdlib)",
            "## 3. Lancer la commande `auto-chart`",
            "## 4. Matériel, poids et licences",
            "## 5. Fichiers produits et manifeste",
            "## 6. Tutoriel exécuté : de l’audio à l’import dans Karascope",
            "## 7. Qualité attendue et seuils",
            "## 8. Erreurs fréquentes et dépannage",
            "## 9. Limites manuelles et critères non vérifiables ici",
        ):
            self.assertIn(section, text)
        for command in (
            "python3 tools/chart/extract.py auto-chart",
            "python3 tools/chart/extract.py --help",
            "uv sync --extra demucs",
            "uv sync --extra crepe --extra pyin",
            "uv sync --extra all",
            "python3 tools/chart/evaluate_auto_chart.py",
            "--hop-ms 25",
            "--separation auto",
            "--separation demucs",
            "--separation provided --stem voix.wav",
            "--device auto/cpu/gpu/mps",
            "--lyrics paroles.lrc",
            "--include-pitch-curve",
            "--dry-run",
            "--version",
            "--help",
        ):
            self.assertIn(command, text)
        for filename in (
            "chart.json",
            "f0.csv",
            "summary.json",
            "report.md",
            "manifest.json",
        ):
            self.assertIn(filename, text)
        for keyword in (
            "validateChart",
            "Import",
            "local-first",
            "Demucs",
            "MIT",
            "torchcrepe",
            "librosa",
            "ISC",
            "poids pré-entraînés",
            "vérifiez les conditions applicables",
            "droits sur les audios et paroles",
            "paroles",
            "pas un avis juridique",
            "melodie-trois-notes.wav",
            "sortie/trois-notes-auto",
            "Résumé : 3 note(s), durée 3.000 s ; résolution 25 ms",
            "0.8375",
            "0.9909",
            "25 ms",
            "CPU",
            "GPU",
            "MPS",
            "hors ligne",
            "non vérifi",
        ):
            haystack = text if any(char.isupper() for char in keyword) else lowered
            self.assertIn(keyword, haystack)
        # Les liens relatifs du guide pointent vers des fichiers existants.
        for target in re.findall(r"\[[^\]]+\]\(([^)]+)\)", text):
            if target.startswith(("http://", "https://", "#")):
                continue
            relative = target.split("#", 1)[0]
            resolved = (path.parent / relative).resolve()
            self.assertTrue(resolved.exists(), f"lien documentaire cassé : {target}")

    def test_auto_chart_guide_is_linked_and_changelog_is_updated(self) -> None:
        root_readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
        tool_readme = (TOOLS_DIR / "README.md").read_text(encoding="utf-8")
        creating = (REPO_ROOT / "docs" / "creating-charts.md").read_text(encoding="utf-8")
        changelog = (REPO_ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
        corpus_readme = (TOOLS_DIR / "corpus" / "README.md").read_text(encoding="utf-8")
        self.assertIn("docs/auto-chart.md", root_readme)
        self.assertIn("docs/auto-chart-validation.md", root_readme)
        self.assertIn("docs/auto-chart.md", tool_readme)
        self.assertIn("docs/auto-chart-validation.md", tool_readme)
        self.assertIn("auto-chart.md", creating)
        self.assertIn("docs/auto-chart-validation.md", creating)
        self.assertIn("auto-chart", changelog)
        self.assertIn("docs/auto-chart-validation.md", changelog)
        self.assertIn("10 extraits", corpus_readme)
        for entry in ("chant-notes-tenues", "chant-notes-repetees", "chant-glissando"):
            self.assertIn(entry, corpus_readme)
        # Le tutoriel du guide de création reste cohérent avec la résolution 25 ms.
        self.assertIn("Résumé : 3 note(s), durée 3.000 s ; résolution 25 ms", creating)
        self.assertIn("0.8375", creating)
        self.assertNotIn("pas de 10 ms", creating)
        self.assertNotIn("fusion trou <= 80 ms", creating)
        self.assertNotIn("pas par défaut de 10 ms", tool_readme)


    def test_lyrics_alignment_guide_validation_report_and_import_are_documented(self) -> None:
        guide_path = REPO_ROOT / "docs" / "lyrics-alignment.md"
        validation_path = REPO_ROOT / "docs" / "lyrics-alignment-validation.md"
        self.assertTrue(guide_path.is_file())
        self.assertTrue(validation_path.is_file())
        guide = guide_path.read_text(encoding="utf-8")
        validation = validation_path.read_text(encoding="utf-8")
        for section in (
            "## 1. Syllabisation multilingue déterministe",
            "## 2. Alignement déterministe syllabes ↔ notes",
            "## 3. Backend IA local optionnel et repli (#76)",
            "## 4. Mélismes, exports et relecture (#77)",
            "## 5. Validation reproductible, corpus et import dans l’application (#78)",
        ):
            self.assertIn(section, guide)
        for keyword in (
            "python3 tools/chart/evaluate_alignment.py",
            "docs/lyrics-alignment-validation.json",
            "docs/lyrics-alignment-validation.md",
            "tools/chart/corpus/alignment/",
            "11 cas synthétiques",
            "SHA-256",
            "précision, rappel et F1",
            "11 / 11 cas",
            "38 / 38 paires",
            "4 / 4 mélismes",
            "0,000 ms",
            "validateChart",
            "loadSessionSong",
            "Import",
            "session-alignment-summary",
            "lyrics-aligned.lrc",
            "Non vérifié",
            "voix chantée réelle",
            "modèle IA local",
            "GPU CUDA/MPS",
        ):
            haystack = guide if any(char.isupper() for char in keyword) else guide.lower()
            self.assertIn(keyword, haystack)
        for section in (
            "## Environnement et honnêteté de mesure",
            "## Méthode et métriques",
            "## Corpus",
            "## Seuils et interprétation",
            "## Résultats par cas",
            "## Agrégats",
            "## Limites explicites",
            "## Ce qui reste non vérifié",
            "## Relancer l’évaluation",
        ):
            self.assertIn(section, validation)
        for keyword in (
            "11 / 11 cas exacts",
            "fr-melisme-cinq-notes",
            "ja-sakura-hiragana",
            "aucun réseau",
            "0.000",
            "python3 tools/chart/evaluate_alignment.py",
        ):
            self.assertIn(keyword, validation)
        for document in (guide_path, validation_path):
            text = document.read_text(encoding="utf-8")
            for target in re.findall(r"\[[^\]]+\]\(([^)]+)\)", text):
                if target.startswith(("http://", "https://", "#")):
                    continue
                relative = target.split("#", 1)[0]
                resolved = (document.parent / relative).resolve()
                self.assertTrue(
                    resolved.exists(),
                    f"lien documentaire cassé dans {document.name} : {target}",
                )
        root_readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
        tool_readme = (TOOLS_DIR / "README.md").read_text(encoding="utf-8")
        corpus_readme = (TOOLS_DIR / "corpus" / "README.md").read_text(encoding="utf-8")
        changelog = (REPO_ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
        auto_chart = (REPO_ROOT / "docs" / "auto-chart.md").read_text(encoding="utf-8")
        for text in (root_readme, tool_readme, corpus_readme, changelog):
            self.assertIn("docs/lyrics-alignment-validation.md", text)
        for text in (root_readme, tool_readme, changelog):
            self.assertIn("docs/lyrics-alignment.md", text)
        self.assertIn("corpus/alignment/", tool_readme)
        self.assertIn("alignment/manifest.json", corpus_readme)
        self.assertIn("docs/alignment-backends.md", root_readme)
        self.assertIn("docs/alignment-backends.md", tool_readme)
        self.assertIn("lyrics-alignment-validation.md", auto_chart)
        for keyword in ("#72 à #78", "11 cas", "SHA-256", "143 tests"):
            self.assertIn(keyword, changelog)
        self.assertIn("11 cas", root_readme)
        self.assertIn("corpus/alignment", root_readme)

    def test_readme_and_tool_readme_document_licenses_and_limits(self) -> None:
        tool_readme = (TOOLS_DIR / "README.md").read_text(encoding="utf-8")
        self.assertIn("Demucs", tool_readme)
        self.assertIn("vérifi", tool_readme.lower())
        self.assertIn("CREPE", tool_readme)
        self.assertIn("librosa", tool_readme)
        self.assertIn("ISC", tool_readme)
        root_readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn("tools/chart", root_readme)
        self.assertIn("docs/creating-charts.md", root_readme)
        self.assertIn("docs/extraction-validation.md", root_readme)
        self.assertIn("docs/auto-chart.md", root_readme)
        self.assertIn("docs/auto-chart-validation.md", root_readme)


if __name__ == "__main__":
    unittest.main()
