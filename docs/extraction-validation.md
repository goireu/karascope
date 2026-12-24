# Rapport de validation de l'extraction de mélodie (#56)

Rapport **versionné** généré par `python3 tools/chart/evaluate_corpus.py` à partir du corpus
[`tools/chart/corpus/manifest.json`](../tools/chart/corpus/manifest.json).

## Environnement et honnêteté

- Environnement : Linux arm64, Python 3.13.5, sans GPU, sans Demucs, torchcrepe, librosa ni
  accès réseau nécessaire. Les résultats portent sur les **moteurs déterministes intégrés**
  (`crepe-reference`, `pyin-reference`) et le backend de séparation simulé pour la démo ;
  les vrais backends Demucs/CREPE/pYIN n’ont pas été exécutés ici.
- Métrique : appariement biparti maximal entre notes estimées et notes de référence, avec
  **hauteur à ±50 cents** (donc même demi-ton MIDI pour des notes entières) et **début à
  ±100 ms**. Précision = appariées / estimées, rappel = appariées / référence, F1 = moyenne
  harmonique. Pour la démo, les notes contiguës de même hauteur sont fusionnées dans la
  vérité terrain, car l’extraction sans paroles alignées ne peut pas deviner les syllabes
  répétées sur la même hauteur.
- Les silences et le bruit ne doivent produire aucune note (contrôle négatif).

## Corpus (7 extraits)

| Extrait                     | Provenance                                                                                                                                                   | Droits                                                                                                                                                                                                    | Particularités                                                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `demo-au-clair-de-la-lune`  | scripts/generate-demo.mjs (synthèse Karascope de la mélodie guide, de l'accompagnement et des clics) ; paroles et mélodie traditionnelles du domaine public. | Domaine public pour la mélodie et le premier couplet traditionnels ; audio entièrement synthétisé par le dépôt, aucun enregistrement ni interprétation sous droit d'auteur (voir public/demo/CREDITS.md). | Cas de référence complet : intro/outro instrumentales, accords, basse, clics et mélodie ; la vérité terrain est le chart de la démo (44 notes avant fusion des notes contiguës de même hauteur). |
| `sinus-440-synthetique`     | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Contrôle de justesse (< 25 cents) et de durée d'une note unique stable sur voix isolée.                                                                                                          |
| `melodie-trois-notes`       | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Silences de 200 ms entre les notes et enveloppes douces ; notes de hauteurs 220, 261,6 et 329,6 Hz.                                                                                              |
| `melodie-vibrato-50c`       | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Vibrato sinusoïdal de ±50 cents à 5,5 Hz autour de La4 puis Sol4 ; vérifie l'absence de notes alternées.                                                                                         |
| `melodie-harmonique`        | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Quatre harmoniques par note et notes conjointes contiguës : teste le suivi de hauteur malgré les harmoniques.                                                                                    |
| `voix-mixee-accompagnement` | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Limite voix mixée : la mélodie est superposée à une basse (Do2/Sol2) et un accord ; le backend simulé ne réalise pas une séparation neuronale réelle.                                            |
| `controle-silence-bruit`    | Signal synthétique généré localement par tools/chart/generate_fixtures.py.                                                                                   | Création synthétique sans emprunt à une œuvre existante ; aucune restriction tierce.                                                                                                                      | Contrôle négatif : 1 s de silence puis 1 s de bruit blanc gaussien (graine fixe) ; aucune note ne doit être produite.                                                                            |

## Résultats par extrait, backend et réglage

| Extrait                     | Backend | Moteur          | Réglage | Précision | Rappel |    F1 | Réf. | Estimées | Appariées | Classe             |
| --------------------------- | ------- | --------------- | ------- | --------: | -----: | ----: | ---: | -------: | --------: | ------------------ |
| `demo-au-clair-de-la-lune`  | crepe   | crepe-reference | default |     0.811 |  1.000 | 0.895 |   30 |       37 |        30 | recommandée        |
| `sinus-440-synthetique`     | crepe   | crepe-reference | default |     1.000 |  1.000 | 1.000 |    1 |        1 |         1 | recommandée        |
| `melodie-trois-notes`       | crepe   | crepe-reference | default |     1.000 |  1.000 | 1.000 |    3 |        3 |         3 | recommandée        |
| `melodie-vibrato-50c`       | crepe   | crepe-reference | default |     1.000 |  1.000 | 1.000 |    2 |        2 |         2 | recommandée        |
| `melodie-harmonique`        | crepe   | crepe-reference | default |     1.000 |  1.000 | 1.000 |    4 |        4 |         4 | recommandée        |
| `voix-mixee-accompagnement` | crepe   | crepe-reference | default |     1.000 |  1.000 | 1.000 |    4 |        4 |         4 | recommandée        |
| `controle-silence-bruit`    | crepe   | crepe-reference | default |     1.000 |  1.000 | 1.000 |    0 |        0 |         0 | recommandée        |
| `demo-au-clair-de-la-lune`  | pyin    | pyin-reference  | default |     0.474 |  0.900 | 0.621 |   30 |       57 |        27 | non recommandée    |
| `sinus-440-synthetique`     | pyin    | pyin-reference  | default |     1.000 |  1.000 | 1.000 |    1 |        1 |         1 | recommandée        |
| `melodie-trois-notes`       | pyin    | pyin-reference  | default |     1.000 |  1.000 | 1.000 |    3 |        3 |         3 | recommandée        |
| `melodie-vibrato-50c`       | pyin    | pyin-reference  | default |     1.000 |  1.000 | 1.000 |    2 |        2 |         2 | recommandée        |
| `melodie-harmonique`        | pyin    | pyin-reference  | default |     1.000 |  1.000 | 1.000 |    4 |        4 |         4 | recommandée        |
| `voix-mixee-accompagnement` | pyin    | pyin-reference  | default |     0.000 |  0.000 | 0.000 |    4 |        3 |         0 | non recommandée    |
| `controle-silence-bruit`    | pyin    | pyin-reference  | default |     1.000 |  1.000 | 1.000 |    0 |        0 |         0 | recommandée        |
| `demo-au-clair-de-la-lune`  | crepe   | crepe-reference | strict  |     0.811 |  1.000 | 0.895 |   30 |       37 |        30 | recommandée        |
| `sinus-440-synthetique`     | crepe   | crepe-reference | strict  |     1.000 |  1.000 | 1.000 |    1 |        1 |         1 | recommandée        |
| `melodie-trois-notes`       | crepe   | crepe-reference | strict  |     1.000 |  1.000 | 1.000 |    3 |        3 |         3 | recommandée        |
| `melodie-vibrato-50c`       | crepe   | crepe-reference | strict  |     1.000 |  1.000 | 1.000 |    2 |        2 |         2 | recommandée        |
| `melodie-harmonique`        | crepe   | crepe-reference | strict  |     1.000 |  1.000 | 1.000 |    4 |        4 |         4 | recommandée        |
| `voix-mixee-accompagnement` | crepe   | crepe-reference | strict  |     1.000 |  1.000 | 1.000 |    4 |        4 |         4 | recommandée        |
| `controle-silence-bruit`    | crepe   | crepe-reference | strict  |     1.000 |  1.000 | 1.000 |    0 |        0 |         0 | recommandée        |
| `demo-au-clair-de-la-lune`  | pyin    | pyin-reference  | strict  |     0.562 |  0.900 | 0.692 |   30 |       48 |        27 | relecture manuelle |
| `sinus-440-synthetique`     | pyin    | pyin-reference  | strict  |     1.000 |  1.000 | 1.000 |    1 |        1 |         1 | recommandée        |
| `melodie-trois-notes`       | pyin    | pyin-reference  | strict  |     1.000 |  1.000 | 1.000 |    3 |        3 |         3 | recommandée        |
| `melodie-vibrato-50c`       | pyin    | pyin-reference  | strict  |     1.000 |  1.000 | 1.000 |    2 |        2 |         2 | recommandée        |
| `melodie-harmonique`        | pyin    | pyin-reference  | strict  |     1.000 |  1.000 | 1.000 |    4 |        4 |         4 | recommandée        |
| `voix-mixee-accompagnement` | pyin    | pyin-reference  | strict  |     0.000 |  0.000 | 0.000 |    4 |        0 |         0 | non recommandée    |
| `controle-silence-bruit`    | pyin    | pyin-reference  | strict  |     1.000 |  1.000 | 1.000 |    0 |        0 |         0 | recommandée        |

## Agrégats par backend et réglage

| Backend | Réglage | Extraits | Précision moyenne | Rappel moyen | F1 moyen | Classe             |
| ------- | ------- | -------: | ----------------: | -----------: | -------: | ------------------ |
| crepe   | default |        7 |             0.973 |        1.000 |    0.985 | recommandée        |
| pyin    | default |        7 |             0.782 |        0.843 |    0.803 | relecture manuelle |
| crepe   | strict  |        7 |             0.973 |        1.000 |    0.985 | recommandée        |
| pyin    | strict  |        7 |             0.795 |        0.843 |    0.813 | relecture manuelle |

## Seuils de recommandation

Seuils **proposés** à partir de ce corpus synthétique, à recalibrer sur des enregistrements
réels annotés manuellement :

- **Extraction recommandée** : F1 ≥ 0.85, précision ≥ 0.80 et rappel ≥ 0.80 — Extraction automatique utilisable comme brouillon, avec relecture et écoute finale.
- **Relecture manuelle obligatoire** : F1 ≥ 0.65 mais critères de recommandation non tous atteints — Relecture manuelle obligatoire avant usage ; ne pas diffuser sans vérification.
- **Extraction non recommandée** : F1 < 0.65 — Extraction non recommandée en l'état : corriger la source ou saisir la partition manuellement.

La démo « Au clair de la lune » constitue le **cas de référence** : elle contient un
accompagnement, une basse, des clics et une intro instrumentale ; ses métriques montrent
les faux positifs possibles sur une voix mixée.

## Limites explicites

- Voix mixée : le backend simulé ne sépare pas réellement la voix ; avec Demucs réel, batterie et instruments peuvent encore masquer ou décaler la mélodie.
- Chœurs et voix multiples : l'extraction mono-hauteur peut sauter entre les voix ou produire une hauteur moyenne sans signification.
- Fausses notes et ornements : les notes tenues ou intentionnellement fausses sont conservées comme hauteur dominante ; les glissades rapides sont approximées.
- Instruments graves : basse, contrebasse ou accords sous 150 Hz peuvent être pris pour la voix si la séparation est absente ou de mauvaise qualité.
- Corpus majoritairement synthétique : les résultats ne remplacent pas une validation sur des enregistrements réels sous droits, avec annotations manuelles.
- Vrais backends Demucs, torchcrepe et librosa.pyin non installés ici : le rapport mesure les moteurs déterministes de référence.

## Ce qui reste non vérifié

- Vrais backends Demucs `htdemucs`, torchcrepe et librosa.pyin installés avec poids et GPU.
- Enregistrements réels sous droits avec vérité terrain manuelle (voix humaine, chœurs,
  fausses notes, instruments graves) : le corpus est majoritairement synthétique.
- Mesures sur appareils mobiles ou navigateur.
