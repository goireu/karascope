# Comparaison des backends F0 CREPE et pYIN (#54)

Rapport **versionné** généré par `python3 tools/chart/compare_f0.py` sur des signaux
synthétiques déterministes (16 kHz, pas de 25 ms, seuil de voisement 0.5).

Fenêtre d'analyse : 1024 échantillons à 16 kHz (64 ms), trames centrées, recouvrement de 61 % au pas de 25 ms (400 échantillons).

## Environnement et honnêteté de mesure

- Machine de mesure : Linux arm64, Python 3.13.5, sans numpy, torch, torchcrepe, librosa,
  Demucs ni GPU. **Les vrais moteurs torchcrepe et librosa.pyin n’ont pas pu être installés
  ni exécutés hors ligne.**
- Les mesures ci-dessous portent sur les **moteurs déterministes intégrés**
  `crepe-reference` (pic spectral/Hann avec interpolation parabolique) et `pyin-reference`
  (autocorrélation FFT + CMNDF de type YIN, confiance 1 − minimum CMNDF). Ils servent à
  valider la chaîne, la précision sur signaux propres et la robustesse hors ligne, pas à
  présenter les performances des réseaux réels.
- Les licences des moteurs réels ont été vérifiées le 24/12/2026 : CREPE (MIT, Jong Wook
  Kim), torchcrepe (MIT, Max Morrison), exports/poids associés MIT d’après `#23` et
  `docs/research/crepe-wasm-onnx.md` ; librosa (ISC, équipe librosa, fichier `LICENSE.md`
  relu). Les poids CREPE redistribués doivent conserver les mentions MIT.

## Résultats par fixture et backend

| Fixture           | Backend | Moteur          | Trames | Voisées | Couverture | Erreur médiane (cents) | Erreur max (cents) | Pas médian (ms) | Temps calcul (s) |
| ----------------- | ------- | --------------- | -----: | ------: | ---------: | ---------------------: | -----------------: | --------------: | ---------------: |
| sinus-220         | crepe   | crepe-reference |     80 |      80 |    100.0 % |                   0.79 |               6.32 |            25.0 |            0.057 |
| sinus-220         | pyin    | pyin-reference  |     80 |      80 |    100.0 % |                   4.40 |              12.82 |            25.0 |            0.113 |
| sinus-440         | crepe   | crepe-reference |     80 |      80 |    100.0 % |                   0.72 |               1.48 |            25.0 |            0.054 |
| sinus-440         | pyin    | pyin-reference  |     80 |      80 |    100.0 % |                   1.54 |               5.78 |            25.0 |            0.106 |
| sinus-880         | crepe   | crepe-reference |     80 |      80 |    100.0 % |                   0.48 |               0.50 |            25.0 |            0.055 |
| sinus-880         | pyin    | pyin-reference  |     80 |      80 |    100.0 % |                   2.81 |               4.81 |            25.0 |            0.105 |
| glissando-200-400 | crepe   | crepe-reference |     80 |      80 |    100.0 % |                   0.99 |               2.01 |            25.0 |            0.053 |
| glissando-200-400 | pyin    | pyin-reference  |     80 |      80 |    100.0 % |                   2.61 |              22.03 |            25.0 |            0.105 |
| vibrato-50c-5.5hz | crepe   | crepe-reference |     80 |      80 |    100.0 % |                   1.96 |              17.16 |            25.0 |            0.054 |
| vibrato-50c-5.5hz | pyin    | pyin-reference  |     80 |      80 |    100.0 % |                   1.84 |              19.30 |            25.0 |            0.105 |
| bruit-blanc       | crepe   | crepe-reference |     80 |       0 |      0.0 % |                      — |                  — |            25.0 |            0.053 |
| bruit-blanc       | pyin    | pyin-reference  |     80 |       0 |      0.0 % |                      — |                  — |            25.0 |            0.105 |
| silence           | crepe   | crepe-reference |     40 |       0 |      0.0 % |                      — |                  — |            25.0 |            0.004 |
| silence           | pyin    | pyin-reference  |     40 |       0 |      0.0 % |                      — |                  — |            25.0 |            0.004 |

## Facilité d’installation

| Backend | Dépendances et installation                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------------- |
| crepe   | Optionnel lourd : PyTorch + torchcrepe + poids du modèle (téléchargement séparé) ; moteur de repli intégré sans dépendance. |
| pyin    | Optionnel modéré : librosa + numpy ; pas de poids ; moteur de repli intégré sans dépendance.                                |

## Lecture

- Sur les sinus 220/440/880 Hz, le glissando et le vibrato synthétiques, les deux moteurs
  de référence restent sous le seuil de 25 cents sur les trames voisées et suivent le pas
  configuré (25 ms par défaut).
- Le silence et le bruit blanc produisent `hz = 0` et une confiance faible, sans NaN.
- `pyin-reference` coûte environ deux fois plus cher que `crepe-reference` (deux FFT par
  trame contre une seule) mais ne dépend d’aucun paquet ; les vrais backends ajoutent le
  coût de chargement des modèles et, pour CREPE, le téléchargement des poids.
- **Non vérifié ici** : vrais torchcrepe/librosa.pyin, téléchargement des poids, GPU réel.
