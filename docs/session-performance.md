# Session de chant — performance et profilage 60 fps (#33)

Ce rapport consigne la méthode, les mesures et les limites du profilage de l’écran Session.
Les chiffres bruts sont versionnés dans [`session-performance.json`](session-performance.json) et
reproductibles avec `npm run measure:session` après `npm run build`.

## Architecture et discipline de rendu

- **Aucun Zustand** : l’état de session vit dans un contrôleur externe
  (`src/session/controller.ts`) consommé via `useSyncExternalStore`. Deux instantanés sont exposés :
  `getSnapshot()` (signature grossière : statut, note active/suivante, ligne de paroles, octave,
  options, état de justesse sans les cents) et `getLiveSnapshot()` pour la position, les cents et
  la jauge.
- **Couloir Canvas hors React** : `PitchLaneCanvas` est mémorisé (`React.memo`) et sa boucle
  `requestAnimationFrame` lit directement `controller.getLaneData()`. Aucun `setState` n’est
  déclenché par frame ; le canvas expose `data-render-count` et les compteurs de dessin.
- **Tampons typés** : la trace de voix (`src/session/voiceTrace.ts`) utilise un anneau de
  `Float32Array` de taille fixe et purge les points au-delà de la traînée de 2,5 s.
- **DPR plafonné à 2** : `computeCanvasDimensions` plafonne le ratio de pixels à `MAX_LANE_DPR = 2`
  (constante testée et documentée), ce qui divise par plus de deux le coût de remplissage sur les
  écrans DPR 3 tout en restant net.
- **Abonnements ciblés** : `LyricsPanel` et `TransportBar` ne s’abonnent qu’au snapshot grossier ;
  `TransportProgress` et `JustesseIndicator` s’abonnent au flux live. Le contrôleur ne notifie le
  flux grossier que lorsque la signature change réellement.
- **Preuve de non re-render par frame** : `src/app/session/PitchLaneCanvas.test.tsx` enveloppe le
  canvas dans un `React.Profiler` et vérifie qu’après 10 frames simulées le nombre de commits React
  reste identique, alors que `data-render-count` augmente de 10. Le même test vérifie le plafond DPR
  (1/2/3 → 2) et le comportement après pause, reprise et recherche.

## Méthode de mesure

```bash
npm run build
npx playwright install chromium   # une seule fois
npm run measure:session           # 3 lectures de la démo, rapport JSON
```

Le script `scripts/measure-session.mjs` :

1. démarre un serveur `vite preview` local (aucun appel réseau externe) ;
2. lance Chromium en mode headless avec le micro factice
   (`--use-fake-ui-for-media-stream`, `--use-fake-device-for-media-stream`,
   `--use-file-for-fake-audio-capture=e2e/fixtures/au-clair-de-la-lune-voix-factice.wav`) ;
3. règle un viewport 1280×900 à DPR 2, démarre la session, puis enchaîne **trois lectures
   complètes** de la démo via « Rejouer » ;
4. pendant chaque lecture, échantillonne les frames avec `requestAnimationFrame`, observe les
   tâches longues avec `PerformanceObserver({ type: 'longtask' })`, lit `performance.memory`
   (`--enable-precise-memory-info`) et les compteurs `data-render-count` / `data-voice-points-drawn`.

## Résultats du 24 décembre 2026

Environnement : Debian GNU/Linux 13 (trixie), `linux/arm64` (conteneur), Node.js `v26.15.1`,
Chromium `161.0.8219.4` (canal `chromium`, headless), viewport 1280×900, DPR 2, micro factice WAV
PCM 48 kHz. Démo « Au clair de la lune » de 45 s, trois lectures consécutives (135 s de lecture).

| Lecture | Durée   | Frames | FPS moyen | Moyenne (ms) | p95 (ms) | p99 (ms) | Max (ms) | Frames > 33 ms | Tâches longues | DPR |
| ------- | ------- | ------ | --------- | ------------ | -------- | -------- | -------- | -------------- | -------------- | --- |
| 1       | 44,98 s | 2699   | 60,00     | 16,67        | 16,80    | 16,80    | 16,80    | 0 (0 %)        | 0              | 2   |
| 2       | 44,99 s | 2700   | 60,00     | 16,67        | 16,70    | 16,80    | 16,80    | 0 (0 %)        | 0              | 2   |
| 3       | 44,99 s | 2700   | 60,00     | 16,67        | 16,70    | 16,80    | 16,80    | 0 (0 %)        | 0              | 2   |

- **FPS moyen** : 60,00 sur les trois lectures ; **0 frame > 33 ms** (0 %) ; **0 tâche longue**
  (> 50 ms) après le chargement.
- **Canvas** : `data-render-count` (cumulé) passe de 2 886 à 5 789 puis 8 691, soit environ
  2 886 à 2 903 rendus par lecture (proche d’une boucle par frame, sans re-render React par frame).
- **Mémoire** (`usedJSHeapSize`) : 8,65 → 11,52 → 9,39 Mo au début des lectures, 10,17 → 11,72 →
  8,40 Mo à la fin ; pas de croissance monotone ni de fuite détectée (variation maximale d’environ
  1,9 Mo, attribuable au ramasse-miettes et aux tampons réutilisés).
- **Batterie** : l’API headless expose un état artificiel (`level=1`, `charging=true`) ; aucune
  consommation réelle n’est mesurée (voir le rapport mobile et la matrice de tests manuels).
- **Erreurs** : aucune erreur non gérée pendant les lectures.

## Profil mobile

Le script accepte aussi `--profile=mobile` (viewport 390×844, DPR 3, tactile, vue compacte,
canvas plafonné à 1,5) ; les mesures et limites sont dans
[`mobile-performance.md`](mobile-performance.md) et [`mobile-performance.json`](mobile-performance.json).

## Limites connues et critères non vérifiés

- **Navigateur unique** : seuls Chromium headless a été mesuré. Firefox desktop et Chrome desktop
  avec accélération graphique réelle n’étaient pas disponibles dans cet environnement ; les
  critères « Chrome et Firefox desktop » et « machine de référence » ne sont donc pas cochés.
- **Durée de la démo** : la démo livrée dure 45 s (choix de l’épopée #1) ; trois lectures couvrent
  135 s et non trois minutes. Le critère « démo de trois minutes » n’est pas coché tel quel.
- **Micro factice** : le coût du vrai `getUserMedia` + périphérique physique n’est pas mesuré ;
  le micro factice exerce toutefois le pipeline AudioWorklet, YIN et le post-traitement à 50 Hz.
- **Headless** : la composition graphique réelle (GPU, écran 60/120 Hz, onglet visible) peut
  différer ; le mode headless sert de plancher reproductible.
- **Profilage React en navigateur** : la preuve de non re-render par frame vient du test
  `React.Profiler` sous Vitest ; le build de production ne contient pas React DevTools.
