# Karascope

Karaoké local-first : paroles synchronisées, note cible et hauteur de votre voix dans le navigateur.
Aucun compte, aucun backend : les chansons et les réglages restent sur votre appareil.

## État du projet — socle v0.1

Cette version correspond à l’épopée « Socle technique & qualité ». Elle fournit :

- un shell React accessible avec les écrans **Accueil** (`/`), **Session** (`/session`) et
  **Réglages** (`/reglages`), en thème sombre et mouvement réduit ;
- un modèle de partition typé et validé à l’exécution (`chart.json`, secondes flottantes) ;
- un parseur LRC standard et enrichi (métadonnées, mots, offset, erreurs localisées) ;
- une chanson de démonstration libre de droits, **Au clair de la lune**, générée de façon
  déterministe (audio WAV PCM 48 kHz, LRC, partition, crédits, manifeste SHA-256) ;
- un stockage local IndexedDB (CRUD des chansons, migration v1 → v2, gestion du quota) et des
  préférences par appareil dans `localStorage`.

La capture micro, la détection de hauteur, le transport audio et la session de chant réelle
arriveront dans les épopées suivantes. L’écran Session est pour l’instant un aperçu statique.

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

| Commande                | Rôle                                                          |
| ----------------------- | ------------------------------------------------------------- |
| `npm run dev`           | Serveur de développement Vite                                 |
| `npm run build`         | Vérification TypeScript puis build de production dans `dist/` |
| `npm run preview`       | Prévisualisation du build de production                       |
| `npm run typecheck`     | Vérification TypeScript stricte                               |
| `npm run lint`          | ESLint (zéro avertissement toléré)                            |
| `npm run lint:fix`      | ESLint avec corrections automatiques                          |
| `npm run format`        | Formatage Prettier                                            |
| `npm run format:check`  | Vérification du formatage                                     |
| `npm test`              | Tests Vitest (jsdom, Testing Library, fake-indexeddb)         |
| `npm run test:watch`    | Tests en mode veille                                          |
| `npm run test:coverage` | Tests avec rapport de couverture (`coverage/`)                |
| `npm run generate:demo` | Régénère la démo dans `public/demo/`                          |

## Structure

```text
src/
  app/       coque applicative, routes, pages et styles
  audio/     point d’entrée du futur moteur audio (placeholder)
  song/      types, validation de partition, parseur LRC, démo
  storage/   IndexedDB des chansons et préférences locales
  ui/        tokens CSS et composants réutilisables accessibles
scripts/     générateur déterministe de la démo
public/demo/ fichiers générés de « Au clair de la lune »
```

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

## Stockage local

- Base IndexedDB `karascope`, version 2 : store `songs` (métadonnées, partition, LRC) et store
  `songFiles` (Blob audio). La migration depuis la version 1 (audio inline) est automatique.
- Erreurs typées (`SongNotFoundError`, `SongAlreadyExistsError`, `StorageQuotaError`,
  `StorageUnavailableError`, `StorageCorruptionError`) avec messages français prêts à afficher.
- Préférences dans `localStorage`, isolées par appareil, avec valeurs par défaut en cas de stockage
  vide ou corrompu.

## Intégration continue

Le workflow `.github/workflows/ci.yml` s’exécute sur chaque `push` et `pull_request` : `npm ci`,
`typecheck`, `lint`, `format:check`, tests et build, avec cache npm fondé sur `package-lock.json`.
Aucun secret n’est requis et aucun déploiement n’est déclenché.
