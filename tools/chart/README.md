# tools/chart — extraction automatique de mélodie (hors application web)

Chaîne **CLI Python locale et optionnelle** qui transforme un enregistrement autorisé en stem voix,
courbe F0 et partition `chart.json` validée par Karascope. Elle vit dans `tools/chart/` et n’est
**jamais** importée ni embarquée dans le bundle de l’application web.

## Installation et lancement

Le socle ne dépend que de la bibliothèque standard Python (≥ 3.11), pour fonctionner hors ligne
sans GPU :

```bash
# Avec uv (déclaré dans le pyproject.toml racine) :
uv run extract --help

# Lanceur de secours sans installation :
python3 tools/chart/extract.py --help
```

Dépendances optionnelles lourdes, à installer explicitement uniquement si vous voulez les vrais
moteurs (`uv sync --extra demucs --extra crepe --extra pyin`) : `demucs`, `torch`, `torchaudio`,
`torchcrepe`, `librosa`, `numpy`. Elles ne sont pas requises par les tests ni par les backends
déterministes intégrés.

## Commandes principales

```bash
python3 tools/chart/extract.py audio.wav --out sortie
python3 tools/chart/extract.py audio.wav --out sortie --lyrics paroles.lrc --backend pyin
python3 tools/chart/extract.py audio.wav --out sortie --separation provided --stem voix.wav
```

Voir `--help` pour toutes les options (backend F0, séparation, CPU/GPU, cache, bornes F0, seuils de
quantification, courbe brute).

## Tests

```bash
python3 tools/chart/run_tests.py
```

## Séparation des stems (#53)

Modes disponibles :

- `--separation auto` (défaut) : utilise Demucs s'il est importable, sinon un **backend simulé
  déterministe** (filtrage passe-haut en flux, explicitement journalisé comme non neuronal).
- `--separation demucs` : exige Demucs installé (`uv sync --extra demucs`) ; échoue avec un
  message clair sinon. Modèle `htdemucs` uniquement, stem `vocals`.
- `--separation simulated` : backend simulé, utile hors ligne et pour les tests.
- `--separation provided --stem voix.wav` : utilise un stem voix déjà séparé.
- `--separation none` : traite l'audio d'origine sans séparation.

Le cache des stems est configurable (`--cache-dir`, défaut `~/.cache/karascope-chart`), désactivable
(`--no-cache`) et purgeable (`--purge-cache`). La clé SHA-256 combine l'empreinte du fichier audio
et les options de séparation (moteur, modèle, périphérique demandé, taille de segment) : toute
modification invalide donc le cache. Les fichiers longs sont lus et écrits par segments
(`--segment-seconds`, défaut 10 s) avec progression numérotée, sans charger tout l'audio en mémoire.

`--device gpu` utilise le GPU si PyTorch en détecte un ; sinon la CLI affiche un avertissement
« repli sur le CPU » et continue sans crash. Un stem voix silencieux ou négligeable (RMS sous
`0,004`) produit une erreur explicite invitant à essayer un autre enregistrement.

### Licences Demucs et poids (vérifiées le 2026-12-24)

- **Code Demucs** (`facebookresearch/demucs`) : licence **MIT** (fichier `LICENSE` du dépôt et
  métadonnées PyPI relues le 24/12/2026, copyright Meta Platforms, Inc. and affiliates).
- **Poids pré-entraînés `htdemucs`** : le dépôt ne contient **aucun fichier de licence séparé pour
  les poids** ; ils sont distribués par Meta hors dépôt (téléchargement par Demucs). **Avant toute
  distribution ou redistribution des poids ou de stems dérivés, vérifiez les conditions applicables
  auprès de Meta/du dépôt Demucs** ; ne considérez pas la licence MIT du code comme couvrant
  implicitement les poids sans confirmation.
- Aucun modèle n'est téléchargé par cette CLI sans action explicite de l'utilisateur et aucun
  modèle, poids ou dépendance Demucs n'entre dans le bundle web Karascope.

Les tests utilisent uniquement le backend simulé : le vrai Demucs, le téléchargement des poids et
un GPU réel ne sont pas disponibles dans cet environnement de validation.

## Extraction F0 : CREPE, pYIN et courbe de confiance (#54)

`--backend crepe` ou `--backend pyin` choisit le backend ; `auto` prend un moteur réel s'il est
installé, sinon le repli déterministe. Chaque exécution écrit `f0.csv` avec l'en-tête
`t,hz,confiance` (tri par temps croissant, valeur `hz = 0` pour les trames non voisées, aucune
valeur NaN/Inf) et un pas par défaut de 10 ms (`--hop-ms`), bornes `fmin`/`fmax` 65–1 200 Hz par
défaut.

- **`crepe`** : adaptateur `torchcrepe` si PyTorch et torchcrepe sont installés (poids à
  télécharger séparément) ; sinon moteur intégré `crepe-reference` (pic spectral Hann interpolé,
  confiance par concentration spectrale), clairement journalisé comme non neuronal.
- **`pyin`** : adaptateur `librosa.pyin` (probabilités de voisement → confiance `[0, 1]`) si
  librosa est installé ; sinon moteur intégré `pyin-reference` (autocorrélation FFT + CMNPD/CMNDF,
  confiance `1 − minimum`).
- Le rapport comparatif versionné est dans
  [`docs/extraction-f0-backends.md`](../../docs/extraction-f0-backends.md), régénérable avec
  `python3 tools/chart/compare_f0.py --markdown docs/extraction-f0-backends.md`.

### Licences CREPE, torchcrepe et pYIN (vérifiées le 2026-12-24)

- **CREPE** (`marl/crepe`) : **MIT**, copyright Jong Wook Kim (2018) ; textes de licence et chaîne
  de provenance des poids ONNX détaillés dans `docs/research/crepe-wasm-onnx.md` (#23).
- **torchcrepe** (`maxrmorrison/torchcrepe`) : **MIT**, copyright Max Morrison (2020), fichier
  `LICENSE` relu.
- **librosa / pYIN** : bibliothèque **ISC** (fichier `LICENSE.md` relu le 24/12/2026, équipe
  librosa) ; implémentation pYIN d'origine : Mauch & Dixon (2014).
- Les poids CREPE redistribués doivent conserver les mentions MIT ; vérifiez toute variante de
  poids avant distribution.

**Non vérifié dans cet environnement** : vrais torchcrepe et librosa.pyin installés, exactitude
sur voix réelle, téléchargement des poids et GPU réel.
