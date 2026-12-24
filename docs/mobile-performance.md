# Session mobile — performances, écran allumé et orientation (#45)

Rapport reproductible de la vue compacte sur smartphone **émulé** dans Chromium headless.
Les chiffres bruts sont dans [`mobile-performance.json`](mobile-performance.json) et générés par :

```bash
npm run build
npm run measure:session -- --profile=mobile --readings=3 --output=docs/mobile-performance.json
```

> **Portée de validation.** L'émulation Playwright (390×844, DPR 3, tactile, `isMobile`)
> exerce la vue compacte, le canvas plafonné et l'audio avec micro factice, mais **ce n'est pas un
> appareil Android physique**. Les mesures de batterie réelle, de FPS sur GPU mobile et de
> comportement d'écran verrouillé restent à valider sur Android Chrome selon
> [`test-matrix-v1.md`](test-matrix-v1.md). Les cases correspondantes ne sont pas cochées ici.

## Décisions techniques

- **Plafond DPR mobile à 1,5** (`MOBILE_MAX_LANE_DPR = 1.5`) contre 2 sur ordinateur. Le canvas
  compact est plafonné par `computeCanvasDimensions(..., maxDpr)`, ce qui réduit la surface de
  remplissage d'environ 44 % face à un DPR 2 sur un écran DPR 3 (1,5² / 2² = 0,5625), tout en
  gardant un rendu net. Le plafond est exposé dans `data-lane-max-dpr` / `data-max-dpr` et
  documenté dans `src/session/laneGeometry.ts`.
- **Fenêtre du couloir à 2 s** en vue compacte (`COMPACT_LANE_WINDOW_SECONDS = 2`), contre 5 s sur
  ordinateur ; la même boucle `requestAnimationFrame` et le même moteur de rendu sont réutilisés.
- **Mouvement réduit** : en plus des CSS qui neutralisent animations et transitions, la boucle du
  canvas plafonne le dessin à 30 images/s (`data-frame-cap="30"`) tout en gardant la lecture
  audio à sa cadence normale. Le test unitaire vérifie 3 rendus sur 5 timestamps répartis sur
  101 ms.
- **Wake Lock** (`src/session/wakeLock.ts`) : `ScreenWakeLock` encapsule
  `navigator.wakeLock.request('screen')` et absorbe toute erreur (API absente, contexte non
  sécurisé, page masquée, batterie faible). Le verrou est demandé au démarrage (après l'ouverture
  du micro, avant le compte à rebours), libéré en pause, à la fin et à la sortie, et réacquis à la
  reprise ou au retour de visibilité si la session joue encore. Un échec n'empêche jamais le
  compte à rebours ni la lecture. L'état est exposé via `data-wake-lock="active|inactive"`.
- **Orientation** : en vue compacte portrait, un encart discret (`role="note"`,
  `data-testid="orientation-hint"`) suggère « Tournez votre téléphone en paysage pour plus de
  confort. » sans interrompre la lecture. Il disparaît en paysage. La disposition paysage
  (couloir et note côte à côte, transport visible) est vérifiée par test E2E.

## Résultats du 24 décembre 2026 — profil mobile émulé

Environnement : Debian GNU/Linux 13, `linux/arm64` (conteneur), Node.js `v26.15.1`, Chromium
`161.0.8219.4` (canal `chromium`, headless, `--enable-precise-memory-info`), viewport 390×844,
DPR 3, `isMobile` + `hasTouch`, micro factice WAV PCM 48 kHz. Démo « Au clair de la lune » 45 s.

Disposition mesurée pendant la lecture : `layout=compact`, `laneWindowSeconds=2`,
`laneMaxDpr=1.5`, `canvasDpr=1.5`, `canvasFrameCap=60`.

| Lecture | Durée   | FPS moyen | p95 (ms) | Max (ms) | Frames > 33 ms | Tâches longues | Mémoire début → fin | DPR |
| ------- | ------- | --------- | -------- | -------- | -------------- | -------------- | ------------------- | --- |
| 1       | 45,01 s | 60,00     | 16,7     | 16,7     | 0 (0 %)        | 0              | 8,54 → 10,34 Mo     | 1,5 |
| 2       | 45,00 s | 60,00     | 16,8     | 16,8     | 0 (0 %)        | 0              | 8,15 → 10,56 Mo     | 1,5 |
| 3       | 45,03 s | 59,98     | 16,7     | 16,8     | 0 (0 %)        | 0              | 11,76 → 10,54 Mo    | 1,5 |

- **FPS moyen** : 59,99 sur les trois lectures ; 0 frame > 33 ms ; 0 tâche longue (> 50 ms).
- **Canvas** : 2 887 puis 2 904 puis 2 905 rendus par lecture, environ un rendu par frame.
- **Mémoire après trois lectures** : 10,54 Mo en fin de 3ᵉ lecture, sans croissance monotone
  (pic transitoire 11,76 Mo avant la 3ᵉ lecture puis retour sous le niveau de la 1ʳᵉ). Aucune
  erreur non gérée. Les compteurs `voicePoints` restent bornés (1–2 points sur la fixture), ce qui
  est cohérent avec la trace circulaire de durée fixe ; aucune file de messages audio non bornée
  n'est observée. Une mesure prolongée sur appareil physique reste recommandée.
- **Batterie** : Chromium headless expose `navigator.getBattery()` mais rapporte un état artificiel
  (`level=1`, `charging=true`, `chargingTime=0`) sans consommation réelle. La batterie **n'est
  donc pas mesurable de manière significative** dans cet environnement ; le rapport JSON consigne
  ces valeurs telles quelles avec leur limite. Le critère « rapport batterie sur appareil de
  référence » reste non coché en attente d'un Android réel.
- **Wake Lock** : l'API n'est pas accordée en headless (`data-wake-lock` reste `inactive`) ;
  l'absence d'échec bloquant est couverte par les tests unitaires avec un faux verrou (demande,
  libération en pause/fin, réacquisition, échec toléré).

## Critères #45

| Critère                                                                   | État                 | Preuve / limite                                                                                         |
| ------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------- |
| Canvas mobile plafonné à un DPR de 1,5 ou 2, plafond documenté            | Vérifié              | Tests unitaires + E2E `data-pitch-dpr="1.5"` à DPR 3 ; plafond 1,5 documenté ci-dessus                  |
| Wake Lock demandé au démarrage, libéré pause/fin, échec non bloquant      | Vérifié (unitaire)   | `SessionPage.mobile.test.tsx`, `wakeLock` non accordé en headless                                       |
| Indication paysage discrète en portrait, sans interrompre                 | Vérifié              | Test unitaire + E2E portrait/paysage                                                                    |
| Animations réduites respectées ; 30 fps minimum, idéalement 60            | Vérifié en émulation | Plafond 30 fps en mouvement réduit testé ; 59,99 fps moyen en émulation ; appareil physique non testé   |
| Rapport navigateur, FPS moyen, mémoire après 3 lectures, batterie         | Partiel              | FPS/mémoire/navigateur mesurés en émulation ; batterie non significative et appareil physique non testé |
| Aucune fuite mémoire ni croissance des messages audio en lecture complète | Partiel              | Trois lectures complètes sans erreur ni croissance monotone ; pas de profil long sur appareil réel      |
