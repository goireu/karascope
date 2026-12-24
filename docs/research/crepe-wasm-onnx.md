# Étude #23 — Exploration CREPE WASM/ONNX pour environnements bruités

- **Statut** : rapport d’étude versionné, aucune intégration ni dépendance ajoutée au projet.
- **Date des mesures** : 24 décembre 2026.
- **Périmètre** : évaluer l’opportunité d’utiliser CREPE (WASM/ONNX) à la place ou en complément de YIN/McLeod dans Karascope, sans modifier le bundle de production.
- **Décision** : **NO-GO** pour une intégration dans le bundle de production de Karascope v1.0 en l’état. Les conditions de réouverture sont détaillées en fin de rapport.

## 1. Résumé exécutif

CREPE apporte un gain de précision réel sur les signaux très bruités : sur un sinus 440 Hz à 0 dB de SNR, le détecteur YIN de Karascope ne fournit une estimation fiable que sur 7,1 % des trames (2,4 % des trames à ±50 cents), contre 100 % pour CREPE `tiny` (médiane d’erreur 2,5 cents) et 86,2 % de couverture pour CREPE `full` (79,0 % des trames à ±50 cents, avec 6,4 % d’erreurs d’octave). À 10 dB de SNR, CREPE `tiny` est également plus précis que YIN (médiane 1,0 cent contre 10,8 cents), tandis que YIN reste meilleur sur les signaux propres ou à timbre harmonique (0,1 cent contre 1,6 à 2,3 cents).

Ce gain a toutefois un coût disproportionné pour le cœur local-first de Karascope :

- **Poids et chargement initial** : 16,86 Mo bruts (3,85 Mo en Brotli) pour CREPE `tiny` + ONNX Runtime Web WASM minimal, contre 103,9 Mo bruts (65,4 Mo en Brotli) pour `full` ; le paquet npm `onnxruntime-web` occupe environ 150,6 Mo décompressé.
- **Latence et CPU** : en WASM mono-thread sur la machine de mesure, CREPE `tiny` prend 5,08 ms par trame en médiane (facteur temps réel ≈ 2,0 à un pas de 10 ms), soit environ 50 % d’un cœur en continu pour 100 trames/s, contre 1,13 ms par trame pour YIN (≈ 5 % d’un cœur à 46,9 trames/s). CREPE `full` prend 90,25 ms par trame, soit un facteur temps réel de 0,11 : il n’est pas utilisable en direct.
- **Mémoire** : +94 Mio de RSS en régime stable pour `tiny` (+147 Mio avec un lot de 181 trames, pic à 197 Mio), +324 à +332 Mio pour `full` (pic à 473 Mio), hors coût du navigateur et de l’application.
- **Hors-ligne et navigateurs** : aucun binaire Chrome/Chromium/Firefox n’est installé dans cet environnement. Les tests navigateur réels, AudioWorklet, Cache Storage/Service Worker hors-ligne, WebGPU et mobile n’ont **pas** été exécutés ; les mesures sont réalisées dans Node.js v26.15.1 avec ONNX Runtime Web WASM (V8, sans DOM ni API navigateur). Elles ne remplacent pas une validation Chrome/Firefox.

La recommandation est donc de conserver YIN comme détecteur de production pour la v1.0 et de traiter la robustesse au bruit via le post-traitement prévu par #22. CREPE pourra être réévalué comme **option explicite, hors bundle initial**, uniquement si les conditions de la section 8 sont réunies.

## 2. Méthode, environnement et limites

### 2.1 Environnement de mesure

- Machine : Linux `aarch64`, 6 processeurs logiques, 3,7 Go de RAM (`MemTotal` ≈ 3 694 844 ko).
- Node.js `v26.15.1` (V8), npm `11.21.3`.
- Runtime mesuré : `onnxruntime-web@1.31.1` (licence MIT déclarée dans `package.json`), point d’entrée `onnxruntime-web/wasm`, `numThreads = 1`, modèle chargé depuis le disque local.
- Modèles mesurés : exports ONNX fp32 `tiny` et `full` de CREPE, récupérés depuis `UAI-Software/crepe-onnx` sur Hugging Face, avec vérification d’empreinte SHA-256 (voir section 4).
- **Aucun navigateur installé** : les chemins `/usr/bin/chromium`, `/usr/bin/chromium-browser`, `/usr/bin/google-chrome`, `/usr/bin/firefox`, `/snap/bin/chromium` et `/snap/bin/firefox` sont absents. Aucun test Chrome/Firefox n’a donc été possible. Les résultats concernent le moteur WASM d’ONNX Runtime exécuté dans Node, pas un onglet navigateur avec `AudioWorklet`, `Web Worker`, `SharedArrayBuffer`, cache HTTP ou service worker.

### 2.2 Fixtures synthétiques

Toutes les fixtures durent 2,0 s, sont mono, déterministes, et sont synthétisées à 48 kHz (96 000 échantillons). La version 16 kHz destinée à CREPE est obtenue par décimation ×3 (`x16[j] = x48[3j]`) : toutes les composantes tonales utiles sont inférieures à 4 kHz et un bruit blanc décimé reste blanc. Aucun rééchantillonneur avec filtre anti-repliement n’est donc nécessaire pour ces fixtures ; le coût d’un rééchantillonnage 48 → 16 kHz en production reste à ajouter (négligeable devant l’inférence ici, < 1 ms pour 2 s en décimation naïve).

| Fixture             | Définition exacte                                                                                                                                                    | Vérité terrain        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `sin440`            | `0,5 · sin(2π · 440 · t)`                                                                                                                                            | 440 Hz constant       |
| `sin440_bruit_20dB` | Sinus 440 Hz (amplitude 0,5) + bruit blanc gaussien (Box–Muller, graine `0x23c0ffee`) calibré à SNR 20 dB par rapport à la puissance RMS du sinus (RMS sin = 0,5/√2) | 440 Hz constant       |
| `sin440_bruit_10dB` | Même construction, SNR 10 dB                                                                                                                                         | 440 Hz constant       |
| `sin440_bruit_0dB`  | Même construction, SNR 0 dB                                                                                                                                          | 440 Hz constant       |
| `bruit_blanc`       | Bruit blanc gaussien σ = 0,2 (graine `0x0badc0de`), sans composante tonique                                                                                          | Aucune (non voisé)    |
| `vibrato_50c_5.5Hz` | `f(t) = 440 · 2^(50 · sin(2π · 5,5 · t) / 1200)`, phase intégrée à 48 kHz, amplitude 0,5                                                                             | `f(t)` instantané     |
| `timbre_harmonique` | `Σ_{k=1..8} (1/k) · sin(2π · k · 440 · t)`, normalisé pour une crête à 0,5                                                                                           | 440 Hz (fondamentale) |
| `silence`           | Zéros                                                                                                                                                                | Aucune (non voisé)    |

### 2.3 Paramètres exacts des détecteurs comparés

**YIN Karascope** : le fichier `src/audio/pitchDetector.ts` (implémentation en cours, non suivie par Git au moment de l’étude, SHA-256 `a4bc42d36a8717baddd39d0e582dd6a3cacb58f4847876fcdbac61aeb425db0d`) a été importé en lecture seule dans le prototype jetable. Configuration par défaut de `YinPitchDetector` : 48 kHz, `minHz = 65`, `maxHz = 1200`, `threshold = 0,15`, `minClarity = 0,55`, `minRms = 0,003`. Les trames analysées sont centrées sur 0,1–1,9 s, de taille 2048 échantillons (42,7 ms), avec un hop de 1024 échantillons (21,33 ms) conformément aux valeurs par défaut de `PitchWorkletCore` (fenêtre 2048, hop 1024). La porte de clarté intégrée produit `hz = 0` sous 0,55 ; ces trames sont comptées comme non voisées. Une sensibilité avec fenêtre 4096 (85,3 ms), hop 1024, est également reportée.

**CREPE ONNX** : 16 kHz, fenêtres de 1024 échantillons (64 ms), hop de 160 échantillons (10 ms), trames centrées par remplissage de 512 zéros de chaque côté (comme `crepe/core.py`), normalisation par trame (moyenne 0, écart-type borné à `1e-8`), 201 trames par fixture dont les trames intérieures 0,1–1,9 s (181 trames) sont évaluées. Décodage : moyenne pondérée des cents sur ±4 bins autour de l’argmax de la sortie `probabilities` de 360 bins, `cents(i) = i · 7180/359 + 1997,3794084376191`, `f = 10 · 2^(cents/1200)`, confiance = activation maximale. Le seuil de voisement comparatif est fixé à **0,5** pour les deux détecteurs (les trames de silence explicite à énergie nulle sont forcées à confiance 0). Les erreurs sont mesurées en cents : `1200 · log2(f_estimé / f_vrai)` sur les trames intérieures.

**Prototype YIN indépendant** : un second YIN jetable (48 kHz, fenêtre 2048, hop 960 soit 20 ms, `W = 2048 − τmax`, seuil 0,15, clarté = 1 − CMNDF) a servi de contrôle de cohérence ; il donne des résultats du même ordre (par exemple 11,4 cents de médiane à 10 dB, 100 % de couverture, et échec à 0 dB), ce qui confirme que les écarts observés ne proviennent pas d’un détail d’implémentation de Karascope.

### 2.4 Mesures de latence et de mémoire

- Latence : `performance.now()` autour d’appels `session.run` après 5 appels de chauffe ; 150 itérations pour `tiny` (trame unique), 12 pour `full` ; lots de 1, 8, 32, 64 et 181 trames pour `tiny`, lots de 1, 8 et 16 pour `full`. Les résultats sont exprimés en ms par trame et en facteur temps réel (`durée audio équivalente / temps de calcul`).
- Mémoire : processus Node distinct par modèle, lancé avec `--expose-gc`, mesure de `process.memoryUsage()` et de `/proc/self/status` (`VmRSS`, `VmHWM`) avant/après chargement du fichier, création de session, libération du buffer du modèle, chauffe et lot d’inférence. La RSS de base (~50 Mio) inclut Node et l’import du runtime ; les deltas sont donc plus significatifs que les valeurs absolues. Aucune mesure de mémoire navigateur n’a été possible.
- Les mesures Node sont indicatives pour un navigateur : un onglet réel ajoute le moteur de rendu, l’application, le `Web Worker`, les copies de messages et une mémoire WASM potentiellement fragmentée. Elles doivent être refaites dans Chrome et Firefox avant toute décision d’intégration.

## 3. Options évaluées, tailles, exigences et licences

Les tailles ci-dessous sont des tailles de fichiers constatées (octets) ou issues des métadonnées des dépôts ; 1 Mo = 10⁶ octets, 1 Mio = 1 048 576 octets.

| Option                                                                                                        | Variante / format et taille                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Exigences d’exécution                                                                                                                                                                                                                                                                       | Licence vérifiée (24/12/2026)                                                                                                                                                                                                                                                                                                                                                     | Suite donnée                                                                       |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| CREPE original — `marl/crepe` (TensorFlow/Keras)                                                              | 5 capacités (`tiny`, `small`, `medium`, `large`, `full`) ; poids `model-*.h5` publiés dans la branche `models` : archives `.h5.bz2` de 1 307 310 / 4 320 088 / 15 376 974 / 33 197 356 / 57 689 301 octets ; poids décompressés annoncés ≈ 1,9 / 6,5 / 23,5 / 51 / 89 Mo ; 0,49 M et 22,2 M paramètres pour `tiny` et `full`. `full` = 1,5 GFLOP/trame.                                                                                                                            | TensorFlow/Keras (Python) ou conversion vers le navigateur ; pas de paquet npm CREPE maintenu trouvé. Entrée 16 kHz, 1024 échantillons, pas 10 ms, 360 bins.                                                                                                                                | `LICENSE` du dépôt lue : MIT, Copyright (c) 2018 Jong Wook Kim ; `README` et `setup.py` déclarent MIT ; aucun texte de licence séparé pour les poids dans le dépôt (poids hébergés dans la branche `models` du même dépôt).                                                                                                                                                       | Référence / conversion uniquement ; non mesuré directement dans le navigateur.     |
| **CREPE ONNX fp32 `tiny` et `full`** — export `ailia-models` / `torchcrepe`, miroir `UAI-Software/crepe-onnx` | `crepe_onnx_tiny.onnx` : 1 955 762 o (1,38 Mo Brotli) ; `crepe_onnx_full.onnx` : 88 984 790 o (62,97 Mo Brotli). Entrée `frames` float32 `[N, 1024]`, sortie `probabilities` float32 `[N, 360]` ; normalisation et cadrage à la charge de l’appelant.                                                                                                                                                                                                                              | ONNX Runtime Web WASM (`onnxruntime-web@1.31.1`, MIT) ou autre runtime ONNX ; 16 kHz mono ; pas standard 10 ms ; mono-thread possible sans COOP/COEP, multi-thread nécessite `SharedArrayBuffer` + isolation cross-origin ; inférence à placer dans un Web Worker, pas dans l’AudioWorklet. | Chaîne vérifiée : `marl/crepe` MIT (Jong Wook Kim, 2018) + `maxrmorrison/torchcrepe` MIT (Max Morrison, 2020, `LICENSE` lue via l’API GitHub) + `axinc-ai/ailia-models/audio_processing/crepe/LICENSE` MIT (les deux textes) + `UAI-Software/crepe-onnx/LICENSE` MIT (les deux textes) et `PROVENANCE.md`. Empreintes des deux modèles vérifiées et identiques à celles du dépôt. | **Option principale mesurée** (voir sections 5 à 7).                               |
| Miroirs / exports ONNX voisins                                                                                | `yqzhishen/onnxcrepe` v1.1.0 (5 capacités, mêmes tailles : `tiny` 1 955 762 o, `small` 6 524 192 o, `medium` 23 525 293 o, `large` 51 012 147 o, `full` 88 984 790 o) ; `FredrikKarlssonSpeech/torchcrepe-onnx` (fp32 + `tiny_fp16` ≈ 1,00 Mo, `tiny_int8` ≈ 0,52 Mo, `full_int8` ≈ 22,3 Mo, `full_fp16` cassé à 37,8 % d’accord de bin) ; `Scicom-intl/crepe-onnx` (front-end inclus dans le graphe).                                                                             | Mêmes exigences ONNX Runtime Web ; les variantes quantifiées dégradent l’accord de bin (95,6 % fp16 tiny, 82,7 % int8 tiny, 78,8 % int8 full d’après `CONVERSION_REPORT.md`) et n’ont pas été mesurées.                                                                                     | `onnxcrepe` : `LICENSE` MIT, Copyright (c) 2022 yqzhishen (lue). `FredrikKarlssonSpeech` : carte Hugging Face `license: mit` mais **aucun fichier `LICENSE` trouvé** dans la liste des fichiers du dépôt (vérifié via l’API HF) → à ne pas distribuer sans clarification. `Scicom-intl` : tag MIT et fichiers `LICENSE`/`LICENSE-torchcrepe` présents.                            | Non retenues pour les mesures principales ; prudence licence sur l’export Fredrik. |
| CREPE C++ → WASM — `yomei-o/crepe_cpp`                                                                        | `wasm/crepe.wasm` : 187 895 o + poids externes (tiny ≈ 1,9 Mo à full ≈ 89 Mo) ; moteur d’autograd C++ sans dépendance. Performance annoncée par l’auteur : 26 trames/s en WASM Node mono-thread pour `tiny` (≈ 38 ms/trame), non reproduite ici.                                                                                                                                                                                                                                   | Emscripten / compilation C++ ; chargement des poids séparé ; pas de paquet npm ; pas de build maintenu pour navigateur.                                                                                                                                                                     | **Aucun fichier `LICENSE` ni métadonnée de licence trouvés** dans le dépôt (API GitHub `license` → 404, fichiers racine sans licence), alors que le modèle sous-jacent est MIT. Le code du portage n’a donc pas de licence explicite vérifiable.                                                                                                                                  | Écarté : risque licence bloquant + performances annoncées non vérifiées.           |
| CREPE C++ + ONNX Runtime statique → WASM — `joeloftusdev/crepe.cpp`                                           | `web/crepe_wasm.wasm` : 2 875 529 o ; `web/crepe_wasm.js` : 96 285 o ; modèle ORT sérialisé dans le binaire ; pas de npm.                                                                                                                                                                                                                                                                                                                                                          | Build Emscripten + CMake + ORT-builder ; dépôt expérimental, peu de releases/maintenance ; non mesuré.                                                                                                                                                                                      | `LICENSE` lue : MIT, Copyright (c) 2025 joeloftusdev. Modèle dérivé de CREPE MIT.                                                                                                                                                                                                                                                                                                 | Alternative à suivre si un runtime WASM compact était requis, mais non mesurée.    |
| Démo navigateur CREPE — `marl/crepe` / TensorFlow.js                                                          | Modèle « stripped » < 3 % des paramètres dans la démo en ligne ; pas de paquet npm CREPE maintenu trouvé ; TensorFlow.js (nm) est Apache-2.0 d’après le registre npm.                                                                                                                                                                                                                                                                                                              | TensorFlow.js dans le navigateur ; qualité non représentative du modèle complet ; pas testé ici.                                                                                                                                                                                            | Code `marl/crepe` MIT ; TensorFlow.js Apache-2.0 (métadonnée npm).                                                                                                                                                                                                                                                                                                                | Écarté : modèle réduit, aucune mesure reproductible fiable du modèle complet.      |
| Runtime ONNX Runtime Web                                                                                      | `onnxruntime-web@1.31.1` : paquet npm décompressé 150 622 959 o (143,6 Mio), `dist/` 147 429 305 o (140,6 Mio) car il contient `jsep`, `asyncify`, `jspi`, WebGPU, etc. Fichiers minimaux pour le backend WASM : `ort-wasm-simd-threaded.wasm` 14 848 852 o (3 827 372 o gzip / 2 449 236 o Brotli), `ort.wasm.min.mjs` 53 725 o (17 191 o gzip / 15 409 o Brotli) ou `ort.wasm.bundle.min.mjs` 77 024 o (25 702 o gzip / 22 641 o Brotli), `ort-wasm-simd-threaded.mjs` 24 738 o. | WebAssembly (SIMD) ; mono-thread par défaut sans en-têtes spéciaux ; threads = `SharedArrayBuffer` + COOP/COEP, non configurés dans `vite.config.ts`. Node + WASM validé dans le prototype ; navigateurs non testés.                                                                        | `package.json` du paquet : `license: MIT`, dépôt `microsoft/onnxruntime` ; aucun fichier `LICENSE` à la racine du tarball npm inspecté.                                                                                                                                                                                                                                           | Runtime retenu pour le prototype jetable, **pas ajouté** au dépôt.                 |
| Autres bibliothèques examinées et écartées                                                                    | `essentia.js` (npm : AGPL-3.0), `pitchfinder` (npm : GPL-3.0), `@spotify/basic-pitch` (Apache-2.0, transcription polyphonique, pas CREPE).                                                                                                                                                                                                                                                                                                                                         | Licences copyleft incompatibles avec une distribution propriétaire/local-first sans contrainte, ou hors sujet mono-hauteur.                                                                                                                                                                 | Métadonnées npm vérifiées le 24/12/2026 (`npm view`).                                                                                                                                                                                                                                                                                                                             | Écartées.                                                                          |

## 4. Prototype jetable et intégrité des artefacts

Le prototype a été exécuté exclusivement dans `/tmp/opencode/crepe-wasm-onnx-spike` (hors dépôt, non versionné). Aucun fichier de production, aucune dépendance et aucun modèle n’ont été ajoutés à Karascope.

- Modèle `tiny` : URL `https://huggingface.co/UAI-Software/crepe-onnx/resolve/main/crepe_onnx_tiny.onnx`, taille 1 955 762 o, SHA-256 `91fc2a0fd10f965dbf7775995daf50e99273caedd7efd00001f23be649da1bc3` (identique au `PROVENANCE.md` du dépôt).
- Modèle `full` : URL `https://huggingface.co/UAI-Software/crepe-onnx/resolve/main/crepe_onnx_full.onnx`, taille 88 984 790 o, SHA-256 `119845c72c702e052e5262430f9d120bce46176689aa226c39d09dea5cc3a610` (identique au `PROVENANCE.md`).
- Runtime : `onnxruntime-web@1.31.1`, `ort-wasm-simd-threaded.wasm` SHA-256 `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d`.
- Contrat du graphe vérifié à l’exécution : entrée `frames` `float32 [n_frames, 1024]`, sortie `probabilities` `float32 [n_frames, 360]` ; une trame sinusoïdale 440 Hz normalisée donne un pic au bin 228 (≈ 440 Hz), confiance 0,930. Une entrée non normalisée du même sinus donne la même sortie (normalisation interne au graphe ou invariance constatée), mais le prototype applique la normalisation de `core.py` par fidélité.
- Scripts jetables principaux : `lib.mjs` (fixtures, YIN, décodage CREPE), `eval.mjs` (précision), `latency.mjs` (latence/CPU), `memory.mjs` (mémoire), `yin4096.mjs` (sensibilité YIN), `yin_karascope.mjs` (détecteur YIN réel de Karascope), `yin_latency.mjs` (coût YIN réel), résultats JSON `results-eval-tiny.json`, `results-eval-full.json`, `results-yin-karascope.json`, `results-yin4096.json`, `results-latency-tiny.json`, `results-latency-full.json`, `results-memory-tiny.json`, `results-memory-full.json`.

## 5. Précision comparée sur les mêmes fixtures

### 5.1 Fixtures chantées

Seuil de voisement commun : 0,5. « Trames justes ±50 c » = pourcentage de **toutes** les trames évaluées (181 par fixture) dont l’estimation est voisée et à moins de 50 cents de la vérité terrain ; cela évite de surestimer une méthode qui ne répond que sur peu de trames. Les médianes et p95 portent sur les trames voisées.

| Fixture             | Méthode                        | Couverture | Méd. \|Δ\| (cents) | p95 \|Δ\| (cents) | Trames justes ±50 c | Erreurs d’octave   |
| ------------------- | ------------------------------ | ---------- | ------------------ | ----------------- | ------------------- | ------------------ |
| `sin440`            | YIN Karascope (2048, hop 1024) | 100,0 %    | 0,1                | 0,1               | 100,0 %             | 0,0 %              |
| `sin440`            | CREPE `tiny`                   | 100,0 %    | 1,6                | 2,0               | 100,0 %             | 0,0 %              |
| `sin440`            | CREPE `full`                   | 100,0 %    | 1,4                | 1,6               | 100,0 %             | 0,0 %              |
| `sin440_bruit_20dB` | YIN Karascope (2048, hop 1024) | 100,0 %    | 0,9                | 2,3               | 100,0 %             | 0,0 %              |
| `sin440_bruit_20dB` | CREPE `tiny`                   | 100,0 %    | 1,4                | 2,0               | 100,0 %             | 0,0 %              |
| `sin440_bruit_20dB` | CREPE `full`                   | 100,0 %    | 1,5                | 2,1               | 100,0 %             | 0,0 %              |
| `sin440_bruit_10dB` | YIN Karascope (2048, hop 1024) | 100,0 %    | 10,8               | 31,5              | 98,8 %              | 0,0 %              |
| `sin440_bruit_10dB` | CREPE `tiny`                   | 100,0 %    | 1,0                | 2,7               | 100,0 %             | 0,0 %              |
| `sin440_bruit_10dB` | CREPE `full`                   | 100,0 %    | 0,8                | 2,6               | 99,4 %              | 0,6 %              |
| `sin440_bruit_0dB`  | YIN Karascope (2048, hop 1024) | 7,1 %      | 67,4               | 2 778,4           | 2,4 %               | 16,7 % des voisées |
| `sin440_bruit_0dB`  | CREPE `tiny`                   | 100,0 %    | 2,5                | 6,5               | 100,0 %             | 0,0 %              |
| `sin440_bruit_0dB`  | CREPE `full`                   | 86,2 %     | 2,4                | 1 199,6           | 79,0 %              | 6,4 % des voisées  |
| `vibrato_50c_5.5Hz` | YIN Karascope (2048, hop 1024) | 100,0 %    | 7,9                | 11,3              | 100,0 %             | 0,0 %              |
| `vibrato_50c_5.5Hz` | CREPE `tiny`                   | 100,0 %    | 3,5                | 14,5              | 100,0 %             | 0,0 %              |
| `vibrato_50c_5.5Hz` | CREPE `full`                   | 100,0 %    | 5,9                | 9,0               | 100,0 %             | 0,0 %              |
| `timbre_harmonique` | YIN Karascope (2048, hop 1024) | 100,0 %    | 0,1                | 0,1               | 100,0 %             | 0,0 %              |
| `timbre_harmonique` | CREPE `tiny`                   | 100,0 %    | 2,3                | 2,9               | 100,0 %             | 0,0 %              |
| `timbre_harmonique` | CREPE `full`                   | 100,0 %    | 0,1                | 0,3               | 100,0 %             | 0,0 %              |

### 5.2 Tableau des écarts CREPE `tiny` − YIN Karascope (2048)

Lecture : une couverture et un pourcentage de trames justes positifs sont favorables à CREPE ; une médiane, un p95 et un taux d’erreurs d’octave négatifs sont favorables à CREPE.

| Fixture             | Δ Couverture (pts) | Δ Méd. \|Δ\| (cents) | Δ p95 \|Δ\| (cents) | Δ Trames justes ±50 c (pts) | Δ Erreurs d’octave (pts) |
| ------------------- | ------------------ | -------------------- | ------------------- | --------------------------- | ------------------------ |
| `sin440`            | 0,0                | +1,5                 | +1,9                | 0,0                         | 0,0                      |
| `sin440_bruit_20dB` | 0,0                | +0,4                 | −0,3                | 0,0                         | 0,0                      |
| `sin440_bruit_10dB` | 0,0                | −9,7                 | −28,8               | +1,2                        | 0,0                      |
| `sin440_bruit_0dB`  | +92,9              | −64,9\*              | −2 771,9\*          | +97,6                       | −16,7                    |
| `vibrato_50c_5.5Hz` | 0,0                | −4,4                 | +3,2                | 0,0                         | 0,0                      |
| `timbre_harmonique` | 0,0                | +2,2                 | +2,8                | 0,0                         | 0,0                      |

\* À 0 dB, la médiane et le p95 YIN ne portent que sur 7,1 % des trames (13 trames sur 181) et ne sont pas directement comparables à CREPE qui répond sur 100 % des trames ; le taux global de trames justes (+97,6 pts) est la métrique pertinente.

### 5.3 Fixtures non voisées

| Fixture       | Méthode              | Confiance médiane | Confiance maximale | Trames voisées (confiance ≥ 0,5) |
| ------------- | -------------------- | ----------------- | ------------------ | -------------------------------- |
| `bruit_blanc` | YIN Karascope (2048) | 0,09              | 0,12               | 0,0 %                            |
| `bruit_blanc` | CREPE `tiny`         | 0,13              | 0,43               | 0,0 %                            |
| `bruit_blanc` | CREPE `full`         | 0,02              | 0,16               | 0,0 %                            |
| `silence`     | YIN Karascope (2048) | 0,00              | 0,00               | 0,0 %                            |
| `silence`     | CREPE `tiny`         | 0,00              | 0,00               | 0,0 %                            |
| `silence`     | CREPE `full`         | 0,00              | 0,00               | 0,0 %                            |

Aucune fausse trame voisée au seuil 0,5 sur le bruit blanc et le silence. CREPE `tiny` monte toutefois jusqu’à 0,43 sur le bruit blanc (contre 0,12 pour YIN), ce qui impose de calibrer le seuil de confiance avec le post-traitement #22 plutôt que de reprendre un seuil par défaut.

### 5.4 Sensibilité de YIN à la fenêtre (4096) et enseignement

Avec une fenêtre YIN de 4096 échantillons à 48 kHz (85,3 ms) et un hop de 1024, YIN améliore légèrement le bruit à 10 dB (médiane 6,8 cents, p95 26,4 cents, 100 % des trames justes à ±50 cents), mais se dégrade sur le vibrato (médiane 10,6 cents, p95 15,5 cents) et **ne détecte plus aucune trame fiable à 0 dB** (couverture 0 %). L’écart de robustesse au bruit très sévère reste donc structurel, indépendamment du réglage de fenêtre. À l’inverse, sur sinus propre, timbre harmonique et vibrato modéré, YIN 2048 satisfait déjà les exigences de #17 (moins de 10 cents sur 95 % des trames pour le sinus et le timbre harmonique ; moins de 10 cents de médiane et aucune erreur d’octave sur le vibrato simulé).

Enseignement pour #22 : le gain principal de CREPE se situe sous 10 dB de SNR, précisément le domaine visé par les mécanismes de plancher de bruit et de lissage anti-sauts d’octave de #22. Les deux approches ne sont pas équivalentes : CREPE `full` n’est pas monotone en qualité sur ces fixtures synthétiques (6,4 % d’erreurs d’octave à 0 dB et 86,2 % de couverture, moins bon que `tiny`), et son coût est 18 fois supérieur ; `tiny` est le seul candidat crédible pour un usage interactif.

## 6. Latence, CPU et mémoire mesurés

### 6.1 Latence et coût CPU (WASM mono-thread, Node 26.15.1, aarch64)

| Mesure                                     | YIN Karascope (48 kHz, 2048, hop 1024) | CREPE `tiny` (16 kHz, 1024, hop 160)             | CREPE `full` (16 kHz, 1024, hop 160)                 |
| ------------------------------------------ | -------------------------------------- | ------------------------------------------------ | ---------------------------------------------------- |
| Trame unique — moyenne / p50 / p95         | 1,14 / 1,13 / 1,19 ms                  | 5,12 / 5,08 / 5,37 ms                            | 90,67 / 90,25 / 92,27 ms                             |
| Lot — ms/trame (lot 1 / 8 / 16 / 64 / 181) | n/a                                    | 5,15 / 5,11 / n/a / 4,88 / 5,01                  | 93,32 / 92,33 / 91,71 / n/a / n/a                    |
| Débit                                      | ≈ 880 trames/s                         | ≈ 194–205 trames/s                               | ≈ 10,7–10,9 trames/s                                 |
| Cadence applicative                        | 1 trame / 21,33 ms (46,9 trames/s)     | 1 trame / 10 ms (100 trames/s)                   | 1 trame / 10 ms (100 trames/s)                       |
| Facteur temps réel                         | ≈ 18,8×                                | ≈ 1,94–2,05×                                     | ≈ 0,107–0,109× (≈ 9,2× trop lent)                    |
| Charge CPU indicative                      | ≈ 5,3 % d’un cœur                      | ≈ 50 % d’un cœur                                 | > 900 % d’un cœur (impossible en direct mono-thread) |
| Analyse d’une fixture de 2 s               | ≈ 0,10 s (91 trames × 1,14 ms)         | ≈ 0,90 s pour 181 trames en lot (médiane 907 ms) | ≈ 17,1 s pour 181 trames en lot                      |
| Création de session (fichier local)        | n/a                                    | ≈ 238–262 ms                                     | ≈ 336–441 ms                                         |

Le coût de prétraitement CREPE mesuré séparément pour 2 s (201 trames, normalisation incluse) est de 1,6 ms en moyenne (1,33 ms en médiane), et la décimation ×3 de 0,38 ms en moyenne : il est négligeable devant l’inférence. Les tailles de lot n’améliorent presque pas le débit (`tiny` passe de 5,15 à 5,01 ms/trame), ce qui montre que le runtime mono-thread est déjà saturé par le calcul par trame ; un batch n’aide donc pas un flux micro temps réel.

Même en divisant la cadence CREPE par deux (hop de 20 ms au lieu de 10 ms), `tiny` consommerait encore ≈ 25 % d’un cœur en continu, soit environ 5 fois YIN, pour un modèle de 16,86 Mo bruts à télécharger. La machine de mesure est un processeur `aarch64` de serveur/desktop ; aucun profil mobile n’a été mesuré. Les chiffres navigateur peuvent varier selon le moteur WASM, la présence de SIMD, le throttling de l’onglet et le matériel.

### 6.2 Mémoire (processus Node dédié, RSS en Mio)

| Modèle                         | Baseline après import ORT | Après lecture du fichier | Après création de session (pic local) | Après libération du buffer + chauffe | Après lot d’inférence       | Pic RSS global (`VmHWM`) |
| ------------------------------ | ------------------------- | ------------------------ | ------------------------------------- | ------------------------------------ | --------------------------- | ------------------------ |
| CREPE `tiny` (fichier 1,96 Mo) | 49,9                      | 52,5                     | 159,7 (+109,8)                        | 145,6 (+95,7)                        | 196,7 (+146,8) avec lot 181 | 197,1                    |
| CREPE `full` (fichier 89,0 Mo) | 50,1                      | 135,8                    | 472,9 (+422,8)                        | 382,6 (+332,5)                       | 383,0 (+332,8) avec lot 8   | 473,2                    |

Pour `tiny`, la session seule (modèle + runtime WASM) coûte ≈ 94 Mio au-dessus de la baseline, et le pic avec 181 trames atteint ≈ 147 Mio de delta. Pour `full`, la session stable coûte ≈ 324–332 Mio et le pic de chargement atteint ≈ 423 Mio de delta (le buffer du fichier de 85 Mio s’ajoute pendant la création). Ces chiffres n’incluent ni le navigateur, ni l’application React, ni un éventuel second Worker. Sur mobile ou appareil à mémoire limitée, `full` est hors budget ; `tiny` reste significatif mais envisageable seulement en option explicite.

## 7. Coûts d’intégration (bundle, chargement initial, hors-ligne)

### 7.1 Bundle et empreinte d’installation

- État du build de production après l’épopée audio (`npm run build`) : `index-*.js` ≈ 413 Ko (125 Ko gzip), `index-*.css` ≈ 28 Ko et worklet ≈ 6,5 Ko (hors démo), soit un socle très léger.
- Ajouter CREPE `tiny` + ORT Web minimal représente **16,86 Mo bruts** (wasm 14,85 Mo + js 53,7 Ko + modèle 1,96 Mo), **5,40 Mo en gzip** ou **3,85 Mo en Brotli** pour le premier chargement. Avec l’entrée `ort.wasm.bundle.min.mjs` (77 Ko), ajouter ≈ 23 Ko bruts / 7 Ko Brotli.
- CREPE `full` porterait le premier chargement à **103,9 Mo bruts** (65,4 Mo Brotli), ce qui est incompatible avec une application karaoké web mobile et même avec une connexion moyenne.
- Le paquet npm `onnxruntime-web@1.31.1` pèse **150,6 Mo décompressé** (145 Mo sur disque) car il embarque toutes les variantes (`jsep`, `asyncify`, `jspi`, WebGPU, WebGL, etc.). Une intégration Vite devrait configurer explicitement le chemin du WASM externe (condition `onnxruntime-web-use-extern-wasm` ou copie ciblée de `ort-wasm-simd-threaded.wasm` + `ort.wasm.min.mjs`) pour ne pas publier ni pré-bundler 140 Mio d’artefacts inutiles. Cela ajoute aussi ≈ 150 Mo à `node_modules` et au cache CI.
- Les licences MIT imposent de conserver les textes de licence (CREPE, torchcrepe, ailia-models, UAI-Software/onnxruntime) dans la distribution ; le modèle doit être épinglé par version et empreinte SHA-256, et ne jamais être téléchargé automatiquement depuis un tiers (exigence #23 et local-first).
- Aucune dépendance ni aucun modèle n’a été ajouté ici : `package.json`, `package-lock.json` et le bundle de production sont inchangés.

### 7.2 Architecture d’exécution et AudioWorklet

- L’inférence CREPE (5 ms/trame et plus, avec allocations WASM) ne doit **pas** s’exécuter dans l’AudioWorklet : le thread de rendu audio doit rester déterministe et sans blocage. L’architecture minimale serait : AudioWorklet (collecte et horodatage) → `postMessage` transférable vers un Web Worker → inférence CREPE → résultat renvoyé au thread principal. Cela ajoute une copie/latence de messagerie et un Worker dédié, non mesurés ici.
- Le mono-thread ne nécessite pas de `SharedArrayBuffer`, donc pas d’en-têtes COOP/COEP ; le multi-thread (pour tenter de réduire les 5 ms/trame) exige une isolation cross-origin (`Cross-Origin-Opener-Policy: same-origin` et `Cross-Origin-Embedder-Policy: require-corp`), absente de `vite.config.ts` et lourde de conséquences pour les ressources embarquées. Aucun test multi-thread n’a été fait ; le runtime 1.31.1 fournit déjà un binaire nommé `simd-threaded` même en mode mono-thread.
- CREPE impose un rééchantillonnage 48 kHz → 16 kHz (ou capture directe à 16 kHz) et une fenêtre de 64 ms, à comparer aux 42,7 ms (2048) de YIN ; la latence algorithmique augmente donc d’environ 21 ms à fenêtre égale, en plus du coût CPU. Il faut aussi harmoniser la cadence : YIN produit une trame toutes les 21,3 ms, CREPE toutes les 10 ms (ou 20 ms si on réduit le hop), ce qui touche le pipeline #16/#18 et le lissage #22.

### 7.3 Chargement initial et hors-ligne

- **Hors-ligne strict** : Karascope est local-first et ne fait aujourd’hui aucun appel réseau à l’exécution. Un modèle hébergé sur Hugging Face ou un CDN serait inacceptable en l’état. Il faudrait soit versionner les 16,86 Mo d’artefacts `tiny` + runtime dans le dépôt/public, soit prévoir un téléchargement explicite sur action utilisateur puis un stockage local (Cache Storage/IndexedDB) avec vérification SHA-256.
- Aucun service worker ni mécanisme de précache n’a été trouvé dans `src/` ou `public/` du dépôt à la date de l’étude. Sans service worker, un rechargement hors-ligne ne peut pas être garanti par l’application : même si les fichiers sont servis localement, le cache HTTP peut être vidé, et le premier chargement après installation nécessite le réseau si le modèle n’est pas dans le bundle initial. Cette partie n’a pas pu être testée en navigateur (Chrome/Firefox absents).
- Le paquet de démonstration actuel (WAV + partitions) reste léger ; ajouter 3,85 Mo Brotli au premier chargement ou après un clic « Activer la détection neuronale » change la promesse de sobriété. Une option opt-in différée avec mise en cache hors-ligne et indicateur de téléchargement serait le minimum, mais elle sort du périmètre de #23 (pas d’intégration) et devra être spécifiée dans une tâche dédiée.

## 8. Recommandation finale et conditions

### Recommandation : **NO-GO** pour l’intégration dans le bundle de production de Karascope v1.0

Justification :

1. **YIN répond déjà aux exigences de la v1.0** sur sinus propre, timbre harmonique et vibrato (100 % des trames justes à ±50 cents, médianes ≤ 8 cents, aucune erreur d’octave sur ces fixtures). Les échecs constatés concernent le bruit sévère (≤ 10 dB), précisément le périmètre du post-traitement #22.
2. **Le coût d’intégration est disproportionné** : 3,85 Mo Brotli / 16,86 Mo bruts au premier chargement, +94 Mio de RSS stable / jusqu’à 197 Mio en lot, et ≈ 50 % d’un cœur en continu pour `tiny` à 10 ms de hop (≈ 9,5× le coût CPU de YIN par seconde d’audio), sans tests navigateur ni mobile.
3. **`full` est hors sujet en temps réel** (90 ms/trame, 89 Mo de modèle, 65,4 Mo Brotli, pic mémoire 473 Mio) et n’est même pas plus robuste que `tiny` sur nos fixtures à 0 dB.
4. **Les tests navigateur demandés par l’issue n’ont pas pu être réalisés** (aucun Chrome/Firefox installé) ; le hors-ligne, le cache, l’AudioWorklet et le comportement mobile restent donc non validés.
5. **Licences** : la chaîne `tiny`/`full` retenue est MIT et vérifiée, mais plusieurs alternatives utiles (crepe_cpp, export quantifié Fredrik) ont une licence absente ou ambiguë ; toute distribution imposerait des notices et une vérification juridique supplémentaire.

### Conditions de réouverture (GO conditionnel pour une option explicite ultérieure)

Un GO ne pourrait être envisagé que pour une **option neuronale explicite, hors bundle initial et hors chemin par défaut**, si toutes les conditions suivantes sont satisfaites :

- **Démonstration produit** : le post-traitement #22, une fois implémenté, ne suffit pas sur des enregistrements de chant réel bruité (par exemple SNR ≤ 10 dB) et un critère mesurable est fixé avant développement.
- **Périmètre modèle** : utiliser uniquement CREPE `tiny` fp32 épinglé par URL/hash (ou un modèle équivalent dont la licence et les poids sont vérifiés), conserver les textes de licence MIT (CREPE, torchcrepe, ailia-models, UAI, ONNX Runtime) et interdire tout téléchargement automatique silencieux.
- **Budget bundle et mobile** : accepter un pack optionnel d’environ 16,9 Mo bruts / 3,9 Mo Brotli, mesurer le chargement initial et la mémoire sur Chrome desktop, Firefox desktop et au moins un mobile cible, et définir un plafond mémoire/CPU (le mono-thread doit tenir dans la cadence retenue sans dégrader les 60 fps du Canvas).
- **Validation navigateur réelle** : tests Chrome et Firefox (et Safari si supporté) avec `AudioWorklet` + Web Worker, vérification du hors-ligne après mise en cache, du premier chargement, de la politique COOP/COEP si multi-thread, et du fallback YIN en cas d’échec de chargement/exécution.
- **Intégration propre** : inférence dans un Web Worker dédié, rééchantillonnage 48 → 16 kHz testé, seuil de confiance recalibré avec #22 (le bruit blanc atteint 0,43 chez `tiny`), conservation de YIN comme détecteur par défaut et comme repli, et aucune régression sur les fixtures #17.
- **Décision explicite** : si ces conditions ne sont pas toutes réunies, conserver YIN + #22 et ne pas embarquer CREPE. Une variante C++ WASM compacte (par exemple `crepe.cpp` ou un portage équivalent) pourrait être réévaluée plus tard, mais elle nécessiterait un build reproductible, une licence claire et des mesures navigateur dédiées.

## 9. Références vérifiées le 24 décembre 2026

- CREPE (Kim et al., ICASSP 2018) : dépôt `https://github.com/marl/crepe` ; `LICENSE` MIT (Jong Wook Kim, 2018) ; `crepe/core.py` (cadrage, normalisation, décodage) ; poids `https://github.com/marl/crepe/raw/models/model-{tiny,small,medium,large,full}.h5.bz2`.
- torchcrepe : `https://github.com/maxrmorrison/torchcrepe` ; `LICENSE` MIT (Max Morrison, 2020), vérifiée via l’API GitHub.
- onnxcrepe : `https://github.com/yqzhishen/onnxcrepe` ; `LICENSE` MIT (yqzhishen, 2022) lue ; release v1.1.0 (tailles des cinq modèles).
- ailia-models CREPE : `https://github.com/axinc-ai/ailia-models/tree/master/audio_processing/crepe` ; `LICENSE` avec textes MIT CREPE + torchcrepe lu.
- Modèles mesurés : `https://huggingface.co/UAI-Software/crepe-onnx` ; `LICENSE`, `PROVENANCE.md`, empreintes SHA-256 vérifiées ; export d’origine `https://huggingface.co/niobures/CREPE` (miroir des fichiers `ailia-models`).
- Variantes quantifiées : `https://huggingface.co/FredrikKarlssonSpeech/torchcrepe-onnx` (`CONVERSION_REPORT.md`, métadonnées et absence de fichier `LICENSE` constatées via l’API HF).
- `Scicom-intl/crepe-onnx` : `https://huggingface.co/Scicom-intl/crepe-onnx` (métadonnées HF ; `LICENSE` et `LICENSE-torchcrepe` présents).
- `crepe_cpp` : `https://github.com/yomei-o/crepe_cpp` (absence de licence constatée via l’API GitHub ; README et fichiers wasm inspectés).
- `crepe.cpp` : `https://github.com/joeloftusdev/crepe.cpp` ; `LICENSE` MIT (joeloftusdev, 2025) ; tailles `web/` via l’API GitHub.
- ONNX Runtime Web : `onnxruntime-web@1.31.1` (npm, `package.json` licence MIT, dépôt `microsoft/onnxruntime`), tailles et empreintes des fichiers `dist/` mesurées localement.
- Détecteur YIN Karascope : `src/audio/pitchDetector.ts` (snapshot non suivi du 24/12/2026, SHA-256 `a4bc42d36a8717baddd39d0e582dd6a3cacb58f4847876fcdbac61aeb425db0d`) et `src/audio/pitchWorkletCore.ts` (fenêtre 2048, hop 1024).
- Licences npm vérifiées : `essentia.js` AGPL-3.0, `pitchfinder` GNU GPL v3, `@spotify/basic-pitch` Apache-2.0, `onnxruntime-web` MIT.

## 10. Vérification des critères d’acceptation

- [x] Options évaluées décrites avec variantes, tailles, exigences d’exécution et licences vérifiées sans présomption (section 3).
- [x] Latence et mémoire mesurées pour deux implémentations ONNX/WASM réelles (`tiny` et `full`) avec runtime `onnxruntime-web` (section 6) ; limites navigateur explicitées (sections 1 et 2).
- [x] Précision comparée à YIN sur les mêmes fixtures (sinus 440 Hz, bruit, vibrato, timbre harmonique), avec tableau des écarts (section 5) et paramètres exacts (sections 2 et 4).
- [x] Coûts d’intégration bundle, chargement initial et hors-ligne explicités (section 7).
- [x] Recommandation finale explicite **NO-GO** avec conditions de réouverture (section 8).
- [x] Aucun modèle ni dépendance expérimentale dans le bundle de production ; seul ce rapport est ajouté au dépôt.
