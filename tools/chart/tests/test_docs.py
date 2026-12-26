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
        self.assertIn("fichier midi", lowered)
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
