# Backends d’alignement et étude des approches locales

Ce document définit le contrat d’un backend d’alignement (#76) et compare les approches
envisageables pour un modèle IA local installé séparément. Le **choix par défaut reste
l’aligneur déterministe** (`deterministic-dp-v1`) : il fonctionne hors ligne, sur CPU, avec la
bibliothèque standard Python, ne nécessite aucun poids de modèle et produit une sortie reproductible.
Un adaptateur IA local est fourni comme **point d’extension** ; aucun modèle, poids ou runtime
neuronal n’est embarqué dans le dépôt ni dans `dist/`.

## 1. Contrat d’un backend d’alignement

```text
AlignmentRequest
  audio_path    chemin local de l'audio / du stem voix (jamais envoyé sur le réseau)
  lyrics        lignes {start, end?, text} déjà filtrées (LRC ou SRT)
  notes         notes cibles issues de tools/chart ({start, end, midi, confidence?})
  duration      durée totale en secondes
  language      langue de syllabisation (auto, fr, en, es, it, ja, zh, ar)
  device        auto | cpu | gpu | mps
  model_path    chemin explicite du modèle local déjà installé (ou None)
  offline_only  toujours True : aucun réseau, aucune télémétrie, aucun téléchargement
  options       paramètres d'alignement (tolérance de ligne, seuils, etc.)

AlignmentBackendResult
  engine        nom lisible du moteur réellement utilisé (ex. "mon-modele-local-v1")
  lines[]       lignes alignées conformes au modèle #73 :
                  lyricIndex, text, start, end,
                  syllables[] : text, start, end, noteIndices, melisma, confidence,
                                textStart/textEnd optionnels
  raw_metadata  métadonnées libres non persistées dans chart.json
```

Erreurs attendues (français, jamais de trace Python dans la CLI) :

- `AlignmentBackendUnavailable` : modèle absent, chemin invalide, runtime non installé ou mode hors
  ligne non respecté ;
- `AlignmentBackendDeviceError` : périphérique demandé indisponible ou erreur CUDA/GPU/MPS ;
- `AlignmentBackendMalformedOutput` : sortie qui ne respecte pas le modèle #73 (ligne manquante,
  note inexistante, bornes inverses, confiance hors [0, 1], etc.) ;
- `AlignmentBackendExecutionError` : autre échec d’exécution du backend.

L’interface exécutable est le protocole `AlignmentBackend` de
[`tools/chart/karascope_chart/alignment_backend.py`](../tools/chart/karascope_chart/alignment_backend.py)
(`name` + `align(request) -> AlignmentBackendResult`). Le backend déterministe implémente le même
contrat (`DeterministicAlignmentBackend`).

## 2. Adaptateur IA local et repli explicite

`LocalAiAlignmentBackend` exige un chemin de modèle **explicite** (`--alignment-model`) qui doit
déjà exister sur le poste (fichier ou dossier). Il n’effectue aucun téléchargement, n’importe aucun
client réseau et impose `offline_only=True`. Le runtime d’inférence réel n’est pas fourni par le
dépôt : un adaptateur local séparé peut injecter un `runner(request)` (ou retourner un objet
`AlignmentBackendResult` / `{engine, lines}`), et une sonde `device_probe` permet de déclarer
CPU/GPU/MPS disponible. Sans runner installé, le backend est indisponible et le repli s’applique.

Sélection dans le pipeline :

- `--alignment-backend deterministic` (défaut) : seul l’aligneur déterministe est utilisé ;
- `--alignment-backend local-ai` : le backend local n’est tenté que s’il est **demandé**. En cas de
  modèle absent, chemin introuvable, runtime non installé, périphérique indisponible, erreur
  d’exécution ou sortie malformée, Karascope revient à `deterministic-dp-v1` et produit :
  - `alignment.engine = "deterministic-dp-v1"`, `backend = "deterministic"`, `fallback = true`,
    `fallbackReason` lisible ;
  - un avertissement dans les journaux (`Repli du backend IA local…`) ;
  - les mêmes informations dans `summary.json` (`alignment.fallback`, `fallbackReason`),
    `manifest.json` (`options.alignmentBackend`, `alignment.fallback`) et `report.md` (section
    « Alignement syllabique », ligne « Raison du repli »).
- Jamais de faux moteur IA : en repli, `engine` et `backend` désignent explicitement le moteur
  déterministe.
- Un succès du backend local conserve son `engine`, marque `backend = "local-ai"`, `fallback = false`
  et valide la sortie avec le miroir Python du modèle #73 avant de l’écrire.

Options CLI liées : `--alignment-backend deterministic|local-ai`,
`--alignment-model <chemin>`, `--alignment-device auto|cpu|gpu|mps`. `--alignment-model` n’est
accepté qu’avec `--alignment-backend local-ai` ; les choix invalides sont refusés en code 2.

Tests déterministes : un faux backend injecté couvre le succès (sans repli), la sortie malformée,
l’absence de modèle, l’erreur de périphérique et le repli ; un test CLI vérifie que le repli est
journalisé et que `chart.json`/`manifest.json`/`report.md` ne prétendent pas à un alignement IA.
Aucun réseau, GPU, poids ou audio réel n’est nécessaire pour ces tests.

## 3. Étude comparative des approches locales candidates

Les ordres de grandeur ci-dessous servent à orienter un choix d’intégration **externe** ; ils ne
constituent pas un engagement de licence. **Vérifiez les licences du code, des poids, des modèles
acoustiques, des lexiques et des corpus avant toute distribution ou redistribution** : la licence du
code ne couvre pas nécessairement celle des poids.

| Approche locale candidate                                    | Précision attendue                                                                                                | Poids / encombrement indicatif                                             | Matériel                              | Licence à vérifier                                                                                                            | Mode hors ligne                                                                              | Intégration dans Karascope                                                |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **Déterministe DP (implémenté, défaut)**                     | Bonne sur notes/LRC-SRT propres et synthétiques ; pas de reconnaissance phonétique, ambiguïtés de mélismes        | 0 (stdlib)                                                                 | CPU, léger                            | Code du dépôt libre                                                                                                           | Oui, nativement                                                                              | **Par défaut** : aucun poids, reproductible, déjà validé                  |
| **Montreal Forced Aligner (MFA)**                            | Très bonne sur parole lue et chant avec lexique/prononciation adaptés ; dépend du lexique et du modèle acoustique | Modèles acoustiques + lexiques : plusieurs centaines de Mo à plusieurs Go  | CPU (Kaldi), RAM confortable          | Code et modèles/lexiques à vérifier séparément (souvent licences distinctes, corpus type CC BY / recherche)                   | Oui si modèles et lexiques préinstallés ; aucun téléchargement automatique                   | Adaptateur externe possible ; installation lourde, non requise par défaut |
| **WhisperX / faster-whisper + alignement forcé**             | Très bonne sur parole ; performances chant et langues moins garanties ; dépend du modèle                          | Modèles de reconnaissance et d’alignement : centaines de Mo à plusieurs Go | GPU conseillé, CPU possible mais lent | Code et poids séparés (vérifier chaque modèle, y compris restrictions non commerciales éventuelles)                           | Seulement avec poids préinstallés explicitement ; sinon téléchargement implicite à interdire | Non embarqué ; adaptateur local possible via runner séparé                |
| **TorchAudio forced alignment (MMS_FA / wav2vec2)**          | Bonne à très bonne sur parole et langues couvertes ; chant incertain                                              | Modèle d’alignement : ~1 Go ; PyTorch                                      | CPU ou GPU                            | Poids MMS souvent sous licence spécifique (vérifier avant usage, restrictions possibles) ; code PyTorch/TorchAudio à vérifier | Oui avec poids locaux explicites et PyTorch installé                                         | Adaptateur local possible ; poids/runtime hors dépôt                      |
| **aeneas**                                                   | Moyenne sur parole ; alignement par synthèse TTS/DTW, moins adapté aux mélismes chantés                           | Outils TTS + dépendances : dizaines à centaines de Mo                      | CPU                                   | Licence du projet et des voix TTS à vérifier (copyleft possible)                                                              | Oui avec voix/dépendances locales                                                            | Adaptateur local possible ; pas de poids dans le dépôt                    |
| **Modèle ONNX local générique** (aligneur phonétique ou CTC) | Variable selon modèle et langue ; doit être évalué sur chant réel                                                 | Quelques dizaines de Mo à plusieurs centaines de Mo                        | CPU (ONNX Runtime)                    | Licence propre au modèle : vérification obligatoire avant diffusion                                                           | Oui avec fichier ONNX local explicite                                                        | Adaptateur local possible ; `onnxruntime-web` reste absent du bundle web  |

### Choix retenu

1. **Défaut : déterministe DP**. Il couvre les critères hors modèle réel (syllabisation, fenêtres
   LRC/SRT, silences, notes répétées, mélismes, confiance, exports), reste léger, hors ligne, sans
   poids et reproductible. C’est le seul moteur utilisé par les tests et la validation versionnée.
2. **Extension : backend IA local optionnel** derrière le contrat ci-dessus, activé uniquement sur
   demande explicite et avec un modèle préinstallé hors dépôt. Aucun téléchargement automatique,
   aucun envoi d’audio ou de paroles, aucun poids versionné.
3. **Bundle web** : `onnxruntime-web`, tout code de modèle et tout fichier `.onnx`/`.pt`/`.safetensors`
   restent absents de `dist/` ; `npm run verify:release` le vérifie.

### Critères non vérifiés dans cet environnement

- Installation et exécution d’un vrai modèle/poids (MFA, WhisperX, MMS, aeneas, ONNX) : aucun modèle
  ni runtime n’est installé ni téléchargé ici.
- GPU CUDA/MPS réel : seuls des tests avec sondes/faux backend injectés sont exécutés.
- Précision sur de vrais enregistrements chantés sous droits : non disponible ; le corpus local
  reste synthétique et libre de droits.
- Les licences des poids candidats doivent être relues et confirmées avant toute distribution.
