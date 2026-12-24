# Corpus de validation de l'extraction (#56)

Corpus **local et libre de droits** de 7 extraits décrit dans [`manifest.json`](manifest.json).
Les 6 signaux synthétiques WAV PCM 16 kHz / 16 bits de `audio/` sont générés de façon
déterministe par :

```bash
python3 tools/chart/generate_fixtures.py
```

Le septième extrait est la démo « Au clair de la lune » (`public/demo/`), dont la mélodie et les
paroles sont traditionnelles du domaine public et dont l'audio est entièrement synthétisé par
`scripts/generate-demo.mjs` (voir `public/demo/CREDITS.md`). Aucun audio ni parole protégé n'est
versionné ; les empreintes SHA-256 de chaque extrait sont dans le manifeste.

| Extrait                     | Provenance / génération                                                     | Droits                                                            | Particularités                                                                    |
| --------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `demo-au-clair-de-la-lune`  | Synthèse `scripts/generate-demo.mjs` (mélodie guide, accords, basse, clics) | Domaine public + synthèse Karascope, aucun enregistrement protégé | Référence complète avec accompagnement, intro/outro, 44 notes cibles avant fusion |
| `sinus-440-synthetique`     | `synthesis:sine(440, 2.0, 0.5)`                                             | Synthétique, aucune restriction tierce                            | Note unique stable, justesse et durée                                             |
| `melodie-trois-notes`       | `synthesis:melody_three_notes()`                                            | Synthétique, aucune restriction tierce                            | Trois notes (57, 60, 64) séparées par des silences de 200 ms                      |
| `melodie-vibrato-50c`       | `synthesis:melody_vibrato()`                                                | Synthétique, aucune restriction tierce                            | Vibrato ±50 cents à 5,5 Hz, deux notes soutenues                                  |
| `melodie-harmonique`        | `synthesis:melody_harmonic()`                                               | Synthétique, aucune restriction tierce                            | Timbre à quatre harmoniques, notes conjointes                                     |
| `voix-mixee-accompagnement` | `synthesis:mixed_voice_accompaniment()`                                     | Synthétique, aucune restriction tierce                            | Limite voix mixée : mélodie + basse + accord, sans vraie séparation Demucs        |
| `controle-silence-bruit`    | `synthesis:negative_silence_noise()`                                        | Synthétique, aucune restriction tierce                            | Contrôle négatif silence/bruit, aucune note attendue                              |

## Annotation et limites

- Pour la démo, l'annotation est le `chart.json` de référence ; les notes contiguës de même
  hauteur sont fusionnées avant évaluation, car l'extraction sans paroles alignées ne peut pas
  deviner les syllabes répétées sur la même hauteur.
- Les annotations synthétiques sont exactes (début, fin, MIDI) et versionnées dans le manifeste.
- Les limites non couvertes par ce corpus synthétique sont explicitées dans le rapport
  [`docs/extraction-validation.md`](../../docs/extraction-validation.md) : voix mixée réelle,
  chœurs, fausses notes et instruments graves.
