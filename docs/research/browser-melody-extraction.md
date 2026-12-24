# Étude #58 — Analyse locale de mélodie dans le navigateur (WASM/ONNX/WebGPU)

- **Statut** : rapport d'étude versionné. **Aucun code expérimental, modèle, runtime WASM/ONNX ou
  dépendance d'analyse n'est ajouté à l'application, au bundle ou à `package.json`.**
- **Date des mesures locales** : 24 décembre 2026.
- **Périmètre** : évaluer l'opportunité de déplacer tout ou partie de l'extraction de mélodie
  (séparation, F0, quantification, export `chart.json`) dans le navigateur, en complément ou à la
  place de la CLI Python locale `tools/chart`.
- **Décision** : **NO-GO** pour une intégration dans l'application ou le bundle de Karascope v1.0.
  Conditions de réouverture et risques en section 8.

## 1. Résumé exécutif

L'analyse locale dans le navigateur a un attrait évident pour un projet local-first : l'audio ne
quitte déjà jamais l'appareil avec la CLI, mais une exécution dans l'onglet éviterait d'installer
Python. Les mesures disponibles montrent cependant un coût disproportionné dès qu'on veut une
qualité utile sur une voix chantée :

- **F0 seule avec YIN/pYIN** : très légère (quelques kilo-octets de code, pas de modèle) et rapide
  (facteur temps réel ≈ 18,8× pour le YIN de l'application selon l'étude #23, soit ≈ 3,2 s de calcul
  par minute d'audio au pas de 21,3 ms, ≈ 6,8 s/min estimé au pas de 10 ms). Mais elle ne sépare
  pas la voix et reste limitée en bruit fort.
- **F0 avec CREPE `tiny` ONNX Runtime Web WASM** : 16,86 Mo bruts (3,85 Mo en Brotli) à charger,
  ≈ 0,24–0,26 s de création de session en local dans Node, +94 Mio de RSS stable et jusqu'à
  +147 Mio en lot (mesures #23), pour ≈ 30,5 s de calcul par minute d'audio en WASM mono-thread.
- **CREPE `full`** : 103,9 Mo bruts (65,4 Mo Brotli), ≈ 542 s de calcul par minute (≈ 9 min de
  calcul pour 1 min d'audio) et +324 à +332 Mio de RSS stable : inutilisable pour une application
  web grand public.
- **Séparation de stems dans le navigateur** : Demucs est un modèle PyTorch/Python lourd, sans
  portage navigateur maintenu ni poids dont la licence de redistribution soit clairement vérifiée ;
  aucun modèle de séparation léger n'a été mesuré, dimensionné ou vérifié en licence dans cette
  étude. La chaîne complète automatique (séparation + F0 + quantification) n'est donc pas
  réaliste dans le bundle v1.0.
- La CLI locale mesurée sur la démo de référence de 45 s traite l'extrait en **3,72 s** avec
  `crepe-reference` + séparation simulée (≈ 4,96 s/min) et **6,34 s** avec `pyin-reference`
  (≈ 8,45 s/min), sans aucun téléchargement de modèle. Ces moteurs sont déterministes, pas les
  réseaux réels (voir section 3).

La recommandation est donc de conserver la CLI `tools/chart` hors application et de ne rien
embarquer dans le bundle v1.0.

## 2. Architectures évaluées et dépendances

### Architecture A — F0 seule dans le navigateur avec YIN/pYIN léger (sans séparation)

Flux : `decodeAudioData` / `OfflineAudioContext` → rééchantillonnage 16 kHz dans un Web Worker →
détecteur YIN/pYIN (portage JS/WASM du détecteur YIN existant ou pYIN type librosa) → quantificateur
JS (mêmes règles que #55 : voisement, médiane, fusion, glissements < 80 ms) → génération de
`chart.json` / JSON téléchargeable.

- **Dépendances** : aucune dépendance npm lourde ; le détecteur YIN existe déjà en TypeScript dans
  `src/audio/` (licence du projet, aucune licence tierce inventée) et un portage WASM compact
  resterait du code maison à maintenir. pYIN nécessiterait un portage ou un binaire WASM dont la
  licence doit être vérifiée (librosa est ISC côté Python, mais un portage WASM tiers n'est pas
  vérifié ici).
- **Taille** : quelques dizaines de Ko de JavaScript/WASM au plus, pas de modèle ni de poids ;
  négligeable devant le bundle actuel de l'application.
- **Chargement** : quasi instantané (pas de téléchargement), estimation < 0,1 s de plus pour le
  code et le Worker ; non mesuré dans un onglet réel.
- **Analyse par minute** : YIN Karascope mesuré dans #23 à 1,13 ms par trame à 48 kHz, hop 1024
  (46,9 trames/s) → ≈ 53 ms par seconde d'audio → **≈ 3,2 s/min**. À 10 trames/s (pas 10 ms), le
  même coût par trame donnerait **≈ 6,8 s/min** (estimation). Un WASM SIMD pourrait réduire ce
  coût, non mesuré.
- **Mémoire** : très faible (pas de session ONNX) ; estimation < 10 Mio de mémoire de travail hors
  navigateur et application, non mesurée dans un onglet.
- **Avantages** : hors-ligne immédiat, mobile envisageable, confidentialité totale, aucune
  licence tierce nouvelle.
- **Limites** : ne sépare pas une voix mixée ; robustesse limitée en bruit fort (à 0 dB de SNR,
  YIN ne fournit que 7,1 % de trames fiables selon #23) ; ne répond donc pas au cas d'usage
  principal « enregistrement complet avec accompagnement ». Utile seulement si l'utilisateur
  fournit déjà un stem voix ou un enregistrement a cappella.

### Architecture B — F0 seule avec CREPE `tiny` ONNX dans le navigateur (sans séparation)

Flux : décodage audio → rééchantillonnage 16 kHz → préparation des trames de 1 024 échantillons
au pas de 160 (10 ms) dans un Web Worker → inférence CREPE `tiny` ONNX via `onnxruntime-web` WASM
(ou WebGPU si disponible) → décodage des 360 bins de probabilités → quantification JS → chart.

- **Dépendances** : `onnxruntime-web` (MIT, paquet npm décompressé ≈ 150,6 Mo mesuré dans #23,
  dont seuls quelques fichiers WASM/JS minimaux sont nécessaires au runtime), modèle CREPE `tiny`
  ONNX (export/origine MIT : CREPE Jong Wook Kim, torchcrepe Max Morrison, ailia-models, dépôt
  `UAI-Software/crepe-onnx` ; empreinte SHA-256 `91fc2a…` vérifiée dans #23). Le modèle ne doit
  jamais être téléchargé silencieusement depuis un CDN tiers ; il faudrait le versionner ou
  demander un consentement explicite avec vérification de hash.
- **Taille** : 1 955 762 o (modèle) + 14 848 852 o (`ort-wasm-simd-threaded.wasm`) + 53 725 o
  (`ort.wasm.min.mjs`) = **16,86 Mo bruts**, **3,85 Mo en Brotli** pour le premier chargement
  (mesures #23). Variante `full` : 88 984 790 o + runtime ≈ **103,9 Mo bruts / 65,4 Mo Brotli**.
- **Chargement** : création de session mesurée en Node local dans #23 : ≈ 0,24–0,26 s pour `tiny`,
  ≈ 0,34–0,44 s pour `full`, hors téléchargement réseau et hors navigateur. Avec une hypothèse
  explicite de 10 Mbit/s effectifs, 16,86 Mo prendraient ≈ 13,5 s et 3,85 Mo compressés ≈ 3,1 s
  (estimation réseau, non mesurée en navigateur).
- **Analyse par minute** : WASM mono-thread Node 26.15.1, aarch64 : ≈ 5,08 ms/trame pour `tiny`
  (médiane), soit **≈ 30,5 s/min** (facteur temps réel ≈ 2,0) ; `full` ≈ 90,25 ms/trame, soit
  **≈ 542 s/min** (≈ 9 min de calcul pour 1 min d'audio). WebGPU et le multi-thread WASM n'ont pas
  été mesurés ; le multi-thread exige `SharedArrayBuffer` et des en-têtes COOP/COEP absents de
  `vite.config.ts`.
- **Mémoire** : `tiny` +94 Mio de RSS stable et jusqu'à +147 Mio avec un lot de 181 trames (pic
  ≈ 197 Mio) dans Node ; `full` +324 à +332 Mio stable, pic ≈ 473 Mio (mesures #23). Ceci s'ajoute
  au navigateur, à React, au Canvas et au Worker ; aucune mesure dans un onglet réel n'a été faite.
- **Avantages** : nettement plus robuste que YIN en bruit fort (100 % de trames voisées à 0 dB de
  SNR sur le sinus synthétique pour `tiny`, médiane 2,5 cents en #23) ; API unique pour plusieurs
  navigateurs via WebAssembly.
- **Limites** : toujours pas de séparation de stems ; 3,85 Mo Brotli ajoutés au premier chargement
  ou à un téléchargement explicite ; ~50 % d'un cœur en continu pour le temps réel à 10 ms de pas
  (facteur ≈ 2,0) ; licence des poids et notices à conserver ; WebGPU non testé et support
  hétérogène (surtout iOS/Firefox).

### Architecture C — Chaîne complète dans le navigateur (séparation + F0 + quantification)

Flux : décodage → **séparation de sources** (Demucs ou modèle ONNX de séparation) → F0 (CREPE
`tiny` ou YIN/pYIN) → quantification JS → chart. La séparation devrait tourner dans un Worker
dédié, idéalement avec WebGPU, et les stems transiter par transfert de buffers.

- **Dépendances** : runtime ONNX/WASM ou WebGPU, modèle de séparation lourd, modèle F0, code de
  quantification. Demucs (`htdemucs`) est distribué comme code Python/PyTorch ; son README indique
  lui-même 3 à 7 Go de mémoire GPU selon les réglages, et son dépôt ne fournit pas de licence
  séparée explicite pour les poids (voir `tools/chart/README.md`). Aucun modèle de séparation
  léger n'a été identifié avec taille, licence et performances vérifiées dans cette étude hors
  ligne ; aucune mesure navigateur n'a été réalisée.
- **Taille et temps** : non mesurés pour la séparation ; à titre de borne basse, la F0 CREPE `tiny`
  représente déjà 16,86 Mo bruts et ≈ 30,5 s/min, et une séparation neuronale ajouterait un modèle
  de plusieurs dizaines de Mo, plusieurs passes de calcul et une mémoire bien supérieure. Le
  chargement mobile et le premier rendu deviendraient incompatibles avec la sobriété visée.
- **Verdict** : architecture non réaliste pour la v1.0, et impossible à recommander sans modèle de
  séparation léger licencié, mesures navigateur réelles et budget mémoire mobile.

## 3. Comparaison à la CLI sur l'extrait de référence

Extrait de référence : la démo « Au clair de la lune » (`public/demo/au-clair-de-la-lune.wav`, 45 s, 48 kHz mono, mélodie guide +
accompagnement synthétisés, domaine public). Mesures locales du 24/12/2026, machine Linux arm64
(6 processeurs logiques, ≈ 3,7 Go de RAM, sans GPU), Python 3.13.5, avec la CLI `tools/chart` et
ses moteurs déterministes intégrés (les vrais torchcrepe/librosa/Demucs ne sont pas installés) :

| Implémentation                                              | Périmètre                                      | Taille des artefacts            | Chargement / session                                                          | Analyse par minute d'audio                                                         | Source                                                                       |
| ----------------------------------------------------------- | ---------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| CLI `crepe-reference` + séparation simulée                  | 45 s complètes, sortie `chart.json` + `f0.csv` | 0 modèle ; code Python standard | inclus dans le démarrage Python (< 0,1 s)                                     | **3,72 s mur** pour 45 s ≈ **4,96 s/min** (F0 seul 3,22 s ≈ 4,29 s/min ; 37 notes) | mesure locale du 24/12/2026, sortie `[INFO] F0 : 4500 trames ... en 3.218 s` |
| CLI `pyin-reference` + séparation simulée (cache réutilisé) | 45 s complètes                                 | 0 modèle                        | démarrage Python < 0,1 s                                                      | **6,34 s mur** pour 45 s ≈ **8,45 s/min** (F0 seul 6,27 s ≈ 8,36 s/min ; 57 notes) | mesure locale du 24/12/2026                                                  |
| Navigateur A : YIN existant (JS/AudioWorklet)               | F0 seule, pas de séparation                    | quelques Ko                     | quasi nul                                                                     | ≈ **3,2 s/min** au pas 21,3 ms (mesuré #23) ; ≈ **6,8 s/min** estimé au pas 10 ms  | #23, `docs/research/crepe-wasm-onnx.md`                                      |
| Navigateur B : CREPE `tiny` ONNX WASM mono-thread           | F0 seule, pas de séparation                    | 16,86 Mo bruts / 3,85 Mo Brotli | session locale ≈ 0,24–0,26 s (Node) ; réseau ≈ 3,1 s à 10 Mbit/s (estimation) | **≈ 30,5 s/min** (5,08 ms/trame)                                                   | #23 (mesures Node WASM)                                                      |
| Navigateur B : CREPE `full` ONNX WASM mono-thread           | F0 seule                                       | 103,9 Mo bruts / 65,4 Mo Brotli | session ≈ 0,34–0,44 s (Node)                                                  | **≈ 542 s/min** (90,25 ms/trame)                                                   | #23                                                                          |
| Navigateur C : séparation + F0 complète                     | séparation non mesurée                         | > dizaines de Mo (non mesuré)   | non mesuré                                                                    | non mesuré ; au minimum le coût F0 ci-dessus                                       | estimation/absence de modèle vérifié                                         |

Lecture : la CLI `crepe-reference` est ici **plus rapide par minute** que CREPE `tiny` dans le
navigateur, car elle utilise un algorithme spectral pur Python sans runtime WASM ni modèle, et
elle tourne nativement. Cette comparaison ne dit rien de la qualité des vrais réseaux
torchcrepe/librosa (non installés) ; elle montre que le navigateur n'apporte pas de gain de
performance pour notre cas d'usage fichier, tout en ajoutant 16,86 Mo et la gestion d'un modèle.

## 4. Mémoire, compatibilité et mobile

- **Mémoire** : les mesures #23 donnent +94 Mio de RSS stable (pic 197 Mio) pour CREPE `tiny` et
  +324 à 332 Mio (pic 473 Mio) pour `full`, hors navigateur et hors application. Sur un
  smartphone à 4 Go de RAM ou moins, `full` est exclu et `tiny` s'ajoute à un onglet qui doit déjà
  porter React, le Canvas, l'audio et le service worker ; la pression mémoire peut provoquer le
  rechargement de l'onglet. Les mesures réelles Chrome/Firefox/mobile n'ont pas pu être faites.
- **Compatibilité** : WebAssembly SIMD est nécessaire au runtime `onnxruntime-web` ; le
  mono-thread évite `SharedArrayBuffer` et COOP/COEP, mais limite le débit. Le multi-thread exige
  des en-têtes d'isolation cross-origin non configurés dans `vite.config.ts` et complique le
  déploiement statique. WebGPU est expérimental ou absent selon navigateur/OS (notamment Firefox
  et iOS Safari), et aucun chemin WebGPU n'a été mesuré. Aucun Chrome/Firefox/Safari réel n'a été
  testé dans cette étude (seul le Chromium headless Playwright de l'environnement E2E existe ;
  Firefox, Safari et mobile physique sont absents).
- **Mobile** : latence de chargement, téléchargement de 3,85 Mo Brotli, batterie, échauffement et
  mémoire rendent une exécution systématique inadaptée ; un mode optionnel explicite et un plafond
  mémoire seraient indispensables avant toute expérimentation.
- **Hors-ligne et confidentialité** : l'audio resterait dans l'appareil (bon point confidentialité),
  mais un modèle tiers devrait être soit embarqué (alourdit le bundle et la PWA), soit téléchargé
  sur action explicite avec vérification SHA-256 et stockage Cache Storage. Karascope n'a
  aujourd'hui aucun téléchargement de modèle et son service worker ne précache que la coque et la
  démo. Les licences des poids/runtimes devraient être conservées dans la distribution.

## 5. Coûts d'intégration et de maintenance

- Ajouter `onnxruntime-web` installerait ≈ 150,6 Mo dans `node_modules` et obligerait à configurer
  finement le chemin du WASM externe pour ne pas publier 140 Mo d'artefacts inutiles ; le premier
  chargement gagnerait 16,86 Mo bruts / 3,85 Mo Brotli (ou 103,9 Mo / 65,4 Mo pour `full`).
- Il faudrait écrire et maintenir : décodage/rééchantillonnage, Worker d'inférence, file de trames,
  quantification JS (portage des règles #55), export `chart.json`, gestion d'erreurs et repli YIN,
  tests navigateur et suivi des licences/modèles. C'est une seconde implémentation à maintenir en
  parallèle de la CLI Python.
- Les tests E2E Playwright ne peuvent pas valider WebGPU, Firefox, Safari ni mobile réel avec les
  seuls outils disponibles ici.

## 6. Recommandation explicite

**NO-GO** pour ajouter l'analyse de mélodie (séparation et/ou F0) dans l'application ou le bundle
Karascope v1.0. La CLI locale `tools/chart` reste l'outil d'extraction hors application ; aucun
code expérimental, modèle, `onnxruntime-web`, WASM ou ONNX n'entre dans `src/`, `public/`,
`dist/` ou `package.json`.

Conditions et risques associés :

- **Ce qu'il faudrait pour rouvrir le sujet** : une décision produit explicite ; un mode
  optionnel **hors bundle initial**, avec consentement de téléchargement et vérification SHA-256 ;
  périmètre limité d'abord à une **voix isolée fournie par l'utilisateur** (architecture A ou B
  sans séparation) ; modèle épinglé et licences vérifiées en conservant les notices ; mesures
  réelles Chrome, Firefox, Safari/iOS et Android sur appareils physiques ; plafond mémoire et CPU,
  repli YIN, et tests hors-ligne Service Worker/Cache Storage.
- **Risques** : explosion de la taille du bundle et du temps de premier chargement ; pression
  mémoire et batterie sur mobile ; incompatibilités WebGPU/WebAssembly selon navigateur ; poids et
  runtime dont les licences doivent être maintenues et vérifiées ; dérive de qualité entre la CLI
  Python et le portage navigateur ; faux sentiment de « tout automatique » alors que la séparation
  de stems reste le maillon non résolu.
- **Séparation de sources** : à réévaluer séparément seulement si un modèle léger (ONNX/WASM ou
  WebGPU), sa licence de redistribution et ses performances/mémoire sont documentés et mesurés sur
  mobile. En l'état, Demucs doit rester dans l'environnement Python optionnel de `tools/chart`.

## 7. Vérification de non-intégration dans le bundle

- Aucun fichier `.onnx`, `.wasm` expérimental, code Python `tools/chart` ou dépendance
  `onnxruntime-web` n'est ajouté à l'application.
- `npm run verify:release` refuse désormais les fichiers `tools/chart`, `.onnx`, `.wasm` et `.py`
  dans `dist/`, en plus des secrets, fixtures, sources et source maps (test ajouté dans
  `scripts/verify-release.test.mjs`).
- Le seul rapport ajouté au dépôt est ce document Markdown ; le prototype de mesure #23 reste
  hors dépôt (`/tmp/opencode/crepe-wasm-onnx-spike`).

## 8. Sources et références

- Rapport #23 : [`docs/research/crepe-wasm-onnx.md`](crepe-wasm-onnx.md) — mesures Node/WASM des
  modèles CREPE `tiny`/`full`, tailles, latences, mémoire, licences MIT de la chaîne CREPE et
  `onnxruntime-web`, limites navigateur explicites.
- Mesures CLI locales du 24/12/2026 : commandes `python3 tools/chart/extract.py
public/demo/au-clair-de-la-lune.wav --out … --separation simulated --backend crepe|pyin`,
  sorties `[INFO] F0 : 4500 trames ...` et temps muraux 3,72 s / 6,34 s (section 3).
- `tools/chart/README.md` — licences Demucs (MIT), poids Demucs à vérifier avant distribution,
  CREPE/torchcrepe (MIT), librosa (ISC).
- `docs/research/crepe-wasm-onnx.md` section 9 — références CREPE, torchcrepe, onnxcrepe,
  ailia-models, UAI-Software, `onnxruntime-web`.
- Non vérifié dans cet environnement : navigateurs Chrome/Firefox/Safari réels, WebGPU,
  AudioWorklet navigateur pour l'extraction, mémoire d'un onglet, mobile physique, modèles de
  séparation légers et téléchargement de poids.
