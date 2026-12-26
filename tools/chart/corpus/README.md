# Corpus de validation de l'extraction et d'auto-chart (#56, #70)

Corpus **local et libre de droits** de **10 extraits** décrit dans [`manifest.json`](manifest.json).
Les **9 signaux synthétiques** WAV PCM 16 kHz / 16 bits de `audio/` sont générés de façon
déterministe par :

```bash
python3 tools/chart/generate_fixtures.py
```

Le dixième extrait est la démo « Au clair de la lune » (`public/demo/`), dont la mélodie et les
paroles sont traditionnelles du domaine public et dont l'audio est entièrement synthétisé par
`scripts/generate-demo.mjs` (voir `public/demo/CREDITS.md`). Aucun audio ni parole protégé n'est
versionné ; les empreintes SHA-256 de chaque extrait sont dans le manifeste.

| Extrait                     | Provenance / génération                                                     | Droits                                                            | Particularités                                                                        |
| --------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `demo-au-clair-de-la-lune`  | Synthèse `scripts/generate-demo.mjs` (mélodie guide, accords, basse, clics) | Domaine public + synthèse Karascope, aucun enregistrement protégé | Référence complète avec accompagnement, intro/outro, 44 notes cibles avant fusion     |
| `sinus-440-synthetique`     | `synthesis:sine(440, 2.0, 0.5)`                                             | Synthétique, aucune restriction tierce                            | Note unique stable, justesse et durée                                                 |
| `melodie-trois-notes`       | `synthesis:melody_three_notes()`                                            | Synthétique, aucune restriction tierce                            | Trois notes (57, 60, 64) séparées par des silences de 200 ms                          |
| `melodie-vibrato-50c`       | `synthesis:melody_vibrato()`                                                | Synthétique, aucune restriction tierce                            | Vibrato ±50 cents à 5,5 Hz, deux notes soutenues                                      |
| `melodie-harmonique`        | `synthesis:melody_harmonic()`                                               | Synthétique, aucune restriction tierce                            | Timbre à quatre harmoniques, notes conjointes                                         |
| `voix-mixee-accompagnement` | `synthesis:mixed_voice_accompaniment()`                                     | Synthétique, aucune restriction tierce                            | Limite voix mixée : mélodie + basse + accord, sans vraie séparation Demucs            |
| `controle-silence-bruit`    | `synthesis:negative_silence_noise()`                                        | Synthétique, aucune restriction tierce                            | Contrôle négatif silence/bruit, aucune note attendue                                  |
| `chant-notes-tenues`        | `synthesis:chant_notes_tenues()`                                            | Synthétique, aucune restriction tierce                            | Trois notes tenues (~1,1 s) avec timbre harmonique doux et silences courts            |
| `chant-notes-repetees`      | `synthesis:chant_notes_repetees()`                                          | Synthétique, aucune restriction tierce                            | Six attaques de Fa4 séparées par 150 ms de silence ; notes répétées non fusionnées    |
| `chant-glissando`           | `synthesis:chant_glissando()`                                               | Synthétique, aucune restriction tierce                            | La3 puis Mi4 reliés par un portamento continu (~180 ms) ; pas de notes intermédiaires |

## Corpus synthétique d’alignement paroles/syllabes/notes (#78)

Un corpus **séparé** du corpus auto-chart ci-dessus vit dans [`alignment/`](alignment/) :
[`alignment/manifest.json`](alignment/manifest.json) décrit **11 cas synthétiques** libres de
droits (paroles courtes inventées, notes MIDI explicites, annotations humaines) en LRC et SRT,
langues `fr`, `en` et `ja`. Les fichiers `alignment/lyrics/` et `alignment/cases/` portent
provenance, droits et empreintes SHA-256 vérifiées avant évaluation ; **aucun audio ni œuvre
protégée** n’y est inclus.

Les cas couvrent trois syllabes/trois notes, mélismes de 3 et 5 notes, quatre notes répétées,
silence séparant deux mélismes, note courte partagée, ligne sans note fiable, ligne LRC décalée
dans la tolérance, élision française filtrée, deux lignes SRT anglaises et hiragana japonais en
repli par caractères. Évaluez-les et régénérez le rapport versionné avec :

```bash
python3 tools/chart/evaluate_alignment.py \
  --json docs/lyrics-alignment-validation.json \
  --markdown docs/lyrics-alignment-validation.md
```

Résultats et limites : [`docs/lyrics-alignment-validation.md`](../../docs/lyrics-alignment-validation.md)
(11/11 cas exacts, F1 1,000, mélismes 4/4, bornes 0 ms sur ce corpus synthétique ; aucun modèle,
poids, GPU ni audio réel sous droits).

## Annotation et limites

- Pour la démo, l'annotation est le `chart.json` de référence ; les notes contiguës de même
  hauteur sont fusionnées avant évaluation, car l'extraction sans paroles alignées ne peut pas
  deviner les syllabes répétées sur la même hauteur.
- Les annotations synthétiques sont exactes (début, fin, MIDI) et versionnées dans le manifeste.
- Les limites non couvertes par ce corpus synthétique sont explicitées dans le rapport auto-chart
  [`docs/auto-chart-validation.md`](../../docs/auto-chart-validation.md) (corpus synthétique,
  voix mixée, absence de vrais modèles/poids/GPU, notes legato identiques, glissandos lents,
  chœurs, fausses notes et instruments graves) et dans l'ancien rapport #56
  [`docs/extraction-validation.md`](../../docs/extraction-validation.md).
