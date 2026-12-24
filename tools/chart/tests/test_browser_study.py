from __future__ import annotations

import json
import unittest
from pathlib import Path

from support import TOOLS_DIR

REPO_ROOT = TOOLS_DIR.parents[1]


class BrowserStudyTests(unittest.TestCase):
    def test_study_report_covers_required_criteria(self) -> None:
        path = REPO_ROOT / "docs" / "research" / "browser-melody-extraction.md"
        self.assertTrue(path.is_file())
        text = path.read_text(encoding="utf-8")
        lowered = text.lower()
        # Au moins deux architectures et dépendances.
        self.assertIn("architecture a", lowered)
        self.assertIn("architecture b", lowered)
        self.assertIn("architecture c", lowered)
        self.assertIn("onnxruntime-web", lowered)
        self.assertIn("dépendances", lowered)
        # Tailles, temps de chargement et d'analyse par minute avec source.
        for expected in ("16,86 mo", "3,85 mo", "103,9 mo", "30,5 s/min", "542 s/min", "source"):
            self.assertIn(expected, lowered)
        self.assertIn("mesures #23", lowered)
        self.assertIn("estim", lowered)
        # Comparaison CLI sur extrait de référence.
        self.assertIn("au clair de la lune", lowered)
        self.assertIn("3,72 s", lowered)
        self.assertIn("6,34 s", lowered)
        self.assertIn("4,96 s/min", lowered)
        # Mémoire, compatibilité et mobile.
        for keyword in ("mémoire", "compatibilité", "mobile", "webgpu", "safari", "firefox"):
            self.assertIn(keyword, lowered)
        # Recommandation explicite go/no-go avec conditions et risques.
        self.assertIn("**no-go**", lowered)
        self.assertIn("conditions", lowered)
        self.assertIn("risques", lowered)
        # Aucun code expérimental dans l'application/bundle.
        self.assertIn("aucun code expérimental", lowered)
        self.assertIn("verify:release", lowered)

    def test_no_experimental_dependency_in_package_json(self) -> None:
        package = json.loads((REPO_ROOT / "package.json").read_text(encoding="utf-8"))
        dependencies = package.get("dependencies", {})
        dev_dependencies = package.get("devDependencies", {})
        self.assertNotIn("onnxruntime-web", dependencies)
        self.assertNotIn("onnxruntime-web", dev_dependencies)
        self.assertNotIn("onnxruntime-node", dependencies)
        lock = (REPO_ROOT / "package-lock.json").read_text(encoding="utf-8")
        self.assertNotIn("onnxruntime-web", lock)
        self.assertFalse(any((REPO_ROOT / "public").rglob("*.onnx")))
        self.assertFalse(any((REPO_ROOT / "src").rglob("*.onnx")))

    def test_readmes_link_study(self) -> None:
        readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn("docs/research/browser-melody-extraction.md", readme)
        tool_readme = (TOOLS_DIR / "README.md").read_text(encoding="utf-8")
        self.assertIn("browser-melody-extraction.md", tool_readme)


if __name__ == "__main__":
    unittest.main()
