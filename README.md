# Karascope

Karaoké local-first : paroles synchronisées, note cible et hauteur de votre voix dans le navigateur.
Aucun compte, aucun backend : les chansons et les réglages restent sur votre appareil.

## État du projet — session v0.3

Cette version couvre les épopées « Socle technique & qualité », « Moteur audio & détection de
hauteur » et « Session karaoké & visualisation ». Elle fournit :

- un shell React accessible avec les écrans **Accueil** (`/`), **Session** (`/session`),
  **Réglages** (`/reglages`) et **Tuner** (`/tuner`), en thème sombre et mouvement réduit ;
- un modèle de partition typé et validé à l’exécution (`chart.json`, secondes flottantes) ;
- un parseur LRC standard et enrichi (métadonnées, mots, offset, erreurs localisées) ;
- une chanson de démonstration libre de droits, **Au clair de la lune**, générée de façon
  déterministe (audio WAV PCM 48 kHz, LRC, partition, crédits, manifeste SHA-256) ;
- un stockage local IndexedDB (CRUD des chansons, migration v1 → v2, gestion du quota) et des
  préférences par appareil dans `localStorage` ;
- le moteur audio local : capture micro sans traitement voix, pipeline AudioWorklet sans retour
  haut-parleurs, détecteur YIN 65–1200 Hz, conversion en note française et cents, post-traitement
  robuste (plancher de bruit adaptatif, anti-saut d’octave, maintien 150 ms), transport
  `AudioBufferSourceNode`, alignement de latence borné ±300 ms et calibration guidée ;
- la page **Tuner** : démarrage explicite du micro, choix du périphérique, niveau, note, octave,
  cents, clarté, état silence, historique de hauteur sur cinq secondes et erreurs françaises
  traitables ;
- l’écran **Session** complet : chargement de la démo (IndexedDB puis fichiers statiques), machine à
  états (`loading`, `ready`, `countdown`, `playing`, `paused`, `ended`, `error`), compte à rebours
  3-2-1, couloir de hauteur Canvas 2D (fenêtre 5 s, tête de lecture à 35 %, DPR plafonné à 2),
  notes cibles avec repères actif/suivant non colorés, trace de voix en temps réel, courbe F0
  d’origine optionnelle, paroles synchronisées avec mot actif, indicateur de justesse avec
  hystérésis de 100 ms, comparaison d’octave Auto/−12/0/+12, transport, raccourcis clavier,
  gestion de l’onglet masqué, erreurs françaises et régions live discrètes ;
- les Réglages actifs : latence, sensibilité du micro, tolérance de justesse (5–50 cents),
  comparaison d’octave et affichage de la courbe d’origine, persistés par appareil.

La bibliothèque de chansons et l’import arriveront dans l’épopée suivante. Les limites connues du
moteur audio, de la performance et de l’accessibilité sont détaillées dans
[`docs/audio-limites.md`](docs/audio-limites.md), [`docs/session-performance.md`](docs/session-performance.md),
[`docs/session-accessibility.md`](docs/session-accessibility.md) et
[`docs/session-limites.md`](docs/session-limites.md).

## Prérequis

- Node.js 22.12 ou plus récent (Node 24 LTS recommandé)
- npm

## Démarrage

```bash
npm install
npm run dev
```

Vite affiche l’adresse locale (par défaut `http://localhost:5173`). L’application ne fait aucun
appel réseau vers un service tiers en fonctionnement : seuls les fichiers statiques du site sont
servis.

## Scripts

| Commande                       | Rôle                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| `npm run dev`                  | Serveur de développement Vite                                                        |
| `npm run build`                | Vérification TypeScript puis build de production dans `dist/`                        |
| `npm run preview`              | Prévisualisation du build de production                                              |
| `npm run typecheck`            | Vérification TypeScript stricte                                                      |
| `npm run lint`                 | ESLint (zéro avertissement toléré)                                                   |
| `npm run lint:fix`             | ESLint avec corrections automatiques                                                 |
| `npm run format`               | Formatage Prettier                                                                   |
| `npm run format:check`         | Vérification du formatage                                                            |
| `npm test`                     | Tests Vitest (jsdom, Testing Library, fake-indexeddb)                                |
| `npm run test:watch`           | Tests en mode veille                                                                 |
| `npm run test:coverage`        | Tests avec rapport de couverture (`coverage/`)                                       |
| `npm run generate:demo`        | Régénère la démo dans `public/demo/`                                                 |
| `npm run generate:e2e-fixture` | Régénère la fixture WAV du micro factice dans `e2e/fixtures/`                        |
| `npm run test:e2e`             | Build puis tests Playwright Chromium (prérequis : `npx playwright install chromium`) |
| `npm run measure:session`      | Profilage 60 fps de trois lectures de la démo (rapport JSON)                         |

## Structure

```text
src/
  app/       coque applicative, routes, pages (Accueil, Session, Réglages, Tuner) et styles
  app/session/ composants de la session (canvas, paroles, justesse, transport)
  audio/     capture micro, pipeline AudioWorklet, détecteur YIN, post-traitement,
             transport, latence, moteur du Tuner
  session/   machine à états, contrôleur, paroles, géométrie du couloir, trace de voix,
             octave, justesse, renderer Canvas, chargement de la démo
  song/      types, validation de partition, parseur LRC, démo
  storage/   IndexedDB des chansons et préférences locales
  ui/        tokens CSS et composants réutilisables accessibles
e2e/         tests Playwright, fixture WAV du micro factice
docs/        limites, performance, accessibilité et choix techniques
scripts/     générateur déterministe de la démo, fixture E2E, mesure de performance
public/demo/ fichiers générés de « Au clair de la lune »
```

## Session de chant

- La démo est chargée depuis IndexedDB si elle a été importée, sinon depuis `public/demo/`.
- **Compte à rebours** : le micro s’ouvre au clic sur « Démarrer la session », puis 3-2-1 (1 s
  chacun) précède `transport.play(0)` ; le transport n’avance pas pendant le décompte et une pause
  ou un onglet masqué reprend au chiffre restant.
- **Raccourcis clavier** (inactifs dans les champs de saisie, les contrôles natifs et avec
  `Ctrl`/`Meta`/`Alt`) :
  - `Espace` : lecture/pause (ou Rejouer depuis la fin) ;
  - `←` / `→` : reculer/avancer de 5 s ;
  - `R` : recommencer (retour à 0 et reprise, ou compte à rebours depuis la fin).
- **Repères non colorés** : note active = triangle + trait médian, note suivante = pointillés +
  chevron, voix = trait épais avec contour, courbe d’origine = pointillés fins ; la légende et les
  états de justesse portent texte et icône.
- **Justesse** : six états (`attente`, `silence`, `juste`, `trop-bas`, `trop-haut`,
  `mauvaise-note`), hystérésis de 100 ms, tolérance réglable de 5 à 50 cents (35 par défaut) sans
  redémarrage. L’absence de voix fiable ne produit jamais « juste ».
- **Octave** : `Auto` choisit parmi {−12, 0, +12} l’octave qui minimise l’écart médian sur une
  fenêtre glissante ; sans voix fiable, le décalage reste à 0. Le choix ne modifie jamais la
  partition.
- **Erreurs** : micro refusé/perdu, audio illisible, partition vide, paroles absentes, absence de
  voix détectée et recherche hors notes ont des messages français et des actions de reprise (voir
  [`docs/session-limites.md`](docs/session-limites.md)).
- **Performance** : le canvas est dessiné hors React, avec DPR plafonné à 2 ; les mesures Chromium
  (60 fps moyens, 0 frame > 33 ms, 0 tâche longue) et leurs limites sont dans
  [`docs/session-performance.md`](docs/session-performance.md).
- **Accessibilité** : contrastes, mouvement réduit, zoom texte 200 %, clavier, ARIA et limites
  connues sont dans [`docs/session-accessibility.md`](docs/session-accessibility.md).

## Moteur audio et Tuner

- Le module worklet est embarqué au build sous forme d’asset séparé
  (`dist/assets/karascope-worklet-*.js`) et chargé via `?worker&url`.
- Le micro n’est jamais ouvert au chargement : il démarre dans le Tuner ou au clic sur Démarrer
  dans la session, puis s’arrête à la sortie de la page ou à la fin de la chanson. Aucun son n’est
  renvoyé aux haut-parleurs.
- Détecteur YIN (fenêtre 2048, hop 1024 à 48 kHz) : environ 1,1 ms par trame mesurés sur la machine
  de développement, soit une large marge pour une cadence de 20 ms. Voir
  [`docs/audio-limites.md`](docs/audio-limites.md) pour les limites, la robustesse au bruit et les
  critères non vérifiables sans micro physique ni navigateur réel.
- Le décalage manuel de latence (`−300` à `+300` ms, pas de 5 ms) et la sensibilité micro sont
  modifiables dans **Réglages** et enregistrés par appareil dans `localStorage`.
- L’étude sur l’intégration éventuelle de CREPE WASM/ONNX conclut à un **no-go** pour le bundle
  de production : [rapport d’étude](docs/research/crepe-wasm-onnx.md).

## Démonstration « Au clair de la lune »

Le script `scripts/generate-demo.mjs` synthétise la mélodie guide et l’accompagnement, puis écrit :

- `au-clair-de-la-lune.wav` — PCM 48 kHz, mono, 16 bits, 45 s ;
- `au-clair-de-la-lune.lrc` — paroles synchronisées ;
- `au-clair-de-la-lune.chart.json` — partition valide (notes cibles, paroles, crédits) ;
- `CREDITS.md` — crédits et mention du domaine public ;
- `manifest.json` — tailles et empreintes SHA-256.

La génération est déterministe : deux exécutions produisent les mêmes octets. Les tests vérifient
que les fichiers versionnés dans `public/demo/` correspondent au script, que la partition est
valide, que le LRC est aligné à 50 ms près et que l’en-tête WAV annonce la bonne durée.

## Tests E2E et fixture micro factice

Le test E2E `e2e/session.spec.ts` lance la session dans Chromium avec un flux micro simulé :

```bash
npx playwright install chromium   # avec --with-deps sur une machine nue
npm run test:e2e
```

- `scripts/generate-e2e-fixture.mjs` génère `e2e/fixtures/au-clair-de-la-lune-voix-factice.wav`
  (WAV PCM mono 48 kHz 16 bits, silence de 3 s pour le compte à rebours puis les 44 notes de la
  démo, 48,5 s). `npm run generate:e2e-fixture` le régénère ; un test Vitest vérifie qu’il est
  déterministe et identique au fichier versionné.
- Chromium est lancé avec `--use-fake-ui-for-media-stream`, `--use-fake-device-for-media-stream`
  et `--use-file-for-fake-audio-capture=<fixture>`, un viewport 1280×900 à DPR 2.
- Le test attend les attributs `data-*` (jamais les pixels) : `data-session-status`,
  `data-target-midi`, `data-voice-midi`, `data-justesse-state`, `data-voice-points`,
  `data-voice-points-drawn`, `data-notes-drawn`, `data-pitch-dpr`. Il vérifie les premières notes
  (Do4, Ré4, Mi4, Ré4), la détection de la voix, la justesse « juste », la trace dessinée et
  l’arrêt/pause. Il a passé trois fois consécutivement (`--repeat-each=3`) sur Chromium 161.
- `e2e/session-quality.spec.ts` vérifie en plus la mise en page à 1024 px, le zoom texte 200 %,
  les contrastes calculés et `prefers-reduced-motion`.

## Stockage local

- Base IndexedDB `karascope`, version 2 : store `songs` (métadonnées, partition, LRC) et store
  `songFiles` (Blob audio). La migration depuis la version 1 (audio inline) est automatique.
- Erreurs typées (`SongNotFoundError`, `SongAlreadyExistsError`, `StorageQuotaError`,
  `StorageUnavailableError`, `StorageCorruptionError`) avec messages français prêts à afficher.
- Préférences dans `localStorage`, isolées par appareil, avec valeurs par défaut en cas de stockage
  vide ou corrompu.

## Intégration continue

Le workflow `.github/workflows/ci.yml` s’exécute sur chaque `push` et `pull_request` : `npm ci`,
`typecheck`, `lint`, `format:check`, tests, build et tests E2E Playwright sur Chromium, avec cache
npm fondé sur `package-lock.json`. Aucun secret n’est requis et aucun déploiement n’est déclenché.
