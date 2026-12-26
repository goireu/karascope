# Journal des modifications

Toutes les dates sont au format AAAA-MM-JJ. Les versions suivent le versionnage sémantique à
partir de la version 1.0.0 ; aucun tag n’est créé automatiquement par le dépôt.

## [Non publié] — 2026-12-24

### Alignement syllabique des paroles sur les notes (#72 à #78)

#### Ajouté

- **Modèle de données syllabique rétrocompatible (#73)** : champ optionnel `alignment` dans
  `chart.json` (`schemaVersion` reste `1`, `alignment.version: 1`), validation stricte des clés,
  lignes/syllabes, `noteIndices`, `melisma`, confiances, bornes temporelles et de texte dans le
  miroir Python et `validateChart`, exposition par `songLoader` et helpers de session
  (`getAlignmentLine`, `getAlignedSyllables`, `summarizeAlignment`, `formatAlignmentSummary`),
  fixture partagée, tests et documentation [`docs/chart-format.md`](docs/chart-format.md).
- **Syllabisation multilingue déterministe (#74)** : module stdlib pur
  `tools/chart/karascope_chart/syllabify.py` avec offsets exacts (`text`/`start`/`end`/`wordIndex`),
  invariants de reconstruction sans perte, règles `fr`/`en`/`es`/`it`, repli par grappes pour
  `ja`/`zh`/`ar` et alphabets non latins, CLI autonome, `SYLLABIFIER_VERSION = "syllabify-v1"` et
  19 tests dédiés.
- **Aligneur déterministe syllabes-notes (#75)** : programme dynamique ordonné dans
  `tools/chart/karascope_chart/align.py` (fenêtres de ligne avec tolérance 0,15 s, mélismes
  consécutifs sans franchir un silence > 0,20 s, notes répétées distinctes, partage borné des notes
  courtes ≤ 0,25 s, confiance calculée, syllabes sans note sans invention), parseur unifié
  LRC/SRT filtré `lyrics.py`, options CLI françaises validées et intégration `auto-chart`
  (`chart.json`, `summary.json`, `manifest.json`, `report.md`).
- **Backend IA local optionnel et repli explicite (#76)** : protocole injectable
  `AlignmentBackend`, adaptateur `LocalAiAlignmentBackend` avec chemin de modèle explicite,
  device `auto/cpu/gpu/mps`, mode hors ligne imposé et sondes injectables ; repli automatique et
  traçable sur `deterministic-dp-v1` (`fallback: true`, `fallbackReason`, avertissements) dans le
  chart, le résumé, le manifeste, les journaux et le rapport ; étude comparative et limites dans
  [`docs/alignment-backends.md`](docs/alignment-backends.md). Aucun poids, réseau, `onnxruntime-web`
  ou Python dans le bundle web.
- **Mélismes et exports relisibles (#77)** : export `alignment.json` versionné
  (`format: karascope-alignment`, `formatVersion: 1`, résumé global et par ligne, écriture
  atomique, parseur/validateur strict), `lyrics-aligned.lrc` enrichi par balises de mots
  `<mm:ss.xxx>` avec métadonnées `[ti]`/`[ar]`/`[offset:0]` et repli LRC standard, couverture
  mélismes 2/3/5 notes, notes répétées, silence, note partagée, ponctuation/élision filtrée ;
  `--no-alignment` supprime les exports ; guide complet
  [`docs/lyrics-alignment.md`](docs/lyrics-alignment.md).
- **Corpus, métriques, documentation et import/affichage (#78)** : corpus synthétique séparé de
  **11 cas** dans `tools/chart/corpus/alignment/` (manifeste, LRC/SRT, annotations, provenance,
  droits, SHA-256, aucun audio ni œuvre protégée), script `tools/chart/evaluate_alignment.py`
  calculant précision/rappel/F1 d’affectation, exactitude par syllabe, mélismes, erreurs de bornes
  en ms et syllabes sans note ; rapports versionnés
  [`docs/lyrics-alignment-validation.md`](docs/lyrics-alignment-validation.md) et
  [`docs/lyrics-alignment-validation.json`](docs/lyrics-alignment-validation.json) régénérables
  (11/11 cas exacts, F1 1,000, 38/38 paires, 4/4 mélismes, 2/2 syllabes sans note, bornes 0 ms,
  0 erreur de schéma) ; résumé d’alignement affiché à l’import et en session ; guide, README,
  README outil et corpus mis à jour.

#### Tests et validation

- Suite Python stdlib (`python3 tools/chart/run_tests.py`, 143 tests) : modèle, syllabisation,
  aligneur, backend simulé/repli, exports et validation LRC/JSON, corpus et intégrité SHA-256,
  métriques, régénération rapports, CLI et liens documentaires.
- Contrats TypeScript/Vitest : `alignmentContract.test.ts` (CLI réelle → `validateChart` →
  `loadSessionSong`, exports relisibles, repli), `alignment.test.ts` (helpers de résumé),
  `ImportPage.test.tsx` et `SessionPage.test.tsx` (affichage du résumé, conservation du champ) ;
  parcours Chromium `e2e/lyrics-alignment.spec.ts` (import chart aligné + LRC enrichi, résumé en
  session, aucune erreur console) ; aucune nouvelle dépendance web.

#### Limites et validations non effectuées

- Le corpus est entièrement synthétique (paroles inventées, notes MIDI explicites) : aucune
  performance sur voix chantée réelle, aucun enregistrement sous droits annoté manuellement et
  aucune qualité perçue des frontières/mélismes sur voix humaine ne sont vérifiés.
- Aucun vrai modèle IA local, poids, runtime neuronal, GPU CUDA/MPS réel ni téléchargement réseau
  ne sont disponibles ici ; seuls le backend déterministe et des adaptateurs/sondes injectés sont
  testés. Ces critères restent explicitement non vérifiés dans le rapport #78.
- Les navigateurs autres que Chromium headless/Playwright et appareils physiques restent hors
  validation.

### Création automatique de partition et garde-fous (#65 à #71)

#### Ajouté

- **Séparation vocale Demucs réelle optionnelle (#66)** : adaptateur CLI `demucs`/`python -m
demucs` (modèle `htdemucs`) écrivant le stem voix et les stems `drums`/`bass`/`other`, cache
  SHA-256 incluant le device résolu, sélection `auto`/`cpu`/`gpu`/`mps` avec repli CPU explicite,
  `fallback`/`fallback_reason` dans le manifeste et messages français pour dépendance absente,
  poids indisponibles, stem vide ou échec Demucs ; sondes/runners injectables pour les tests.
- **F0 fine 25 ms (#67)** : pas par défaut 25 ms configurable de 10 à 100 ms, fenêtre 1024
  échantillons à 16 kHz et trames centrées, `f0.csv` à timestamps exacts, tests chiffrés
  220/440/880 Hz et glissando/vibrato à 25 ms, rapport comparatif
  [`docs/extraction-f0-backends.md`](docs/extraction-f0-backends.md) régénéré.
- **Segmentation et quantification fine (#68)** : hystérésis autour du demi-ton contre le vibrato,
  filtre médian, durée minimale, fusion de trou court (50 ms par défaut) préservant les notes
  répétées séparées, grille `--grid-ms`, confiance optionnelle par note dans le schéma
  `chart.json` (miroir Python + `validateChart`), métriques de durées/confiance/notes hors
  voisement dans `summary.json` et le manifeste.
- **Commande de bout en bout `auto-chart` (#69)** : mot-clé `auto-chart` (et alias
  `--auto-chart`), point d’entrée `auto-chart`, progression `[1/4]`–`[4/4]`, options françaises
  et codes de sortie 0/1/2, `report.md` lisible, manifeste enrichi (commande, moteurs, replis,
  sorties), tests CLI et contrat Vitest `validateChart` avec confiance.
- **Corpus et métriques auto-chart (#70)** : corpus enrichi à **10 extraits** avec trois cas de
  chant synthétiques (notes tenues, notes répétées, glissando), provenance/droits/annotations/
  SHA-256, script `evaluate_auto_chart.py` mesurant à 25 ms précision, rappel, F1, erreurs de
  début/fin et stabilité de hauteur, seuils proposés et distinction des moteurs ; rapports
  versionnés [`docs/auto-chart-validation.md`](docs/auto-chart-validation.md) et
  [`docs/auto-chart-validation.json`](docs/auto-chart-validation.json).
- **Documentation et garde-fous (#71)** : guide français complet
  [`docs/auto-chart.md`](docs/auto-chart.md) (prérequis, extras sans casser le mode stdlib,
  commande, options 25 ms/séparation/device, tutoriel exécuté, import Karascope, licences des
  codes et poids, droits des audios/paroles, dépannage, limites), mises à jour README,
  `tools/chart/README.md`, `corpus/README.md`, `docs/creating-charts.md` et
  `docs/chart-format.md` ; `verify:release` refuse désormais aussi les poids/modèles (`.pt`,
  `.pth`, `.ckpt`, `.safetensors`, `.h5`, `.tflite`, `.pb`, `.bin`, `.pkl`/`.pickle`, dossiers
  `models`/`weights`/`poids`/`checkpoints`) dans `dist/`.

#### Tests et validation

- Suite Python stdlib (`python3 tools/chart/run_tests.py`, 77 tests) : séparation réelle simulée
  par injection, cache/MPS/GPU, F0 25 ms, segmentation notes tenues/répétées/vibrato/glissando,
  CLI `auto-chart`, corpus, cohérence et absence de NaN/Inf des rapports versionnés, guide et
  chemins documentaires.
- Contrat TypeScript/Vitest étendu (`src/song/extractionContract.test.ts`) : `chart.json`
  produit par `auto-chart` accepté par `validateChart`, `confidence` optionnelle validée.

#### Limites et validations non effectuées

- `uv` est absent : les commandes `uv run ...` n’ont pas été exécutées.
- Les vrais backends Demucs `htdemucs`, torchcrepe et librosa.pyin, les poids, téléchargements
  réseau, GPU CUDA et MPS réels ne sont pas disponibles ici ; les mesures portent sur les moteurs
  déterministes `crepe-reference`/`pyin-reference` et le repli simulé `simulated`.
- Aucun enregistrement humain réel sous droits ni annotation manuelle ; le corpus reste
  majoritairement synthétique et les seuils sont à recalibrer sur audio réel.

### Import SRT et filtrage des paroles

#### Ajouté

- **Import de paroles SRT** : l’étape 2 de `/import` accepte `.srt` en plus de `.lrc` (sélecteur
  `accept`, libellés/aide français, validation taille 2 Mo/type, erreurs claires `SRT_INVALID`,
  `SRT_TOO_LONG`, `LYRICS_FORMAT`). Détection par extension `.lrc`/`.srt` prioritaire, puis par
  contenu (`-->` SRT ou crochets LRC) pour une extension neutre ; le comportement LRC existant
  reste intact (`parseLrc`, `parseLrcFile`, métadonnées, offset, mots horodatés).
- **Parseur SRT robuste** (`src/song/srt.ts`) : numéros de séquence optionnels, timestamps
  `HH:MM:SS,mmm` et variante point, BOM/CRLF/CR/LF, réglages après la flèche ignorés, texte
  multi-lignes, entrées vides, fins de fichier sans saut de ligne, chevauchements et tri
  chronologique stable, fins de cue conservées (`LyricsLine.end`, `lyricsLines` en IndexedDB),
  conversion en LRC `[mm:ss.mmm]` filtré, erreurs explicites pour fichier vide, aucun cue ou
  timestamp invalide.
- **Filtrage des paroles** (`src/song/lyricsFilter.ts`, moteur pur) appliqué aux imports SRT, LRC
  (lignes et mots), à l’assistant tap-to-sync (collage et export `.lrc`) et au chargement de
  session : conservation des lettres Unicode (accents, ligatures, alphabets non latins), marques
  combinantes, chiffres, ponctuation Unicode et espaces normaux ; retrait des emojis et séquences
  composées (ZWJ, peau, drapeaux, keycaps, sélecteurs de variation), pictogrammes, symboles
  décoratifs/monétaires/mathématiques, contrôles/invisibles et balises de style (`<i>`,
  `<font …>`, `{\an8}`) avec décodage préalable des entités HTML ; lignes devenues vides
  supprimées et espaces normalisés.
- **Documentation dédiée** : [`docs/import-srt-filtrage.md`](docs/import-srt-filtrage.md) (formats,
  détection, erreurs, règles exactes de filtrage, limites), section SRT et exemple exécutable dans
  [`docs/chart-format.md`](docs/chart-format.md), mises à jour README, aide d’import et
  [`docs/bibliotheque-import-limites.md`](docs/bibliotheque-import-limites.md).

#### Tests et validation

- Tests unitaires exhaustifs du filtre (`lyricsFilter.test.ts`), du parseur SRT (`srt.test.ts`), du
  filtrage LRC et de l’assistant (`lrc.test.ts`, `lrcSync.test.ts`), de l’import/détection
  (`import.test.ts`), du chargement session (`songLoader.test.ts`), des parcours UI
  (`ImportPage.test.tsx`, `ImportLrcAssistant.test.tsx`) et un parcours E2E Chromium
  (`e2e/import-srt.spec.ts`) couvrant import SRT filtré, erreurs SRT et non-régression LRC.
- Aucune nouvelle dépendance, aucune requête réseau, interface française et accessible.

### Évolutions après la v1.0 (#59 à #64), locale et optionnelle

#### Ajouté

- **Score de justesse et combo (#59)** : moteur pur `src/session/scoring.ts` (100 points par trame
  cible dans la tolérance, moyenne par phrase, combo cassé par erreur ou note manquée, silences
  neutres, tolérance/octave pris en compte), panneau `ScorePanel` mis à jour sans re-render React
  par trame avec icônes et libellés non colorés.
- **Résumé de fin de chanson (#60)** : écran `SummaryPanel` avec score, temps juste, meilleure
  série, notes manquées, jusqu’à trois passages sous 70 % (position + libellé), aperçu SVG par
  formes distinctes, état sans voix fiable, actions Rejouer et Retour à l’accueil.
- **Affichage optionnel du score et du résumé (#59, #60)** : préférence locale `showScore`
  persistée par appareil (activée par défaut), case accessible dans **Réglages → Affichage**
  masquant `ScorePanel` et `SummaryPanel` sans bloquer la session standard ni modifier les autres
  fonctionnalités.
- **Transposition ±6 demi-tons (#61)** : pitch shift local hors ligne WSOLA + rééchantillonnage
  à tempo et durée constants, notes et courbe F0 décalées sans modifier le chart, échange de
  tampon à position constante avec fondu 12 ms et 0 ms de latence ajoutée, repli français, script
  `npm run measure:transpose` et artefact
  [`docs/transpose-validation.json`](docs/transpose-validation.json).
- **Assistant LRC tap-to-sync (#62)** : collage des paroles, horodatage depuis l’horloge audio
  avec écart minimal 0,05 s, ajustement fin 0,05 s, prévisualisation, raccourci `T`, export
  `[mm:ss.xx]` relu par `parseLrc`, application et persistance IndexedDB via l’import existant,
  annulation et état audio sans parole.
- **Boucle A-B (#63)** : points A/B avec validation d’ordre, raccourcis `A`/`B`/`X`, retour à A
  après compte à rebours 3-2-1 et fondu 12 ms, gestion pause/reprise/recherche/effacement/fin,
  persistance pendant la session, marqueurs non colorés A triangle/trait continu et B
  carré/pointillés.
- **Enregistrement local de la performance (#64)** : capture voix seule via `MediaRecorder` sur le
  flux micro de la session, indicateur textuel `● REC`, arrêt automatique (pause, fin, perte micro,
  onglet masqué, sortie), résultat en URL Blob locale avec écoute et téléchargement, effacement
  après confirmation, note de confidentialité et repli sans `MediaRecorder`.

#### Documentation et tests

- README, [`docs/evolutions-v1.1.md`](docs/evolutions-v1.1.md), limites et accessibilité mis à
  jour ; nouveaux tests unitaires, contrôleur/UI et E2E Chromium (`e2e/evolutions.spec.ts`).

#### Limites et validations non effectuées

- Validation uniquement sous Chromium headless avec micro factice : micro/casque physiques,
  qualité perçue de l’enregistrement et de la transposition, absence de clic sur matériel réel,
  Firefox/Edge/Safari desktop/iOS/Android physiques, lecteurs d’écran réels et daltonisme outillé
  restent **non testés** (critères non cochés dans [`docs/evolutions-v1.1.md`](docs/evolutions-v1.1.md)).
- L’enregistrement est limité à la voix seule (pas de mix musique) et au format produit par le
  `MediaRecorder` du navigateur ; aucune sauvegarde en bibliothèque ni historique entre sessions.

### Extraction de mélodie par CLI (#52 à #58), hors application web

#### Ajouté

- **CLI `tools/chart` (#52)** : squelette Python 3.11+ sans dépendance obligatoire, `pyproject.toml`
  racine (`uv run extract`) et lanceur de secours `python3 tools/chart/extract.py`, configuration,
  journalisation, manifeste et job CI Python.
- **Séparation du stem voix (#53)** : Demucs optionnel, cache SHA-256, repli CPU, backend simulé
  déterministe et traitement par segments pour les longs fichiers.
- **Extraction F0 CREPE/pYIN (#54)** : backends optionnels réels et moteurs déterministes intégrés
  `crepe-reference`/`pyin-reference`, `f0.csv` trié, rapport comparatif
  [`docs/extraction-f0-backends.md`](docs/extraction-f0-backends.md).
- **Quantification et export (#55)** : paramètres versionnés, filtre médian anti-vibrato,
  suppression des glitches < 80 ms, fusion des segments contigus, `chart.json` validé par un test
  de contrat avec `validateChart`, `summary.json`, `f0.csv`, paroles LRC et `pitchCurve` optionnelle.
- **Corpus et validation (#56)** : corpus local libre de droits de 7 extraits
  ([`tools/chart/corpus/manifest.json`](tools/chart/corpus/manifest.json)), 6 WAV synthétiques
  déterministes, évaluation précision/rappel/F1 à ±50 cents et ±100 ms, rapport
  [`docs/extraction-validation.md`](docs/extraction-validation.md) avec seuils et limites.
- **Guide de création de partitions (#57)** : sources, droits, tutoriel CLI jusqu’à un `chart.json`
  validé, checklist d’écoute/relecture et retouches du schéma dans
  [`docs/creating-charts.md`](docs/creating-charts.md).
- **Étude navigateur WASM/ONNX/WebGPU (#58)** : comparaison des architectures, tailles, temps,
  mémoire et mobile dans [`docs/research/browser-melody-extraction.md`](docs/research/browser-melody-extraction.md),
  recommandation **NO-GO** et garde-fous `verify:release` contre `tools/chart`, `.py`, `.onnx` et
  `.wasm` dans `dist/`.

#### Limites et validations non effectuées

- `uv` est absent de cet environnement : `uv run extract` n’a pas été exécuté ; le lanceur
  `python3 tools/chart/extract.py` et la suite Python stdlib (54 tests) sont validés.
- Les vrais backends Demucs `htdemucs`, torchcrepe et librosa.pyin, les GPU, les poids Demucs et
  les téléchargements de modèles n’ont pas été testés ; les mesures portent sur les moteurs
  déterministes intégrés et la séparation simulée.
- Le corpus est majoritairement synthétique ; aucun enregistrement réel sous droits ni navigation
  réelle Chrome/Firefox/Safari/mobile n’a été mesuré.

## [1.0.0] — 2026-12-24

Épopée « Mobile, compatibilité, documentation et publication v1.0 » (#44 à #51).

### Ajouté

- **Vue mobile compacte (#44)** : sous 768 px ou en paysage de téléphone, une seule ligne de
  paroles, couloir de 2 s, note géante, transport adapté, cibles tactiles de 44 px, safe areas
  (encoches) et correction du débordement ; le rendu desktop ≥ 768 px reste inchangé.
- **Performance mobile, Wake Lock et orientation (#45)** : canvas plafonné à un DPR de 1,5,
  dessin plafonné à 30 fps en mouvement réduit, suggestion discrète de paysage en portrait,
  Wake Lock tolérant aux échecs (demandé en lecture, libéré en pause/fin, réacquis à la reprise),
  profil de mesure mobile et rapport [`docs/mobile-performance.md`](docs/mobile-performance.md).
- **Latence et périphériques mobiles (#46)** : bornes −400 à +400 ms par pas de 10 ms sur mobile
  (contre −300 à +300 ms par pas de 5 ms sur ordinateur), détection par capacités/pointeur,
  curseur compact dans le transport, aide filaire/Bluetooth et protocole d’alignement.
- **Compatibilité Safari/iOS (#47)** : repli `webkitAudioContext`, reprise des contextes
  `suspended`/`interrupted`, déverrouillage sur geste utilisateur, gestion des changements de
  permission et des interruptions micro (`AUDIO_INTERRUPTED`), détection de capacités sans test
  d’agent utilisateur et encart `CapabilityNotice` ; documentation
  [`docs/safari-compatibilite.md`](docs/safari-compatibilite.md) (validation réelle non effectuée).
- **Documentation utilisateur (#48)** : README français orienté usage, confidentialité,
  navigateurs, casque/latence/Bluetooth, import, mobile, limites et crédits.
- **Formats chart.json et LRC (#49)** : [`docs/chart-format.md`](docs/chart-format.md) avec
  schéma, unités, deux exemples JSON complets, exemples LRC standard/enrichi, erreurs françaises
  et test exécutable des exemples.
- **Matrice de tests manuels et publication v1.0 (#50)** :
  [`docs/test-matrix-v1.md`](docs/test-matrix-v1.md) (scénarios numérotés, protocole d’alignement
  en trois essais avec seuil 60 ms, checklist de publication et décision de tag).
- **Build de production statique v1.0 (#51)** : base Vite configurable (`KARASCOPE_BASE` /
  `--base`), routeur et manifeste compatibles sous-chemin, liens `index.html` en `%BASE_URL%`,
  service worker et enregistrement adaptés à la base, version 1.0.0, scripts
  `verify:release` et `check:reproducible`, documentation
  [`docs/publication-v1.md`](docs/publication-v1.md).

### Modifié

- Version portée à `1.0.0` (`package.json`, `package-lock.json`) et pied de page `v1.0`.
- Le script `measure:session` accepte `--profile=mobile` (viewport 390×844, DPR 3, tactile) en
  plus du profil desktop.
- Les tests E2E couvrent la vue compacte mobile, les safe areas, le paysage, le DPR mobile et la
  latence ±400 ms ; la CI inchangée exécute lint, formatage, tests, build et E2E Chromium.

### Limites et validations non effectuées

- Seuls Chromium headless/Playwright et l’émulation mobile ont été exécutés dans cet
  environnement Linux. Firefox, Edge, Safari desktop/iOS, Android physique, micros/casques réels
  et Lighthouse restent **non validés** ; les critères correspondants ne sont pas cochés et aucun
  tag n’est créé.
- La batterie et les FPS sur GPU mobile réel ne sont pas mesurés (valeurs émulées uniquement).

## [0.4.0] — 2026-12-23

Épopée « Bibliothèque, import & réglages » (#37 à #43) : accueil et bibliothèque locale, assistant
d’import audio/LRC/chart/MIDI, réglages appliqués en direct, onboarding, gestion du stockage et
PWA hors-ligne (manifeste, service worker explicite, invite de mise à jour).

## [0.3.0] — 2026-12-23

Épopée « Session karaoké & visualisation » (#24 à #36) : écran Session, couloir Canvas, paroles,
justesse, transport, E2E micro factice, qualité, accessibilité et performances.

## [0.2.0] — 2026-12-23

Épopée « Moteur audio & détection de hauteur » (#15 à #23) : capture micro, AudioWorklet, YIN,
post-traitement, transport, latence, Tuner, réglages audio et étude CREPE (no-go).

## [0.1.0] — 2026-12-23

Socle initial (#1 à #14) : shell React accessible, CI, modèle de partition, parseur LRC, démo
« Au clair de la lune », stockage IndexedDB et préférences locales.
