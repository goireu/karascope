# tools/chart — création automatique de partition (hors application web)

Chaîne **CLI Python locale et optionnelle** qui transforme un enregistrement autorisé en stem voix,
courbe F0 fine, partition `chart.json` validée par Karascope, rapports et manifeste. Elle vit dans
`tools/chart/` et n’est **jamais** importée ni embarquée dans le bundle de l’application web.

Le guide utilisateur complet (installation des extras, matériel, licences, tutoriel exécuté,
import dans Karascope, erreurs et limites) est dans
[`docs/auto-chart.md`](../../docs/auto-chart.md).

## Installation et lancement

Le socle ne dépend que de la bibliothèque standard Python (≥ 3.11), pour fonctionner hors ligne
sans GPU :

```bash
# Avec uv (déclaré dans le pyproject.toml racine) :
uv run extract auto-chart --help

# Lanceur de secours sans installation :
python3 tools/chart/extract.py auto-chart --help
```

Dépendances optionnelles lourdes, à installer explicitement uniquement si vous voulez les vrais
moteurs (`uv sync --extra demucs --extra crepe --extra pyin`) : `demucs`, `torch`, `torchaudio`,
`torchcrepe`, `librosa`, `numpy`. Elles ne sont pas requises par les tests ni par les backends
déterministes intégrés. `uv` est absent de l’environnement de validation local ; les commandes
`uv run` sont documentées mais non exécutées ici.

## Commande `auto-chart` (#69)

```bash
python3 tools/chart/extract.py auto-chart audio.wav --out sortie \
  --title "Ma chanson" --artist "Interprète"
python3 tools/chart/extract.py auto-chart audio.wav --out sortie --lyrics paroles.lrc
python3 tools/chart/extract.py auto-chart mix.wav --out sortie --separation demucs --device auto
python3 tools/chart/extract.py audio.wav --out sortie --separation provided --stem voix.wav
python3 tools/chart/extract.py auto-chart audio.wav --out plan --dry-run
```

La forme `auto-chart` (et l’alias `--auto-chart`) enchaîne sans étape manuelle séparation → F0
fine → quantification → export. La forme historique sans mot-clé reste équivalente. La progression
est numérotée `[1/4]` à `[4/4]` et lisible hors terminal interactif ; `--dry-run`, `--version`,
`--help` et les erreurs françaises de code 2 (options) ou 1 (traitement) sont couverts par tests.

Sorties dans `--out` :

- `chart.json` : schéma 1 validé par le miroir Python et par le vrai `validateChart` Vitest ;
  notes avec `confidence` optionnelle dans `[0, 1]` ; `pitchCurve` uniquement avec
  `--include-pitch-curve` ; `alignment` optionnel si `--lyrics` et alignement actif ;
- `f0.csv` : en-tête `t,hz,confiance`, pas de 25 ms par défaut, `hz = 0` non voisé, aucune valeur
  NaN/Inf ;
- `summary.json` : nombre de notes, durée, résolution, paramètres, durées min/max/moyenne,
  confiance moyenne/min, notes sans trame voisée source, moteurs, résumé d’alignement par ligne
  (`alignment.summary`) et métadonnées du backend ;
- `report.md` : rapport lisible (entrée, étapes/moteurs, métriques, fichiers, replis, limites) ;
- `manifest.json` : commande, empreinte SHA-256, options, moteurs réels ou replis
  (`fallback`/`fallback_reason`, `engineKind`), étapes, sorties et durée ;
- `alignment.json` et `lyrics-aligned.lrc` (si alignement actif) : export versionné relisible
  (`format: karascope-alignment` pour le JSON) et LRC enrichi par mots `<mm:ss.xxx>`, texte filtré,
  compatible avec l’import de l’application ; détail syllabique et mélismes dans
  `chart.json`/`alignment.json` ;
- stem voix et, en mode Demucs réel, les autres stems (`drums`, `bass`, `other`) dans le dossier de
  travail ou le cache.

Voir `--help` pour toutes les options (backend F0, séparation, CPU/GPU/MPS, cache, bornes F0,
seuils et grille de quantification, paroles, courbe brute).

## Tests

```bash
python3 tools/chart/run_tests.py
```

## Séparation des stems, Demucs réel et cache (#53, #66)

Modes disponibles :

- `--separation auto` (défaut) : choisit l’adaptateur **Demucs réel** s’il est disponible
  (paquet `demucs`/`torch` ou CLI `python -m demucs`/`demucs`), sinon un **backend simulé
  déterministe** (filtrage passe-haut en flux, journalisé comme non neuronal et marqué
  `fallback: true` avec `fallback_reason` dans le manifeste).
- `--separation demucs` : exige Demucs installé (`uv sync --extra demucs`) ; échoue avec un
  message français clair sinon. Modèle `htdemucs` uniquement, stem voix `vocals.wav` et autres
  stems écrits ensemble.
- `--separation simulated` : backend simulé, utile hors ligne et pour les tests.
- `--separation provided --stem voix.wav` : utilise un stem voix déjà séparé.
- `--separation none` : traite l’audio d’origine sans séparation.

L’adaptateur Demucs réel peut recevoir des sondes/injections (`demucs_probe`, `demucs_runner`,
`gpu_probe`, `mps_probe`) pour les tests ; un stem voix absent, vide ou négligeable (RMS sous
`0,004`), un poids indisponible, une dépendance absente ou un code de sortie Demucs non nul
produisent un message français explicite.

`--device auto/cpu/gpu/mps` détecte la disponibilité ; `gpu` ou `mps` indisponible retombe sur CPU
avec un avertissement explicite (« repli sur le CPU ») et journalise le device réellement utilisé.
Le cache des stems est configurable (`--cache-dir`, défaut `~/.cache/karascope-chart`), désactivable
(`--no-cache`) et purgeable (`--purge-cache`). La clé SHA-256 combine l’empreinte du fichier audio
et les options de séparation (moteur, modèle, device demandé/résolu, taille de segment) : toute
modification invalide le cache. Les stems Demucs sont conservés dans `voice/<clé>-stems` (ou
`stems/` dans le dossier de travail). Les fichiers longs sont traités par segments
(`--segment-seconds`, défaut 10 s) avec progression numérotée, sans charger tout l’audio en
mémoire.

### Licences Demucs et poids (vérifiées le 2026-12-24)

- **Code Demucs** (`facebookresearch/demucs`) : licence **MIT** (fichier `LICENSE` du dépôt et
  métadonnées PyPI relues le 24/12/2026, copyright Meta Platforms, Inc. and affiliates).
- **Poids pré-entraînés `htdemucs`** : le dépôt ne contient **aucun fichier de licence séparé pour
  les poids** ; ils sont distribués par Meta hors dépôt (téléchargement par Demucs). **Avant toute
  distribution ou redistribution des poids, modèles, stems dérivés ou du résultat, vérifiez les
  conditions applicables auprès de Meta/du dépôt Demucs** ; ne considérez pas la licence MIT du
  code comme couvrant implicitement les poids sans confirmation.
- Aucun modèle n’est téléchargé par cette CLI sans action explicite de l’utilisateur et aucun
  modèle, poids ou dépendance Demucs n’entre dans le bundle web Karascope ; `verify:release`
  refuse les extensions et dossiers de modèles dans `dist/`.
- **Poids locaux explicites (#81)** : `--weights` (fichier `.th` ou dossier contenant
  `htdemucs.th`) est obligatoire pour `--separation demucs` ; aucun téléchargement n’est
  déclenché (`HF_HUB_OFFLINE=1`, `DEMUCS_OFFLINE=1`). Le cache inclut l’empreinte des poids. La
  commande `extract separate` produit `voice/<clé>-vocals.wav` et `voice/<clé>-instrumental.wav`
  (somme `drums + bass + other` ou `no_vocals`) et un `manifest.json` avec une section `import`
  indiquant les fichiers à sélectionner dans l’étape Import de Karascope (audio = instrumental,
  stem voix isolé = vocals). Guide : [`docs/separation-lyrics.md`](../../docs/separation-lyrics.md).

Les tests utilisent uniquement le backend simulé et des injections Demucs simulées : le vrai
Demucs, le téléchargement des poids, un GPU CUDA/MPS réel et un audio réel sous droits ne sont pas
disponibles dans cet environnement de validation.

## Extraction F0 fine 25 ms : CREPE, pYIN et confiance (#54, #67)

`--backend crepe` ou `--backend pyin` choisit le backend ; `auto` prend un moteur réel s’il est
installé, sinon le repli déterministe. Chaque exécution écrit `f0.csv` avec l’en-tête
`t,hz,confiance`, timestamps exacts sans doublon, `hz = 0` pour les trames non voisées, aucune
valeur NaN/Inf, et un **pas par défaut de 25 ms** (`--hop-ms`, borné 10–100 ms). Fenêtre d’analyse :
1024 échantillons à 16 kHz (64 ms), trames centrées, recouvrement 61 % au pas de 25 ms. Bornes
`fmin`/`fmax` 65–1 200 Hz par défaut (fmax ≤ 8 000 Hz).

- **`crepe`** : adaptateur `torchcrepe` si PyTorch et torchcrepe sont installés (poids à
  télécharger séparément) ; sinon moteur intégré `crepe-reference` (pic spectral Hann interpolé,
  confiance par concentration spectrale), clairement journalisé comme non neuronal.
- **`pyin`** : adaptateur `librosa.pyin` (probabilités de voisement → confiance `[0, 1]`) si
  librosa est installé ; sinon moteur intégré `pyin-reference` (autocorrélation FFT + CMNDF,
  confiance `1 − minimum`).
- Le rapport comparatif versionné à 25 ms est dans
  [`docs/extraction-f0-backends.md`](../../docs/extraction-f0-backends.md), régénérable avec
  `python3 tools/chart/compare_f0.py --markdown docs/extraction-f0-backends.md`.

### Licences CREPE, torchcrepe et pYIN (vérifiées le 2026-12-24)

- **CREPE** (`marl/crepe`) : **MIT**, copyright Jong Wook Kim (2018) ; textes de licence et chaîne
  de provenance des poids ONNX détaillés dans `docs/research/crepe-wasm-onnx.md` (#23).
- **torchcrepe** (`maxrmorrison/torchcrepe`) : **MIT**, copyright Max Morrison (2020), fichier
  `LICENSE` relu.
- **librosa / pYIN** : bibliothèque **ISC** (fichier `LICENSE.md` relu le 24/12/2026, équipe
  librosa) ; implémentation pYIN d’origine : Mauch & Dixon (2014).
- Les poids CREPE redistribués doivent conserver les mentions MIT ; vérifiez toute variante de
  poids avant distribution.

**Non vérifié dans cet environnement** : vrais torchcrepe et librosa.pyin installés, exactitude
sur voix réelle, téléchargement des poids et GPU réel.

## Segmentation, quantification et export de partition (#55, #68)

Les paramètres par défaut sont versionnés dans
[`karascope_chart/quantization-defaults.json`](karascope_chart/quantization-defaults.json)
(`min_voicing: 0.5`, `min_note_ms: 80`, `median_filter_ms: 50`, `bridge_gap_ms: 50`,
`grid_ms: 0`, `hysteresis_cents: 15`) et surchargés par `--min-voicing`,
`--min-duration-ms`, `--median-filter-ms`, `--bridge-gap-ms`, `--grid-ms` et
`--hysteresis-cents`.

Étapes de la quantification :

1. seules les trames dont la confiance atteint le seuil de voisement sont retenues ;
2. conversion en MIDI flottant, filtre médian temporel, étiquetage au demi-ton avec hystérésis
   autour des frontières pour éviter de fragmenter vibrato et petits glissements ;
3. suppression des segments plus courts que la durée minimale (80 ms par défaut) ;
4. conservation des notes répétées séparées par un silence ou un trou non voisé, fusion des
   segments contigus ou séparés par un trou court ≤ 50 ms de même hauteur ;
5. grille optionnelle (`--grid-ms`, 0 = bornes à mi-trame F0) avec bornes valides dans
   `[0, duration]` et durée minimale respectée ;
6. les silences ne produisent aucune note ; chaque note porte une `confidence` moyenne dans
   `[0, 1]`.

`summary.json` et le manifeste reportent la résolution, les paramètres, le nombre de notes, les
durées min/max/moyenne, la confiance moyenne/min et le compteur de notes sans trame voisée source.
`chart.json` reste compatible avec le schéma 1 documenté dans
[`docs/chart-format.md`](../../docs/chart-format.md) : `confidence` par note et `pitchCurve` sont
optionnels et ignorés par la session lorsqu’ils sont absents.

`--lyrics paroles.lrc|paroles.srt` ajoute les lignes horodatées filtrées au champ `lyrics` et
déclenche par défaut l’alignement syllabique déterministe (`--no-alignment` pour conserver
uniquement `lyrics`). Les options de langue, seuils et backend IA local optionnel sont décrites
dans [`docs/lyrics-alignment.md`](../../docs/lyrics-alignment.md) et
[`docs/alignment-backends.md`](../../docs/alignment-backends.md).

## Alignement syllabique des paroles et validation (#72 à #78)

Le guide complet est [`docs/lyrics-alignment.md`](../../docs/lyrics-alignment.md) ; le contrat du
backend local optionnel et son étude sont dans
[`docs/alignment-backends.md`](../../docs/alignment-backends.md). Modules concernés :
`karascope_chart/syllabify.py` (découpage multilingue avec offsets exacts),
`karascope_chart/align.py` (programme dynamique déterministe syllabes/notes, mélismes, note courte
partagée), `karascope_chart/alignment_backend.py` (adaptateur IA local optionnel et repli),
`karascope_chart/alignment_export.py` (`alignment.json` versionné et `lyrics-aligned.lrc`) et
`karascope_chart/alignment_evaluation.py` (métriques).

Le corpus synthétique dédié compte **11 cas** libres de droits dans
[`corpus/alignment/`](corpus/alignment/) (manifeste avec provenance, droits et SHA-256 des paroles
et annotations, sans audio ni œuvre protégée). L’évaluation hors ligne est régénérable :

```bash
python3 tools/chart/evaluate_alignment.py \
  --json docs/lyrics-alignment-validation.json \
  --markdown docs/lyrics-alignment-validation.md
python3 tools/chart/evaluate_alignment.py --case fr-melisme-cinq-notes
```

Le rapport versionné [`docs/lyrics-alignment-validation.md`](../../docs/lyrics-alignment-validation.md)
(JSON [`docs/lyrics-alignment-validation.json`](../../docs/lyrics-alignment-validation.json)) donne
les métriques d’affectation, d’exactitude par syllabe, de mélismes, de bornes en millisecondes et
de syllabes sans note, les seuils proposés et les limites non vérifiées. Résultat local : 11/11 cas
exacts, F1 1,000, 4/4 mélismes, 0 ms d’erreur de bornes.

## Corpus de validation enrichi et métriques (#56, #70)

Le corpus local libre de droits est décrit dans
[`corpus/manifest.json`](corpus/manifest.json) et [`corpus/README.md`](corpus/README.md) :
**10 extraits** (démo « Au clair de la lune » + 9 signaux synthétiques déterministes couvrant
notes tenues, notes répétées, vibrato, glissando, harmoniques, silence/bruit et voix mixée) avec
provenance, droits, particularités, annotation et empreinte SHA-256. Les 9 WAV synthétiques sont
régénérables avec `python3 tools/chart/generate_fixtures.py`.

L’évaluation auto-chart à **25 ms** mesure précision, rappel, F1, erreur de début/fin et stabilité
des hauteurs (appariement biparti maximal à ±50 cents et ±100 ms de début), avec seuils proposés
et distinction explicite des moteurs `crepe-reference`, `pyin-reference`, du repli `simulated` et
des backends réels disponibles :

```bash
python3 tools/chart/evaluate_auto_chart.py \
  --json docs/auto-chart-validation.json \
  --markdown docs/auto-chart-validation.md
```

Le rapport versionné est [`docs/auto-chart-validation.md`](../../docs/auto-chart-validation.md)
(JSON [`docs/auto-chart-validation.json`](../../docs/auto-chart-validation.json)) ; les résultats
mesurés localement, seuils et limites non vérifiées (corpus synthétique, voix mixée, vrais
modèles/poids/GPU) y sont explicités. L’ancien rapport multi-réglages #56 reste dans
[`docs/extraction-validation.md`](../../docs/extraction-validation.md), régénérable avec
`python3 tools/chart/evaluate_corpus.py`.

## Étude navigateur WASM/ONNX/WebGPU (#58)

L’étude versionnée [`docs/research/browser-melody-extraction.md`](../../docs/research/browser-melody-extraction.md)
compare YIN/pYIN léger, CREPE `tiny`/`full` ONNX WASM et une chaîne complète avec séparation, sur
la base des mesures #23 et d’un benchmark CLI sur la démo de référence. Recommandation explicite :
**NO-GO** pour l’application/bundle v1.0 ; aucun code expérimental n’est ajouté ici.
