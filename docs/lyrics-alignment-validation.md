# Validation de l’alignement syllabique des paroles (#78)

Rapport **versionné** généré par
`python3 tools/chart/evaluate_alignment.py --json docs/lyrics-alignment-validation.json --markdown docs/lyrics-alignment-validation.md`
à partir du corpus synthétique [`tools/chart/corpus/alignment/manifest.json`](../tools/chart/corpus/alignment/manifest.json).

## Environnement et honnêteté de mesure

- Exécution **hors ligne** sur CPU avec la bibliothèque standard Python uniquement : aucun réseau, aucun GPU,
  aucun modèle ni poids externe, aucun audio réel sous droits.
- Moteur évalué : `deterministic-dp-v1` (déterministe), syllabisation `syllabify-v1`.
- Les 11 cas du corpus sont des créations synthétiques du dépôt (paroles courtes inventées, notes MIDI
  explicites, annotations humaines) ; chaque fichier porte une empreinte SHA-256 vérifiée avant évaluation.

## Méthode et métriques

- Affectation : paires (lyricIndex, position de syllabe, index de note) ; précision = paires correctes / paires produites, rappel = paires correctes / paires attendues, F1 = moyenne harmonique.
- Exactitude par syllabe : syllabes dont le texte et la liste ordonnée noteIndices correspondent exactement à l'annotation ; dénominateur = max(syllabes attendues, syllabes produites).
- Mélismes : mélismes attendus (melisma=true) dont la sortie a melisma=true et exactement les mêmes notes consécutives / mélismes attendus ; 1 si aucun mélisme attendu et aucun produit.
- Bornes : écart absolu en millisecondes entre début/fin produits et début/fin annotés des syllabes alignées ; moyenne, médiane et maximum.
- Syllabes sans note : syllabes sans note attendues qui conservent leur texte avec noteIndices vide / syllabes sans note attendues ; aucune note inventée.
- Validation : chaque alignement produit est validé par le miroir Python du schéma #73 (validate_chart_dict).
- Options par défaut : `{"language": "auto", "lineToleranceMs": 150.0, "maxMelismaGapMs": 200.0, "minNoteConfidence": 0.05, "shortNoteShareMs": 250.0}`.

## Corpus (11 cas évalués sur 11)

| Cas                             | Titre                                           | Format | Langue | Paroles SHA-256     | Annotation SHA-256  | Particularités                                                                                    |
| ------------------------------- | ----------------------------------------------- | ------ | ------ | ------------------- | ------------------- | ------------------------------------------------------------------------------------------------- |
| `fr-trois-syllabes-trois-notes` | Trois syllabes françaises sur trois notes       | LRC    | fr     | `84bfbf7042060a2b…` | `adf12c79a70e7782…` | Cas de base : une syllabe par note, ordre et bornes exacts.                                       |
| `fr-melisme-trois-notes`        | Mélisme français sur trois notes                | LRC    | fr     | `8a1ad5ce69276812…` | `aba0b2658cd99cd8…` | Une syllabe tenue couvre trois notes consécutives (mélisme de 3 notes).                           |
| `fr-melisme-cinq-notes`         | Mélisme français sur cinq notes                 | SRT    | fr     | `558b52d7efb97aa2…` | `354ff76d34bbcc4c…` | Mélisme long de 5 notes avec fenêtre SRT explicite.                                               |
| `fr-notes-repetees`             | Quatre notes répétées de même hauteur           | LRC    | fr     | `1a32e48b0417abd1…` | `f90c4ec47887bdbd…` | Même hauteur MIDI 60 : chaque note garde un index distinct sans fusion.                           |
| `fr-silence-separe-melismes`    | Deux mélismes séparés par un silence            | SRT    | fr     | `88322917ec136e8d…` | `ea6eeb7530f2dda2…` | Silence de 0,9 s entre deux groupes de deux notes : aucun mélisme ne traverse le silence.         |
| `fr-note-courte-partagee`       | Note courte partagée par deux syllabes          | SRT    | fr     | `ab36bb6253806768…` | `c02798dcae55cf03…` | Une note de 200 ms est partagée par deux syllabes consécutives avec découpage temporel documenté. |
| `fr-ligne-sans-note`            | Ligne sans note fiable puis ligne alignée       | LRC    | fr     | `e0e9452008205ec7…` | `bdbc84a3cf19ca3e…` | La première ligne conserve son texte sans note inventée ; la seconde est alignée normalement.     |
| `fr-ligne-decalee-tolerance`    | Ligne LRC légèrement décalée dans la tolérance  | LRC    | fr     | `849f8e60683b4721…` | `b7feb167944cfd15…` | La ligne commence à 0,10 s, dans la tolérance de 0,15 s : les deux notes restent attribuées.      |
| `fr-elision-filtree-srt`        | Élision française avec balises et emoji filtrés | SRT    | fr     | `d11dd118d1310ee5…` | `5d60b35f1d86e57a…` | Filtrage SRT (balises de style et emoji retirés), élisions l’ et d’ correctement découpées.       |
| `en-deux-lignes-srt`            | Deux lignes SRT anglaises sur quatre notes      | SRT    | en     | `451dd3d3c2643662…` | `004688507addb9f9…` | Deux cues SRT consécutifs, langue anglaise, aucune note volée entre lignes.                       |
| `ja-sakura-hiragana`            | Hiragana japonais en repli par caractères       | LRC    | ja     | `c8ed4b02208dc10a…` | `0dcbdbe27d279974…` | Alphabet non latin : repli documenté par caractères, ordre et bornes conservés.                   |

Provenance et droits : chaque cas est une création synthétique sans emprunt à une œuvre existante ;
les empreintes complètes, la provenance et les droits figurent dans le manifeste et le rapport JSON.

## Seuils et interprétation

Seuils **proposés** pour ce corpus synthétique de référence, à recalibrer sur de vrais enregistrements annotés :

- F1 d’affectation ≥ 1.00 — F1 des paires (syllabe, note) : aucune note manquante ou en trop.
- Taux de syllabes exactes ≥ 1.00 — Syllabes dont le texte et la liste ordonnée noteIndices sont exacts.
- Exactitude des mélismes ≥ 1.00 — Mélismes attendus couverts par exactement les mêmes notes consécutives.
- Erreur maximale de bornes ≤ 5 ms — Erreur absolue maximale de début/fin de syllabe (ms) sur les cas annotés.

Résultat global : **11 / 11 cas exacts** ; ces seuils vérifient la reproductibilité et le contrat de l’aligneur déterministe, pas une performance universelle sur voix chantée réelle.

## Résultats par cas

| Cas                             | Syllabes | Notes | F1 affectation | Exactitude syllabes | Mélismes attendus | Mélismes exacts | Erreur bornes moy. (ms) | Max (ms) | Sans note exacts | Statut |
| ------------------------------- | -------: | ----: | -------------: | ------------------: | ----------------: | --------------: | ----------------------: | -------: | ---------------: | ------ |
| `fr-trois-syllabes-trois-notes` |        3 |     3 |          1.000 |               1.000 |                 0 |               0 |                   0.000 |    0.000 |                — | exact  |
| `fr-melisme-trois-notes`        |        1 |     3 |          1.000 |               1.000 |                 1 |               1 |                   0.000 |    0.000 |                — | exact  |
| `fr-melisme-cinq-notes`         |        1 |     5 |          1.000 |               1.000 |                 1 |               1 |                   0.000 |    0.000 |                — | exact  |
| `fr-notes-repetees`             |        4 |     4 |          1.000 |               1.000 |                 0 |               0 |                   0.000 |    0.000 |                — | exact  |
| `fr-silence-separe-melismes`    |        2 |     4 |          1.000 |               1.000 |                 2 |               2 |                   0.000 |    0.000 |                — | exact  |
| `fr-note-courte-partagee`       |        2 |     1 |          1.000 |               1.000 |                 0 |               0 |                   0.000 |    0.000 |                — | exact  |
| `fr-ligne-sans-note`            |        4 |     2 |          1.000 |               1.000 |                 0 |               0 |                   0.000 |    0.000 |              2/2 | exact  |
| `fr-ligne-decalee-tolerance`    |        2 |     2 |          1.000 |               1.000 |                 0 |               0 |                   0.000 |    0.000 |                — | exact  |
| `fr-elision-filtree-srt`        |        4 |     4 |          1.000 |               1.000 |                 0 |               0 |                   0.000 |    0.000 |                — | exact  |
| `en-deux-lignes-srt`            |        4 |     4 |          1.000 |               1.000 |                 0 |               0 |                   0.000 |    0.000 |                — | exact  |
| `ja-sakura-hiragana`            |        5 |     5 |          1.000 |               1.000 |                 0 |               0 |                   0.000 |    0.000 |                — | exact  |

## Agrégats

- Cas évalués : 11 ; cas exacts : 11 ; tous exacts : oui.
- Syllabes : 32 produites pour 32 attendues ; 32 textes exacts ; taux d’affectation exacte : 1.000.
- Paires syllabe-note : 38 correctes sur 38 produites et 38 attendues ; précision 1.000, rappel 1.000, F1 1.000.
- Mélismes : 4 exacts sur 4 attendus (4 produits) ; exactitude 1.000 ; faux positifs 0, faux négatifs 0.
- Bornes : 60 mesures ; erreur absolue moyenne 0.000 ms, maximum 0.000 ms.
- Syllabes sans note : 2 exactes sur 2 attendues ; aucune note inventée (faux positifs vides : 0).
- Erreurs de validation du schéma #73 : 0.

## Limites explicites

- Alignement déterministe sans reconnaissance phonétique : l'ordre et le temps décident de l'affectation ; deux syllabes pour trois notes sont réparties par équilibre déterministe et peuvent demander une relecture humaine.
- Mélismes non détectés : sans modèle optionnel, un mélisme n'est reconnu qu'à partir du nombre de notes consécutives dans la fenêtre de ligne ; changements de voyelle, ornements ou notes parasites de quantification ne sont pas distingués.
- Note très courte partagée : seuil heuristique de 0,25 s par défaut ; le partage découpe la note en parts égales et abaisse la confiance.
- Corpus synthétique : les 11 cas sont créés par le dépôt avec des paroles courtes inventées, des notes MIDI explicites et aucune œuvre protégée ; les résultats valident le contrat et les cas limites, pas la qualité sur une voix chantée réelle.
- Langues : la syllabisation repose sur des règles orthographiques et un repli par caractères pour les alphabets non latins ; la prononciation chantée réelle (liaisons, élisions non écrites, dialectes) n'est pas vérifiée.
- Audio réel sous droits, modèle IA local réel, poids, GPU/MPS et navigateurs ou matériels physiques restent hors de cette évaluation hors ligne.

## Ce qui reste non vérifié

- Exécution d'un vrai modèle IA local (poids et runtime installés séparément) : aucun modèle ni runtime neuronal n'est présent dans l'environnement.
- GPU CUDA/MPS réel : seuls le CPU et des adaptateurs/sondes injectés sont testés.
- Enregistrements chantés réels sous droits avec annotation manuelle de syllabes et mélismes : non disponibles ; le corpus est entièrement synthétique.
- Qualité perçue des frontières de syllabes, des mélismes et des ornements sur voix humaine réelle.
- Navigateurs autres que Chromium headless/Playwright et appareils physiques (Android/iOS/Safari/Firefox/Edge).

## Relancer l’évaluation

```bash
python3 tools/chart/evaluate_alignment.py \
  --json docs/lyrics-alignment-validation.json \
  --markdown docs/lyrics-alignment-validation.md
```

Pour un sous-ensemble : ajouter `--case fr-melisme-cinq-notes`.
