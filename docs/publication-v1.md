# Publication statique v1.0 — build, base, hébergement et contrôles (#51)

Karascope 1.0.0 est une application **entièrement statique** : le build produit des fichiers dans
`dist/` à servir tels quels, sans backend, sans base de données et sans variable d’environnement
à l’exécution. Les données utilisateur restent dans le navigateur (IndexedDB et `localStorage`).

## Construire et contrôler la version

```bash
npm ci
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
npm run verify:release
npm run check:reproducible
```

- `npm run build` exécute TypeScript puis Vite et écrit `dist/` (coque, assets hachés, service
  worker `sw.js`, manifeste, icônes, démo, exemple de partition).
- `npm run verify:release` contrôle le bundle : fichiers requis présents, aucun `.env`, secret
  (clé privée, jeton GitHub, clé AWS/Stripe, variable Vite sensible), fixture E2E, source
  TypeScript, test ou source map ; URLs d’`index.html`, manifeste relatif, `sw.js` et précache
  cohérents avec la base. Code de sortie non nul en cas d’échec.
- `npm run check:reproducible` construit deux fois le bundle et compare le SHA-256 de chaque
  fichier ; les deux builds doivent être identiques octet pour octet.

### Déployer sous un sous-chemin

La base Vite est configurable par `KARASCOPE_BASE` (ou `--base` de Vite). Elle pilote
`import.meta.env.BASE_URL`, les URLs d’`index.html` (`%BASE_URL%`), le `basename` du routeur, le
chargement de la démo et de l’exemple de partition, l’enregistrement du service worker et son
périmètre (`scope`), ainsi que toutes les URLs précachées.

```bash
# À la racine d'un domaine : base par défaut « / »
npm run build

# Sur GitHub Pages ou un sous-dossier : base explicite avec barre finale
KARASCOPE_BASE=/karascope/ npm run build
npm run verify:release -- --base=/karascope/
```

Le manifeste PWA utilise volontairement des URLs relatives (`start_url: "./"`, `scope: "./"`,
icônes `icons/...`) afin de rester valide quel que soit le sous-chemin. `dist/` ne doit pas être
modifié après `verify:release` ; en cas de reconstruction, relancer le contrôle.

## HTTPS et contexte sécurisé

Le micro, l’AudioWorklet, le service worker et le Wake Lock exigent un **contexte sécurisé** :

- `https://votre-domaine…` en production (certificat valide, pas de contenu mixte HTTP) ;
- `http://localhost` ou `http://127.0.0.1` toléré pour les tests locaux.

Sur HTTP distant, `getUserMedia` échoue avec le message français `INSECURE_CONTEXT`. Utilisez un
hébergement HTTPS (ou un tunnel HTTPS pour les essais sur téléphone). Le service worker et le
manifeste ne fonctionnent également qu’en HTTPS/localhost.

## Fallback SPA (routes `/session`, `/reglages`, etc.)

Karascope utilise un routeur HTML5 (`BrowserRouter`) avec des URLs propres. Un hébergement
statique doit renvoyer `index.html` pour toute route inconnue, sinon un rechargement direct de
`/session` ou `/karascope/session` produit une 404. Le service worker fournit un repli hors-ligne
**après** le premier chargement, mais ne remplace pas la configuration serveur pour le premier
accès direct.

Exemples de configuration (adapter `/karascope/` à la base choisie) :

### Netlify

`public/_redirects` (copié dans `dist/` au build) ou configuration de redirection :

```text
/*    /index.html   200
```

### Vercel

`vercel.json` :

```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

### GitHub Pages

GitHub Pages n’a pas de règle de réécriture serveur native :

1. construire avec `KARASCOPE_BASE=/nom-du-depot/ npm run build` (ou `--base`) ;
2. ajouter un fichier vide `.nojekyll` dans le dossier publié si nécessaire ;
3. copier `dist/index.html` vers `dist/404.html` (ou utiliser une action qui le fait) : les URLs
   profondes reçoivent `404.html` avec le même contenu et le routeur prend le relais ;
4. vérifier que `sw.js`, `manifest.webmanifest` et les assets sont servis sous `/nom-du-depot/`.

### nginx

```nginx
server {
  listen 443 ssl;
  server_name exemple.fr;
  root /var/www/karascope;

  location = /sw.js {
    add_header Cache-Control "no-cache, max-age=0, must-revalidate";
    try_files $uri =404;
  }

  location /assets/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;
  }

  location / {
    try_files $uri $uri/ /index.html;
  }
}
```

Pour un sous-chemin `/karascope/`, utiliser `root /var/www;` et :

```nginx
location /karascope/ {
  try_files $uri $uri/ /karascope/index.html;
}
```

### Apache

`.htaccess` à la racine publiée (ou dans le sous-dossier avec la base correspondante) :

```apache
FallbackResource /index.html
```

Pour un sous-chemin : `FallbackResource /karascope/index.html`.

### Caddy

```caddyfile
exemple.fr {
  root * /var/www/karascope
  try_files {path} /index.html
  file_server
}
```

### Cache et service worker

- `sw.js` : **ne pas** mettre en cache longuement (`Cache-Control: no-cache, max-age=0,
must-revalidate`) pour que le navigateur détecte les nouvelles versions ; le client compare le
  contenu, le plugin génère un nom de cache SHA-256 et l’application propose un rechargement non
  bloquant.
- `assets/*` hachés par Vite : cache long `immutable` possible.
- `index.html`, `manifest.webmanifest` : cache court ou revalidation.
- Les audios importés ne sont jamais précachés ; leur lecture hors-ligne dépend uniquement de la
  présence du blob dans IndexedDB, pas du service worker.

## PWA, portée et installation

- Le service worker est généré au build à côté de `index.html` (`sw.js`) et enregistré avec
  `scriptUrl = ${BASE_URL}sw.js` et `scope = BASE_URL` ; son précache explicite couvre la coque,
  la démo et les icônes sous la base. Les navigations sont servies par la coque précachée hors
  ligne ; toutes les autres requêtes GET restent réseau seul, sans `cache.put`.
- Le manifeste est installable sur les navigateurs qui le prennent en charge (Chrome/Edge/Android
  en HTTPS) ; sur iOS, l’ajout à l’écran d’accueil et la conservation du stockage restent soumis
  aux limites du système (voir [`safari-compatibilite.md`](safari-compatibilite.md)).
- Aucune ressource tierce n’est chargée : une politique CSP restrictive peut être ajoutée par
  l’hébergeur si elle autorise les scripts/styles de `self`, les `blob:`/`data:` nécessaires aux
  médias et le worker AudioWorklet servi depuis `self`. Testez la politique sur un environnement
  de préproduction avant activation.

## Vérifications locales effectuées

| Contrôle                                                                      | Résultat                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build` (base `/`)                                                    | Réussi ; `dist/` statique généré                                                                                                                                                                                    |
| `npm run verify:release`                                                      | Réussi : 16 fichiers, ~4,94 Mo, aucun secret/fixture/source map                                                                                                                                                     |
| Build sous `KARASCOPE_BASE=/karascope/` + `verify:release --base=/karascope/` | Réussi ; URLs, manifeste relatif et `sw.js` préfixés par `/karascope/`                                                                                                                                              |
| `npm run check:reproducible`                                                  | Réussi : deux builds identiques octet pour octet                                                                                                                                                                    |
| `npm run test:e2e` (Chromium local)                                           | Session, qualité, mobile et PWA hors-ligne verts                                                                                                                                                                    |
| **Lighthouse** (performance/accessibilité/PWA)                                | **Non exécuté** : outil absent de l’environnement et aucun binaire Chrome/Chromium CLI dans le `PATH` ; aucune note Lighthouse n’est revendiquée. À exécuter sur le build de préproduction HTTPS avant publication. |
| **Hébergement réel** (Netlify/Vercel/GitHub Pages/nginx/Apache/Caddy)         | **Non exécuté** : les configurations ci-dessus sont fournies à titre de modèle ; valider le fallback et les en-têtes sur la préproduction.                                                                          |
| **Tag / publication**                                                         | **Aucun tag créé** dans cet environnement ; voir la checklist de [`test-matrix-v1.md`](test-matrix-v1.md)                                                                                                           |

## Limites de publication

- Les navigations profondes dépendent du fallback SPA de l’hébergeur ; un simple serveur de
  fichiers sans réécriture ne suffit pas pour ouvrir `/session` directement (l’accueil et la
  navigation interne fonctionnent néanmoins après chargement de `/`).
- Le mode hors-ligne ne remplace pas les validations réelles sur Android/iOS ; voir
  [`test-matrix-v1.md`](test-matrix-v1.md).
- Lighthouse et les tests multi-navigateurs restent des critères ouverts avant tag v1.0.
