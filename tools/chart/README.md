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
