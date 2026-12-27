# Import simplifié et génération de partition dans le navigateur (#79)

Karascope n’importe plus de fichier de partition `chart.json`, ni de mélodie MIDI, ni de paroles
tapées ligne par ligne. L’utilisateur fournit **uniquement l’audio de la chanson (MP3, WAV ou OGG)**
et **les sous-titres horodatés (LRC ou SRT)**, tous deux **obligatoires**. La partition cible
(notes MIDI, durées, confiances, alignement syllabique) est générée **localement dans le
navigateur** à partir de l’audio et des sous-titres.

## Parcours d’import

1. **Étape 1 — Audio** : validation bloquante du format, de la taille (50 Mo maximum) et du
   décodage réel via l’`AudioContext` du navigateur. Le décodage expose un signal mono PCM
   (`Float32Array`) et sa fréquence d’échantillonnage.
2. **Étape 2 — Sous-titres et génération** : fichier `.lrc` ou `.srt` obligatoire (2 Mo maximum),
   filtré texte + ponctuation comme avant, validé en syntaxe et en durée par rapport à l’audio.
   Le titre (obligatoire, prérempli depuis les métadonnées LRC `[ti:…]`) et l’artiste (optionnel,
   prérempli depuis `[ar:…]`) sont confirmés avant de lancer la génération.
3. **Génération** : barre de progression, phase et message français, bouton **Annuler la
   génération** ; en cas d’échec, message français explicite et action **Réessayer** sans rien
   écrire dans IndexedDB.
4. **Étape 3 — Résumé** : durée, nombre de notes, sous-titres, résumé d’alignement, aperçu des
   premières lignes ; **Enregistrer la chanson** écrit la chanson, l’audio, le LRC/SRT et la
   partition validée dans IndexedDB puis ouvre la session.

Aucun contrôle de partition `chart.json`, aucun import de mélodie MIDI, aucune dépendance audio
tierce et aucun assistant de synchronisation manuelle ne sont proposés. Les chansons déjà
enregistrées ou la démo intégrée restent lisibles sans changement de schéma.

## Architecture locale (sans réseau, sans Python, sans WASM/ONNX)

Tout le calcul s’exécute en TypeScript pur dans le bundle statique :

| Module                      | Rôle                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `src/import/audio.ts`       | Validation audio/paroles, décodage `AudioContext` et mixage mono des canaux.                                          |
| `src/import/fft.ts`         | FFT/IFFT radix-2 déterministe (sans dépendance ni WebAssembly).                                                       |
| `src/import/autoChart.ts`   | Rééchantillonnage 16 kHz, extraction F0 par trame, quantification en notes, orchestration, progression et annulation. |
| `src/import/syllabify.ts`   | Syllabisation multilingue déterministe (port TypeScript de `syllabify.py`).                                           |
| `src/import/align.ts`       | Alignement DP syllabes ↔ notes (port TypeScript de `align.py`), mélismes et partage borné des notes courtes.          |
| `src/import/importFiles.ts` | Parsing/validation LRC/SRT et construction de la partition finale revalidée.                                          |

Le générateur applique les paramètres de référence de la CLI hors application, sans embarquer
celle-ci :

- rééchantillonnage mono à **16 kHz** (moyenne de blocs ou interpolation linéaire) ;
- trames centrées de **1024 échantillons** fenêtrées de Hann, pas de **25 ms** ;
- F0 par autocorrélation normalisée de type YIN sur **65–1200 Hz**, silence sous un RMS global de
  `1e-4`, période minimale de 0,5 s ;
- quantification : voisement ≥ 0,5, filtre médian 50 ms, hystérésis 15 cents, durée minimale
  80 ms, fusion des trous de même hauteur ≤ 50 ms, grille 0 ms par défaut ;
- alignement : `deterministic-dp-v1`, `backend: "deterministic"`, `fallback: false`, tolérance de
  ligne 0,15 s, silence de mélisme maximal 0,20 s, partage des notes ≤ 0,25 s entre syllabes
  consécutives, confiance minimale de note 0,05.

La partition produite est systématiquement validée par `validateChart` avant d’être retournée.
Chaque note est bornée à la durée réelle de l’audio, les sous-titres sont triés et ne peuvent pas
dépasser cette durée ; l’alignement respecte le contrat `alignment.version = 1` (syllabes
consécutives, bornes de texte, `noteIndices` croissants, mélismes cohérents).

## Erreurs et annulation

Les échecs de génération sont des `AutoChartError` avec un code stable et un message français prêt
à afficher :

| Code                  | Situation                                                               |
| --------------------- | ----------------------------------------------------------------------- |
| `AUDIO_UNUSABLE`      | Échantillons absents, vides, non finis, fréquence ou durée invalide.    |
| `SILENT_AUDIO`        | Signal global silencieux (RMS < `1e-4`).                                |
| `TOO_SHORT`           | Audio de moins de 0,5 s.                                                |
| `NO_VOICE`            | Aucune note voisée détectée (bruit, accompagnement sans mélodie nette). |
| `NO_LYRICS`           | Sous-titres sans ligne exploitable.                                     |
| `LYRICS_OUT_OF_RANGE` | Ligne ou fin de sous-titre invalide ou hors durée de l’audio.           |
| `GENERATION_FAILED`   | Partition produite refusée par `validateChart` (détail des chemins).    |
| `AbortError`          | Génération annulée par l’utilisateur ; aucun enregistrement n’a lieu.   |

La génération cède régulièrement la main au navigateur (`setTimeout(0)`) afin que la progression
s’affiche et que l’annulation réponde sans bloquer l’interface.

## Tests et garde-fous

- `src/import/autoChart.test.ts` : PCM synthétiques déterministes (note tenue, silence, bruit,
  plusieurs notes, 48 kHz, durée courte, erreurs, progression croissante, annulation,
  `validateChart`, alignement cohérent).
- `src/app/pages/ImportPage.test.tsx` : audio et sous-titres obligatoires, LRC/SRT filtrés,
  préremplissage titre/artiste, progression/annulation/erreur/réessai, absence des anciens
  contrôles, stockage transactionnel, quota.
- `src/import/import.test.ts` : validation audio/paroles, échantillons PCM propagés,
  `buildFinalChart`.
- `e2e/import-srt.spec.ts` et `e2e/lyrics-alignment.spec.ts` : import complet audio + LRC/SRT →
  génération → session dans Chromium, absence des contrôles retirés, erreur française sans voix.
- `npm run verify:release` refuse toujours code Python, modèles/poids, `.onnx` et `.wasm` dans
  `dist/`. Aucune requête réseau n’est émise pendant l’import ou la génération.

## Séparation voix/instrumental et paroles (#81, #82)

L’étape Import accepte deux stems optionnels : **voix isolée** (source de la partition et des
paroles alignées) et **instrumental distinct** (joué en session à la place du mix). Sans stem voix,
le statut affiché est un **repli explicite sur le mix**, jamais une fausse mention d’IA. La
génération de la partition ne lit jamais l’accompagnement lorsqu’un stem voix est fourni. Les
stems Demucs réels s’obtiennent hors navigateur avec `python3 tools/chart/extract.py separate`
(poids locaux explicites, aucun téléchargement ni réseau) puis s’importent comme audio
principal/instrumental + stem voix. Détails complets : [`docs/separation-lyrics.md`](separation-lyrics.md).

## Limites connues

- L’extraction est **monophonique et déterministe** : sur une voix mixée avec un accompagnement
  riche, des chœurs ou des instruments graves, elle peut suivre une harmonie, fusionner des notes
  ou produire des notes parasites. La qualité dépend fortement de la clarté de la mélodie.
- Les notes répétées sans silence et les glissades rapides sont approximées ; la quantification et
  l’alignement sont des brouillons cohérents à relire, pas une transcription musicale exacte.
- La durée minimale de 0,5 s et les seuils fixes ne sont pas réglables depuis l’interface ; le
  calcul s’exécute sur le fil principal (avec cessions périodiques) et peut ralentir sur des
  audios longs ou des appareils mobiles modestes.
- Les formats MP3/OGG dépendent du support de décodage du navigateur ; seuls Chromium headless et
  des WAV de test sont validés automatiquement dans cet environnement. Firefox, Safari, iOS et
  Android physiques restent non testés.
- La séparation neuronale n’est pas exécutée dans le navigateur ; sans stems fournis, la
  partition est générée depuis le mix et la session joue le mix (repli explicite).
- L’exécution réelle de Demucs avec poids `htdemucs` et GPU CUDA/MPS n’est pas vérifiée ici.
