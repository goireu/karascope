# Validation de la création automatique de partition (auto-chart, #70)

Rapport **versionné** généré par
`python3 tools/chart/evaluate_auto_chart.py --json docs/auto-chart-validation.json --markdown docs/auto-chart-validation.md`
à partir du corpus [`tools/chart/corpus/manifest.json`](../tools/chart/corpus/manifest.json).

## Environnement et honnêteté de mesure

- Environnement : Linux aarch64, Python 3.13.5, sans GPU utilisé, sans accès réseau nécessaire.
- Backends réels détectés : Demucs=False, torchcrepe=False, librosa=False. Les résultats portent donc sur les **moteurs déterministes intégrés** (`crepe-reference`, `pyin-reference`) et le **repli simulé** de séparation lorsque le manifeste le demande.
- Aucun modèle, poids, GPU ni enregistrement réel sous droits n’est utilisé ou téléchargé par cette évaluation.

## Méthode et métriques

- Résolution F0 : **25 ms** (fenêtre 1024 échantillons à 16 kHz soit 64 ms, trames centrées).
- Appariement : appariement biparti maximal ; hauteur à ±50 cents (même demi-ton MIDI) et début à ±100 ms.
- Précision = notes appariées / notes estimées ; rappel = notes appariées / notes de référence ; F1 = moyenne harmonique.
- Erreurs de début et de fin : écart absolu moyen et médian (ms) sur les paires appariées.
- Stabilité de hauteur : écart en cents entre la courbe F0 voisée et la hauteur MIDI annotée dans chaque note ; `pitchMedianAbsErrorCents` mesure la justesse médiane et `pitchStabilityStdCents` la dispersion médiane par note.
- Seuils cibles indicatifs : erreur de début ≤ 50 ms, erreur de fin ≤ 100 ms, erreur de hauteur médiane ≤ 25 cents.
- Paramètres de quantification : `{"bridgeGapMs": 50.0, "gridMs": 0.0, "hysteresisCents": 15.0, "medianFilterMs": 50.0, "minNoteMs": 80.0, "minVoicing": 0.5}`.

## Corpus (10 extraits évalués sur 10)

| Extrait                     | Provenance                                                                                                                                                   | Droits                                                                                                                                                                                                    | Particularités                                                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `demo-au-clair-de-la-lune`  | scripts/generate-demo.mjs (synthèse Karascope de la mélodie guide, de l'accompagnement et des clics) ; paroles et mélodie traditionnelles du domaine public. | Domaine public pour la mélodie et le premier couplet traditionnels ; audio entièrement synthétisé par le dépôt, aucun enregistrement ni interprétation sous droit d'auteur (voir public/demo/CREDITS.md). | Cas de référence complet : intro/outro instrumentales, accords, basse, clics et mélodie ; la vérité terrain est le chart de la démo (44 notes avant fusion des notes contiguës de même hauteur). |
| `sinus-440-synthetique`     | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Contrôle de justesse (< 25 cents) et de durée d'une note unique stable sur voix isolée.                                                                                                          |
| `melodie-trois-notes`       | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Silences de 200 ms entre les notes et enveloppes douces ; notes de hauteurs 220, 261,6 et 329,6 Hz.                                                                                              |
| `melodie-vibrato-50c`       | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Vibrato sinusoïdal de ±50 cents à 5,5 Hz autour de La4 puis Sol4 ; vérifie l'absence de notes alternées.                                                                                         |
| `melodie-harmonique`        | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Quatre harmoniques par note et notes conjointes contiguës : teste le suivi de hauteur malgré les harmoniques.                                                                                    |
| `voix-mixee-accompagnement` | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Limite voix mixée : la mélodie est superposée à une basse (Do2/Sol2) et un accord ; le backend simulé ne réalise pas une séparation neuronale réelle.                                            |
| `controle-silence-bruit`    | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Contrôle négatif : 1 s de silence puis 1 s de bruit blanc gaussien (graine fixe) ; aucune note ne doit être produite.                                                                            |
| `chant-notes-tenues`        | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Trois notes tenues (~1,1 s) avec timbre harmonique doux et silences courts ; vérifie stabilité et bornes début/fin.                                                                              |
| `chant-notes-repetees`      | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Six attaques de Fa4 séparées par 150 ms de silence ; vérifie que les notes répétées ne sont pas fusionnées.                                                                                      |
| `chant-glissando`           | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | La3 puis Mi4 reliés par un court glissando continu (~180 ms) ; vérifie l'absence de notes parasites intermédiaires.                                                                              |

## Moteurs et replis distingués

- Moteurs F0 observés : `crepe-reference`, `pyin-reference`. Backends réels disponibles : torchcrepe=False, librosa=False.
- Moteurs de séparation observés : `none`, `simulated`. Demucs réel disponible : False.
- `simulated` n’est jamais présenté comme un traitement neuronal : c’est le repli déterministe journalisé quand Demucs est absent.

## Résultats par extrait et moteur

| Extrait                     | Backend F0 | Moteur F0       | Séparation | Précision | Rappel |    F1 | Début moy. (ms) | Fin moy. (ms) | Hauteur méd. (cents) | Stabilité (cents) | Réf. | Estimées | Appariées | Classe          |
| --------------------------- | ---------- | --------------- | ---------- | --------: | -----: | ----: | --------------: | ------------: | -------------------: | ----------------: | ---: | -------: | --------: | --------------- |
| `demo-au-clair-de-la-lune`  | crepe      | crepe-reference | simulated  |     0.882 |  1.000 | 0.938 |            12.5 |          12.5 |                  1.5 |              30.1 |   30 |       34 |        30 | recommandée     |
| `sinus-440-synthetique`     | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |             0.0 |          12.5 |                  0.7 |               0.2 |    1 |        1 |         1 | recommandée     |
| `melodie-trois-notes`       | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |            25.0 |          37.5 |                  0.8 |               0.2 |    3 |        3 |         3 | recommandée     |
| `melodie-vibrato-50c`       | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |             6.2 |          12.5 |                 33.0 |              36.3 |    2 |        2 |         2 | recommandée     |
| `melodie-harmonique`        | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |             9.4 |          12.5 |                  1.3 |              21.2 |    4 |        4 |         4 | recommandée     |
| `voix-mixee-accompagnement` | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |             9.4 |          12.5 |                  1.3 |             529.5 |    4 |        4 |         4 | recommandée     |
| `controle-silence-bruit`    | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |             0.0 |           0.0 |                  0.0 |               0.0 |    0 |        0 |         0 | recommandée     |
| `chant-notes-tenues`        | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |            37.5 |          29.2 |                  0.6 |               0.1 |    3 |        3 |         3 | recommandée     |
| `chant-notes-repetees`      | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |            31.2 |          37.5 |                  1.2 |               0.3 |    6 |        6 |         6 | recommandée     |
| `chant-glissando`           | crepe      | crepe-reference | none       |     1.000 |  1.000 | 1.000 |            11.2 |          20.0 |                  0.6 |              13.5 |    2 |        2 |         2 | recommandée     |
| `demo-au-clair-de-la-lune`  | pyin       | pyin-reference  | simulated  |     0.443 |  0.900 | 0.593 |            13.4 |         670.8 |                  3.8 |             315.1 |   30 |       61 |        27 | non recommandée |
| `sinus-440-synthetique`     | pyin       | pyin-reference  | none       |     1.000 |  1.000 | 1.000 |             0.0 |          12.5 |                  1.5 |               0.5 |    1 |        1 |         1 | recommandée     |
| `melodie-trois-notes`       | pyin       | pyin-reference  | none       |     1.000 |  1.000 | 1.000 |             8.3 |          12.5 |                  3.0 |               2.0 |    3 |        3 |         3 | recommandée     |
| `melodie-vibrato-50c`       | pyin       | pyin-reference  | none       |     1.000 |  1.000 | 1.000 |            31.2 |          12.5 |                 34.6 |              35.6 |    2 |        2 |         2 | recommandée     |
| `melodie-harmonique`        | pyin       | pyin-reference  | none       |     1.000 |  1.000 | 1.000 |             9.4 |          12.5 |                  1.3 |              24.2 |    4 |        4 |         4 | recommandée     |
| `voix-mixee-accompagnement` | pyin       | pyin-reference  | none       |     0.000 |  0.000 | 0.000 |             0.0 |           0.0 |               1902.1 |             200.8 |    4 |        5 |         0 | non recommandée |
| `controle-silence-bruit`    | pyin       | pyin-reference  | none       |     1.000 |  1.000 | 1.000 |             0.0 |           0.0 |                  0.0 |               0.0 |    0 |        0 |         0 | recommandée     |
| `chant-notes-tenues`        | pyin       | pyin-reference  | none       |     1.000 |  1.000 | 1.000 |            12.5 |          20.8 |                  1.5 |               0.9 |    3 |        3 |         3 | recommandée     |
| `chant-notes-repetees`      | pyin       | pyin-reference  | none       |     1.000 |  1.000 | 1.000 |            10.4 |          12.5 |                  1.8 |               1.5 |    6 |        6 |         6 | recommandée     |
| `chant-glissando`           | pyin       | pyin-reference  | none       |     1.000 |  1.000 | 1.000 |             1.2 |          20.0 |                  1.8 |               7.0 |    2 |        2 |         2 | recommandée     |

## Agrégats par backend F0

| Backend F0 | Moteurs F0      | Extraits | Précision moy. | Rappel moy. | F1 moy. | Début moy. (ms) | Fin moy. (ms) | Hauteur méd. (cents) | Stabilité (cents) | Classe      |
| ---------- | --------------- | -------: | -------------: | ----------: | ------: | --------------: | ------------: | -------------------: | ----------------: | ----------- |
| crepe      | crepe-reference |       10 |          0.988 |       1.000 |   0.994 |            14.2 |          18.7 |                  4.1 |              63.1 | recommandée |
| pyin       | pyin-reference  |       10 |          0.844 |       0.890 |   0.859 |             8.7 |          77.4 |                195.1 |              58.8 | recommandée |

## Seuils proposés et interprétation

Seuils **proposés** à partir de ce corpus synthétique, à recalibrer sur des enregistrements réels annotés :

- **Extraction recommandée** : F1 ≥ 0.85, précision ≥ 0.80 et rappel ≥ 0.80 — Extraction automatique utilisable comme brouillon, avec relecture et écoute finale.
- **Relecture manuelle obligatoire** : F1 ≥ 0.65 mais critères de recommandation non tous atteints — Relecture manuelle obligatoire avant usage ; ne pas diffuser sans vérification.
- **Extraction non recommandée** : F1 < 0.65 — Extraction non recommandée en l'état : corriger la source ou saisir la partition manuellement.

Lecture : un F1 élevé sur signaux synthétiques valide la chaîne (résolution 25 ms, bornes, hauteurs) mais ne garantit pas le résultat sur une voix humaine mixée ; la démo « Au clair de la lune » montre les faux positifs possibles sans séparation neuronale réelle. Les erreurs de début/fin et la stabilité de hauteur complètent le F1 : un F1 parfait avec des notes décalées ou instables doit être relu.

## Limites explicites

- Voix mixée : le backend simulé ne sépare pas réellement la voix ; avec Demucs réel, batterie et instruments peuvent encore masquer ou décaler la mélodie.
- Chœurs et voix multiples : l'extraction mono-hauteur peut sauter entre les voix ou produire une hauteur moyenne sans signification.
- Fausses notes et ornements : les notes tenues ou intentionnellement fausses sont conservées comme hauteur dominante ; les glissades rapides sont approximées.
- Instruments graves : basse, contrebasse ou accords sous 150 Hz peuvent être pris pour la voix si la séparation est absente ou de mauvaise qualité.
- Corpus majoritairement synthétique : les résultats ne remplacent pas une validation sur des enregistrements réels sous droits, avec annotations manuelles.
- Vrais backends Demucs, torchcrepe et librosa.pyin non installés ici : le rapport mesure les moteurs déterministes de référence.
- Notes répétées : les attaques séparées par un silence ou un trou non voisé suffisant sont conservées ; deux notes legato sans coupure ni changement de hauteur restent impossibles à distinguer sans énergie/onsets.
- Portamento/glissando : un glissement plus lent qu'une durée d'analyse peut produire des notes intermédiaires ; les transitions très courtes sous la durée minimale sont filtrées.
- Rapport auto-chart : les mesures ci-dessous portent sur le corpus synthétique du dépôt et des moteurs déterministes intégrés ; aucun modèle réel ni enregistrement humain sous droits n'a été exécuté ici.
- La séparation `simulated` est un filtrage passe-haut déterministe et non une séparation neuronale Demucs ; les résultats ne préjugent pas de la qualité de Demucs.

## Ce qui reste non vérifié

- Vrais backends Demucs `htdemucs`, torchcrepe et librosa.pyin installés avec leurs poids et un GPU.
- Enregistrements réels de voix humaine sous droits avec annotation manuelle (vibrato irrégulier, chœurs, souffle, consonnes, fausses notes).
- Qualité perçue et temps de traitement sur des fichiers longs réels.

## Relancer l’évaluation

```bash
python3 tools/chart/evaluate_auto_chart.py \
  --json docs/auto-chart-validation.json \
  --markdown docs/auto-chart-validation.md
```

Pour un sous-ensemble : ajouter `--backend crepe --excerpt chant-notes-repetees`.
