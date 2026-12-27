# Création automatique de partition (`auto-chart`) : guide d’installation, d’usage et de limites

Ce guide s’adresse aux personnes qui veulent transformer un enregistrement **autorisé** en
partition `chart.json` conforme au contrat de Karascope, avec la commande locale **`auto-chart`** de
[`tools/chart`](../tools/chart/README.md). Tout reste **local-first** : aucun compte, aucun envoi
de fichier et aucun service externe. Le pipeline vit hors du bundle web et n’est jamais copié dans
`dist/`.

> **Avertissement juridique.** Ce document n’est pas un avis juridique. Avant d’extraire,
> partager ou publier quoi que ce soit, vérifiez vos droits sur l’enregistrement, la musique, les
> paroles et les éventuels poids de modèles utilisés.

## 1. Prérequis

- **Python 3.11 ou plus récent**, avec la bibliothèque standard uniquement pour le mode hors ligne
  de référence. C’est le seul prérequis obligatoire de la CLI.
- **Node.js et npm** uniquement pour l’application web Karascope (pas pour lancer la CLI).
- Un **fichier audio WAV PCM lisible** pour le mode hors ligne sans extras. Un stem voix déjà isolé
  donne les meilleurs résultats (`--separation provided --stem voix.wav`).
- En option : `uv` pour installer les extras et lancer `uv run extract`, ou `pip` dans un
  environnement virtuel.
- En option : **Demucs** pour isoler la voix d’un mix, **torchcrepe** pour CREPE neuronal,
  **librosa** pour pYIN. Ces extras sont lourds et jamais installés par défaut.
- **Matériel** : un CPU suffit pour les moteurs déterministes et le petit corpus. Demucs et les
  réseaux F0 réels sont beaucoup plus confortables sur GPU CUDA ou Apple Silicon MPS ; aucun GPU
  n’est requis pour le mode stdlib et les tests.

## 2. Installation optionnelle (sans casser le mode stdlib)

Le socle stdlib fonctionne immédiatement :

```bash
python3 tools/chart/extract.py --help
# Si le paquet est installé ou lancé via uv :
python3 tools/chart/extract.py auto-chart --help
uv run extract auto-chart --help
```

Les extras déclarés dans `pyproject.toml` s’ajoutent explicitement :

```bash
# Uniquement si vous voulez le vrai backend Demucs :
uv sync --extra demucs

# Uniquement si vous voulez torchcrepe ou librosa.pyin :
uv sync --extra crepe --extra pyin

# Ou tous les extras réels :
uv sync --extra all
```

Points importants :

- Le paquet `karascope-chart` déclare les points d’entrée `extract` et `auto-chart`, ainsi que
  `evaluate-charts` et `evaluate-auto-chart`. Le lanceur `python3 tools/chart/extract.py` reste le
  moyen de secours sans installation.
- Sans `uv`, vous pouvez installer le paquet et les extras dans un environnement virtuel avec
  `python3 -m pip install -e .` puis `python3 -m pip install -e ".[demucs,crepe,pyin]"`. Aucun de
  ces extras n’est nécessaire pour exécuter les tests stdlib.
- **`uv` est absent de l’environnement de validation local** : les commandes `uv run ...` sont
  documentées mais n’ont pas été exécutées ici ; le lanceur `python3 tools/chart/extract.py` l’a
  été.
- Les poids Demucs `htdemucs` sont désormais **locaux et explicites** (`--weights`), sans
  téléchargement automatique : `--separation demucs` exige le paquet `demucs` et un fichier ou
  dossier de poids valide, et échoue avec un message français sinon. Sans poids, `auto` bascule
  sur le repli simulé clairement marqué (`fallback: true`). Voir
  [`docs/separation-lyrics.md`](separation-lyrics.md).
- Aucun code Python, modèle, poids ou dépendance d’extraction n’est ajouté au bundle web ni aux
  dépendances npm ; `npm run verify:release` refuse ces fichiers dans `dist/`.

## 3. Lancer la commande `auto-chart`

La forme canonique est `extract auto-chart …` ; le lanceur direct `extract.py …` reste équivalent
et `--auto-chart` est accepté comme alias explicite. La commande enchaîne les quatre étapes
numérotées : séparation → F0 fine → quantification → export.

```bash
python3 tools/chart/extract.py auto-chart audio.wav \
  --out sortie/ma-chanson \
  --title "Ma chanson" \
  --artist "Interprète" \
  --id ma-chanson-001 \
  --credits "Enregistrement autorisé, crédits à conserver."
```

Avec `uv`, remplacez `python3 tools/chart/extract.py auto-chart` par `uv run extract auto-chart` (ou
`uv run auto-chart`).

### Options clés

| Option                                       | Rôle et valeur par défaut                                                                                                                                                                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--out DOSSIER`                              | Dossier de sortie obligatoire, créé si besoin.                                                                                                                                                                                                  |
| `--title`, `--artist`, `--id`, `--credits`   | Métadonnées du `chart.json` ; l’identifiant et le titre sont dérivés du nom du fichier s’ils sont omis.                                                                                                                                         |
| `--lyrics paroles.lrc`                       | Ajoute les lignes LRC/SRT horodatées au champ `lyrics`, filtrées (texte + ponctuation), et déclenche l’alignement syllabique déterministe (désactivable avec `--no-alignment`). Voir [`docs/lyrics-alignment.md`](../docs/lyrics-alignment.md). |
| `--hop-ms 25`                                | Pas F0 en millisecondes, **25 ms par défaut**, borné entre 10 et 100 ms. Fenêtre 1024 échantillons à 16 kHz (64 ms), trames centrées.                                                                                                           |
| `--separation auto`                          | `auto` utilise Demucs s’il est disponible, sinon le repli `simulated` est journalisé sans prétendre à un traitement neuronal.                                                                                                                   |
| `--separation demucs`                        | Exige Demucs réel ; écrit `vocals.wav` et les autres stems (`drums`, `bass`, `other`) dans le dossier de travail ou le cache.                                                                                                                   |
| `--separation simulated/provided/none`       | Simulé déterministe, stem voix fourni (`--stem voix.wav`) ou audio déjà isolé sans séparation.                                                                                                                                                  |
| `--device auto/cpu/gpu/mps`                  | Détecte le matériel ; `gpu` ou `mps` indisponible retombe sur CPU avec avertissement explicite et journalise le device réellement utilisé.                                                                                                      |
| `--backend auto/crepe/pyin`                  | Backend F0 ; un moteur réel n’est utilisé que s’il est installé, sinon `crepe-reference` ou `pyin-reference` est explicitement journalisé.                                                                                                      |
| `--fmin 65`, `--fmax 1200`, `--min-voicing`  | Bornes F0 et seuil de confiance de voisement (0,5 par défaut).                                                                                                                                                                                  |
| `--min-duration-ms 80`                       | Durée minimale d’une note.                                                                                                                                                                                                                      |
| `--median-filter-ms 50`                      | Lissage anti-vibrato.                                                                                                                                                                                                                           |
| `--bridge-gap-ms 50`                         | Fusion d’un trou court de même hauteur ; `0` désactive la fusion pour préserver des notes répétées très rapprochées.                                                                                                                            |
| `--hysteresis-cents 15`                      | Hystérésis autour du demi-ton pour éviter de fragmenter vibrato et petits glissements.                                                                                                                                                          |
| `--grid-ms 0`                                | Grille optionnelle d’arrondi des bornes (`0` = bornes à mi-trame F0 ; ex. `25` ou `50`).                                                                                                                                                        |
| `--include-pitch-curve`                      | Ajoute la courbe F0 brute optionnelle `pitchCurve` à `chart.json` ; sinon elle reste dans `f0.csv`.                                                                                                                                             |
| `--cache-dir`, `--no-cache`, `--purge-cache` | Cache des stems par empreinte SHA-256 et options ; purge explicite.                                                                                                                                                                             |
| `--segment-seconds 10`                       | Traitement par segments pour les fichiers longs.                                                                                                                                                                                                |
| `--dry-run`                                  | Écrit seulement un manifeste d’étapes planifiées, sans traiter l’audio.                                                                                                                                                                         |
| `--version`, `--help`                        | Version du paquet et aide complète.                                                                                                                                                                                                             |

Exemples :

```bash
# Mix réel avec séparation Demucs réelle si installée :
python3 tools/chart/extract.py auto-chart mix.wav --out sortie/mix \
  --separation demucs --device auto --title "Mix" --artist "Interprète"

# Voix déjà isolée, backend pYIN et paroles LRC :
python3 tools/chart/extract.py auto-chart voix.wav --out sortie/voix \
  --separation provided --stem voix.wav --backend pyin \
  --lyrics paroles.lrc --hop-ms 25 --grid-ms 25

# Simuler seulement le plan et les options :
python3 tools/chart/extract.py auto-chart voix.wav --out sortie/plan --dry-run
```

Les erreurs d’options ou d’entrée sortent avec le code **2** et un message français ; les erreurs
de traitement ou d’entrée invalide sortent avec le code **1** ; le succès renvoie **0**. La
progression `[1/4]` à `[4/4]` est lisible hors terminal interactif, sans séquences d’effacement.

## 4. Matériel, poids et licences

### CPU, GPU et MPS

- `--device cpu` force le CPU, `gpu` demande CUDA si PyTorch le détecte, `mps` demande Apple Metal
  sur Apple Silicon. Si le matériel demandé est indisponible, la CLI affiche un avertissement du
  type « GPU demandé mais indisponible : repli sur le CPU. » et continue sur CPU ; le device
  réellement utilisé figure dans `manifest.json` et `report.md`.
- Le cache inclut le device résolu : changer de device invalide l’entrée de cache correspondante.
- **Non vérifié ici** : aucun GPU CUDA ni appareil MPS réel n’est disponible dans l’environnement
  de validation ; seuls les replis et détections simulés par tests sont couverts.

### Licences des briques réelles (vérifiées le 2026-12-24)

- **Demucs** (`facebookresearch/demucs`) : code sous licence **MIT**. Le dépôt ne fournit pas de
  licence séparée claire pour les **poids pré-entraînés `htdemucs`**, téléchargés par Demucs lors
  du premier lancement. **Vérifiez les conditions applicables auprès de Meta/du dépôt Demucs avant
  toute distribution ou redistribution des poids, stems dérivés ou modèles** ; la licence MIT du
  code ne couvre pas implicitement les poids.
- **CREPE** (`marl/crepe`) : **MIT** (Jong Wook Kim, 2018) ; **torchcrepe**
  (`maxrmorrison/torchcrepe`) : **MIT** (Max Morrison, 2020). Les poids et variantes exportées
  doivent conserver les mentions de licence ; vérifiez chaque poids avant distribution.
- **librosa / pYIN** : **ISC** (équipe librosa) ; implémentation pYIN d’origine : Mauch & Dixon
  (2014).
- Aucun de ces paquets, poids ou modèles n’est embarqué dans ce dépôt ni dans le bundle web. Les
  dépendances npm de l’application conservent leurs licences respectives (React et Zod en MIT).

### Droits sur les audios et paroles

- N’extrayez que des enregistrements que vous avez le droit de traiter : vos propres prises, des
  œuvres du domaine public ou des contenus sous licence autorisant cet usage.
- Les **paroles** ont leurs propres ayants droit : un fichier LRC autorisé ou libre est
  nécessaire, et le champ `lyrics` ne dispense pas des autorisations de diffusion.
- Ne versionnez ni ne partagez d’audio ou de paroles protégés dans le dépôt, le corpus ou un
  espace public ; conservez la provenance et les crédits dans `credits` et le LRC. Pour un cas
  particulier, consultez un professionnel du droit : ce guide n’est pas un avis juridique.

## 5. Fichiers produits et manifeste

Dans le dossier `--out`, la commande écrit :

- **`chart.json`** : schéma 1 validé par le miroir Python et par le vrai `validateChart` de
  l’application ; notes avec `start`, `end`, `midi` et champ optionnel `confidence` dans `[0, 1]`.
  `pitchCurve` n’est présente qu’avec `--include-pitch-curve`.
- **`f0.csv`** : en-tête `t,hz,confiance`, pas de 25 ms par défaut, timestamps exacts sans doublon,
  `hz = 0` pour les trames non voisées, aucune valeur `NaN`/`Inf`.
- **`summary.json`** : nombre de notes, durée, résolution (`resolutionMs`), paramètres de
  quantification, durées min/max/moyenne, confiance moyenne/min, notes sans trame voisée source,
  backend/moteur et nom du stem de séparation.
- **`report.md`** : rapport lisible avec l’entrée, les étapes et moteurs réellement utilisés, les
  métriques de segmentation, les fichiers produits et les replis/avertissements/limites.
- **`manifest.json`** : commande, empreinte SHA-256 et métadonnées de l’entrée, options, moteur de
  séparation (avec `fallback` et `fallback_reason`), moteur F0 (`engineKind`, `fallback`),
  paramètres, étapes `separation`, `f0`, `quantization`, `export`, sorties produites et durée.
- **Exports d’alignement** (si `--lyrics` et alignement actif, désactivable avec `--no-alignment`) :
  `alignment.json` (enveloppe versionnée `karascope-alignment` avec alignement #73 et résumé par
  ligne) et `lyrics-aligned.lrc` (LRC enrichi par mots horodatés, texte filtré, relisible par
  l’import de l’application). Les mélismes restent détaillés dans `alignment.json`/`chart.json`.
- **Stem voix et stems Demucs** : en mode `demucs`, `vocals.wav`, les stems `drums`, `bass`,
  `other` et l’instrumental (`drums + bass + other`, ou `no_vocals`) sont écrits dans
  `voice/<clé>-vocals.wav` et `voice/<clé>-instrumental.wav` (ou dans le cache
  `voice/<clé>-stems`) ; en mode `simulated`, un stem voix filtré et un instrumental complémentaire
  sont écrits ; en mode `none`, l’audio source est référencé comme instrumental ; en mode
  `provided`, `--stem` (voix) et `--instrumental-stem` (instrumental) sont copiés dans la sortie.
  Le `manifest.json` contient une section `import` avec les chemins et moteurs réels/repli à
  sélectionner dans l’étape Import de Karascope (audio = instrumental, stem voix isolé). Le cache
  (empreinte audio + empreinte des poids) est désactivable et purgeable.
- **Commande `extract separate`** : même pipeline de séparation seul, sans extraction F0/BPM/notes,
  utilisable pour produire les deux stems avant de les importer dans l’application.

Un repli n’est jamais présenté comme le vrai moteur : `crepe-reference` et `pyin-reference` sont
marqués `deterministic-reference` dans le manifeste, et `simulated` est marqué comme repli
explicite sans séparation neuronale.

## 6. Tutoriel exécuté : de l’audio à l’import dans Karascope

Le tutoriel utilise l’extrait synthétique libre de droits
`tools/chart/corpus/audio/melodie-trois-notes.wav` du dépôt (aucun droit tiers). Commande exécutée
le 26/12/2026 depuis la racine du dépôt avec le lanceur stdlib :

```bash
python3 tools/chart/extract.py auto-chart \
  tools/chart/corpus/audio/melodie-trois-notes.wav \
  --out sortie/trois-notes-auto \
  --separation none \
  --backend crepe \
  --title "Mélodie de test" \
  --artist "Synthétique" \
  --credits "Signal synthétique généré localement (aucun droit tiers)."
```

Extrait observé de la sortie (les journaux `[INFO]`/`[WARNING]` sont sur stderr, la progression et
le résumé sur stdout ; le temps d’exécution des logs peut varier) :

```text
[INFO] Commande : auto-chart
[WARNING] torchcrepe indisponible : moteur déterministe intégré crepe-reference utilisé (pas de réseau neuronal).
[1/4] Séparation de la voix (stem)
[2/4] Extraction F0 et courbe de confiance
[3/4] Quantification en notes cibles
[4/4] Export de chart.json, f0.csv et résumé
Résumé : 3 note(s), durée 3.000 s ; résolution 25 ms, voisement >= 0.50, durée min 80 ms, filtre médian 50 ms, fusion trou <= 50 ms.
```

Le dossier `sortie/trois-notes-auto/` contient `chart.json`, `f0.csv`, `summary.json`, `report.md`
et `manifest.json`. Le `chart.json` produit est :

```json
{
  "schemaVersion": 1,
  "id": "melodie-trois-notes",
  "title": "Mélodie de test",
  "duration": 3.0,
  "notes": [
    {
      "start": 0.0,
      "end": 0.8375,
      "midi": 57,
      "confidence": 0.9909
    },
    {
      "start": 0.9625,
      "end": 1.8375,
      "midi": 60,
      "confidence": 0.9789
    },
    {
      "start": 1.9625,
      "end": 2.8375,
      "midi": 64,
      "confidence": 0.9764
    }
  ],
  "artist": "Synthétique",
  "credits": "Signal synthétique généré localement (aucun droit tiers)."
}
```

Le `summary.json` indique `resolutionMs: 25.0`, `frames: 120`, `voicedFrames: 104`,
`notesWithoutVoicedFrames: 0` et `meanConfidence: 0.9821`. Le `manifest.json` indique
`command: "auto-chart"`, `f0.engine: "crepe-reference"`, `f0.engineKind:
"deterministic-reference"`, `separation.engine: "none"` et les cinq sorties documentées.

### Importer dans Karascope

Depuis #79, l’écran **Import** de Karascope n’accepte plus de fichier `chart.json` : il demande
l’audio et des sous-titres LRC/SRT obligatoires, puis génère la partition localement dans le
navigateur (voir [`docs/import-generation-locale.md`](../docs/import-generation-locale.md)).
Pour obtenir une chanson dans l’application à partir du même extrait :

1. Ouvrez Karascope dans un navigateur récent, puis **Import**.
2. Ajoutez l’audio correspondant (`melodie-trois-notes.wav` ou votre propre audio synchronisé) et
   un fichier LRC/SRT autorisé.
3. Vérifiez le titre et l’artiste, lancez la génération automatique, contrôlez le résumé puis
   enregistrez localement : rien n’est envoyé sur le réseau.

Le `chart.json` produit par la CLI reste un artefact validé par le même contrat `validateChart`
que l’application, vérifié automatiquement dans
[`src/song/extractionContract.test.ts`](../src/song/extractionContract.test.ts) et par le miroir
Python de la CLI. Les champs optionnels `confidence` par note et `pitchCurve` sont documentés dans
[`docs/chart-format.md`](chart-format.md).

## 7. Qualité attendue et seuils

Les métriques reproductibles à **25 ms** sont publiées dans
[`docs/auto-chart-validation.md`](auto-chart-validation.md) et
[`docs/auto-chart-validation.json`](auto-chart-validation.json), avec la méthode d’appariement
(±50 cents de hauteur, ±100 ms de début), les erreurs de début/fin, la stabilité de hauteur, les
seuils proposés et les limites. Le corpus contient **10 extraits libres de droits** : la démo
« Au clair de la lune » et 9 signaux synthétiques déterministes couvrant notes tenues, répétées,
vibrato, glissando, harmoniques, silence/bruit et voix mixée. Relancez l’évaluation avec :

```bash
python3 tools/chart/evaluate_auto_chart.py \
  --json docs/auto-chart-validation.json \
  --markdown docs/auto-chart-validation.md
```

L’alignement syllabique des paroles (`--lyrics`) possède son propre corpus synthétique de 11 cas
et son rapport versionné : [`docs/lyrics-alignment-validation.md`](lyrics-alignment-validation.md)
et [`docs/lyrics-alignment-validation.json`](lyrics-alignment-validation.json) (11/11 cas exacts,
F1 1,000, mélismes 4/4, bornes 0 ms ; limites et critères non vérifiés explicites).

Résultats mesurés localement le 26/12/2026 avec les moteurs déterministes intégrés (aucun vrai
modèle, poids ou GPU installé) :

- **`crepe-reference`** : précision moyenne 0,988, rappel 1,000, **F1 moyen 0,994**, erreur
  moyenne de début 14,2 ms, de fin 18,7 ms, hauteur médiane 4,1 cents ; 10 extraits classés
  « recommandée » sur ce corpus synthétique.
- **`pyin-reference`** : précision moyenne 0,844, rappel 0,890, **F1 moyen 0,859** ; deux cas
  difficiles (démo mixée sans Demucs réel et voix mixée + accompagnement) tirent les moyennes vers
  le bas. Les signaux isolés restent proches de 1,000.
- **Seuils proposés** (à recalibrer sur de vrais enregistrements annotés) : **extraction
  recommandée** comme brouillon si F1 ≥ 0,85, précision ≥ 0,80 et rappel ≥ 0,80 ; **relecture
  manuelle obligatoire** si F1 ≥ 0,65 sans tous ces critères ; **non recommandée** si F1 < 0,65.
  Même un bon F1 exige une écoute et une relecture (notes parasites, silences, paroles).

**Limites à ne pas surinterpréter** : le corpus est majoritairement synthétique et les mesures
portent sur `crepe-reference`/`pyin-reference` et le repli simulé `simulated`, pas sur Demucs,
torchcrepe ou librosa.pyin réels. Les vrais poids, GPU/MPS, enregistrements humains réels sous
droits et la qualité perçue sur de longs fichiers restent **non vérifiés** dans cet environnement
hors ligne. Voir [`docs/extraction-f0-backends.md`](extraction-f0-backends.md) et
[`docs/creating-charts.md`](creating-charts.md) pour les limites de voix mixée, chœurs, fausses
notes et instruments graves.

## 8. Erreurs fréquentes et dépannage

| Message / situation                                                      | Cause probable                                                  | Solution                                                                                                                         |
| ------------------------------------------------------------------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `arguments obligatoires manquants`                                       | `--out` ou audio absents                                        | Fournir un fichier audio et `--out DOSSIER`.                                                                                     |
| `option inconnue`                                                        | Option mal orthographiée                                        | Consulter `auto-chart --help` ; code de sortie 2.                                                                                |
| `Fichier audio introuvable` ou `Audio illisible ou non WAV PCM`          | Chemin erroné ou format non WAV hors ligne                      | Corriger le chemin ; fournir un WAV PCM ou installer les extras Demucs pour un mix réel.                                         |
| `Demucs n'est pas installé…` avec `--separation demucs`                  | Extras absents                                                  | `uv sync --extra demucs` ou utiliser `--separation auto`, `simulated`, `provided --stem voix.wav` ou `none`.                     |
| `torchcrepe indisponible : moteur déterministe intégré crepe-reference…` | torchcrepe/PyTorch absents ou hors ligne                        | Avertissement normal : le moteur déterministe est utilisé ; installer `--extra crepe` pour le vrai backend.                      |
| `librosa indisponible : moteur déterministe intégré pyin-reference…`     | librosa absent                                                  | Avertissement normal ; installer `--extra pyin` pour le vrai backend.                                                            |
| `GPU demandé mais indisponible : repli sur le CPU.` / message MPS        | Pas de GPU CUDA ou de Metal détecté                             | Avertissement non bloquant ; utiliser `--device cpu` ou installer/configurer le matériel.                                        |
| `Échec de Demucs (code …)` ou poids indisponibles                        | Poids `htdemucs` non téléchargés, panne réseau ou erreur Demucs | Vérifier l’installation, l’accès aux poids et les droits ; réessayer avec `--device cpu`, ou revenir à `--separation simulated`. |
| `Stem voix absent ou négligeable` / `Stem voix vide ou illisible`        | Audio silencieux, trop faible ou séparation échouée             | Vérifier le niveau et la source ; essayer `--separation provided` avec un stem voix correct.                                     |
| `Pas d'analyse invalide (… ms) : attendu entre 10 et 100 ms.`            | `--hop-ms` hors bornes                                          | Choisir par exemple `--hop-ms 25` (ou 10 à 100 ms).                                                                              |
| `Grille de quantification invalide (… ms)`                               | `--grid-ms` entre 1 et 4 ms ou > 1000 ms                        | Laisser `0` pour désactiver ou choisir entre 5 et 1000 ms (ex. `25` ou `50`).                                                    |
| `Le dossier de sortie est invalide`                                      | `--out` pointe sur un fichier existant                          | Choisir un dossier ou supprimer le fichier.                                                                                      |
| `--separation provided exige --stem <fichier.wav>.`                      | Mode `provided` sans stem                                       | Ajouter `--stem voix.wav` (ou retirer `provided`).                                                                               |
| `Partition refusée par validateChart`                                    | Clé inconnue, notes hors durée, `end <= start`, JSON invalide   | Comparer le message avec [`docs/chart-format.md`](chart-format.md) et corriger les chemins signalés.                             |
| Traitement long ou mémoire insuffisante                                  | Fichier long ou backend neuronal sur CPU                        | Utiliser `--segment-seconds` adapté, libérer de la mémoire, réduire le modèle ou traiter par extraits.                           |

## 9. Limites manuelles et critères non vérifiables ici

Les éléments suivants sont documentés mais **laissés non cochés** dans cet environnement : `uv`
absent ; vrais backends Demucs `htdemucs`, torchcrepe et librosa.pyin non installés ; poids,
téléchargements réseau et GPU CUDA/MPS réels non testés ; aucun enregistrement humain réel sous
droits ni annotation manuelle ; qualité perçue, temps de traitement et consommation mémoire sur de
longs fichiers réels non mesurés. Les tests couvrent la chaîne stdlib, les moteurs déterministes,
les replis simulés par injection, le corpus synthétique et le contrat de validation de
l’application.
