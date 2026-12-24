from __future__ import annotations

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


if __name__ == "__main__":
    unittest.main()
