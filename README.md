# Karascope

Karaoké **local-first** : paroles synchronisées, note cible et hauteur de votre voix dans le
navigateur. Aucun compte, aucun backend, aucun envoi de fichier : les chansons, les réglages et
votre voix restent sur votre appareil.

Version **1.0.0** — voir [`CHANGELOG.md`](CHANGELOG.md).

## À quoi ça sert

- **Chanter juste en voyant sa voix** : un couloir de hauteur affiche la mélodie cible, la trace
  de votre voix en temps réel et, en option, la courbe F0 d’origine en pointillés.
- **Paroles synchronisées** : LRC standard ou enrichi (mot par mot) ou sous-titres **SRT**, avec
  mise en évidence accessible de la ligne, du mot et de la syllabe alignée actifs (repères non
  colorés, `aria-current`, progression sans re-render) et filtrage automatique (texte et
  ponctuation uniquement : emojis, symboles décoratifs et balises de style retirés). En vue mobile
  compacte, une seule ligne de paroles reste lisible.
- **Justesse en direct** : note française, octave, cents et état de justesse (juste, trop bas,
  trop haut, mauvaise note, silence, attente) avec des repères non colorés.
- **Score, combo et bilan** : score local par phrase et global (barème documenté), combo avec
  ruptures, temps juste, résumé de fin de chanson avec trois passages à retravailler et aperçu
  des notes et de la voix ; affichage désactivable dans les Réglages.
- **Transposition ±6 demi-tons** : musique et notes cibles décalées sans changer tempo ni durée,
  avec calcul local hors ligne, latence ajoutée nulle et repli si indisponible.
- **Boucle A-B** : répétez un passage difficile avec points A/B, compte à rebours, retour avec
  fondu bref et raccourcis `A`/`B`/`X`.
- **Génération automatique de partition** : à l’import, la partition cible est calculée dans le
  navigateur depuis l’audio et les sous-titres (F0, notes, alignement syllabique), avec progression
  et annulation, sans backend ni modèle embarqué.
- **Enregistrement local** : enregistrez votre voix pendant la session, écoutez et téléchargez le
  résultat depuis l’appareil, puis effacez-le après confirmation.
- **Import local simplifié** : audio MP3/WAV/OGG (50 Mo max) et sous-titres **LRC ou SRT**
  obligatoires (2 Mo max), filtrage texte/ponctuation, puis génération automatique de la partition
  dans le navigateur. Stems **voix isolée** (génère la partition et les paroles alignées) et
  **instrumental** (joué en session) optionnels ; sans stem voix, un repli explicite sur le mix est
  affiché. Les vrais stems Demucs s’obtiennent hors navigateur avec `tools/chart/extract.py
separate` (poids locaux explicites).
- **Réglages par appareil** : micro, volume, sensibilité, latence, tolérance de justesse,
  comparaison d’octave, courbe d’origine, affichage du score et du résumé, contraste et mouvement
  réduit.
- **Mobile** : vue compacte sous 768 px ou en paysage de téléphone, cibles tactiles de 44 px,
  safe areas (encoches), canvas plafonné à un DPR de 1,5, Wake Lock (écran maintenu allumé) et
  latence réglable de −400 à +400 ms par pas de 10 ms.
- **Hors-ligne** : PWA installable (selon navigateur), service worker maison qui précache la coque
  et la démo, sans jamais mettre en cache les audios importés.

## Démarrage rapide

### Utiliser l’application

1. Ouvrez Karascope dans un navigateur récent (voir la section navigateurs ci-dessous).
2. Au premier lancement, l’assistant d’installation propose trois étapes : casque, test du micro,
   puis calibration ou réglage manuel de la latence. Chaque étape peut être passée et relancée
   depuis **Réglages**.
3. Sur l’**Accueil**, lancez la démo « Au clair de la lune » ou importez vos chansons depuis
   **Import**.
4. Branchez un **casque filaire** si possible, puis ouvrez **Session** : le micro n’est demandé
   qu’après un clic explicite sur « Démarrer la session ». Un compte à rebours 3-2-1 précède la
   lecture.

### Développer et construire localement

Prérequis : **Node.js 22.12 ou plus récent** (Node 24 LTS recommandé) et **npm**.

```bash
npm install
npm run dev
```

Vite affiche l’adresse locale par défaut `http://localhost:5173`. Le serveur de développement
n’enregistre jamais de service worker. Pour tester le build de production :

```bash
npm run build
npm run preview
```

Le build de production est un ensemble de fichiers **statiques** dans `dist/` : aucun serveur
applicatif, aucune base de données et aucune variable d’environnement à l’exécution. Pour un
déploiement sur un sous-chemin :

```bash
KARASCOPE_BASE=/karascope/ npm run build
npm run verify:release -- --base=/karascope/
```

Les instructions de publication (fallback SPA, HTTPS, en-têtes de cache, GitHub Pages, Netlify,
Vercel, nginx, Apache, Caddy) sont dans [`docs/publication-v1.md`](docs/publication-v1.md).

## Navigateurs et appareils

Karascope détecte les **capacités** (Web Audio, `getUserMedia`, `AudioWorklet`, canvas 2D, service
worker, Wake Lock) et affiche un message français non bloquant si une capacité manque ; il ne
bloque jamais sur l’agent utilisateur.

| Configuration                        | Attendu / implémenté                                                  | Validation réelle dans cet environnement                           |
| ------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Chromium desktop (Linux, Playwright) | Tous les écrans, session, mobile simulé, PWA hors-ligne               | **Validé automatiquement** (micro factice, pas de micro physique)  |
| Chrome et Edge desktop               | Même moteur Chromium, fonctionnalités standard                        | **Non testé** sur poste réel (non disponible ici)                  |
| Firefox desktop                      | Web Audio, AudioWorklet, canvas, PWA                                  | **Non testé** (non installé ici)                                   |
| Safari desktop 17/18 (macOS)         | Repli `webkitAudioContext`, reprise sur geste, contexte `interrupted` | **Non testé** (pas de macOS ici)                                   |
| Android Chrome (smartphone réel)     | Vue compacte, tactile, Wake Lock, latence ±400 ms, PWA                | **Non testé** sur appareil physique (émulation Chromium seulement) |
| Safari iOS 17/18 (iPhone)            | Optionnel ; limitations de stockage et PWA iOS documentées            | **Non testé** (pas d’iPhone ici)                                   |

> **Honnêteté de validation.** L’environnement de cette version est Linux arm64 avec Chromium
> headless/Playwright. Aucun appareil Android physique, iPhone, Safari, Firefox ou Edge n’a été
> exécuté. Les critères correspondants restent **non cochés** dans
> [`docs/test-matrix-v1.md`](docs/test-matrix-v1.md) et les correctifs Safari sont décrits dans
> [`docs/safari-compatibilite.md`](docs/safari-compatibilite.md).

Le micro exige un **contexte sécurisé** : `https://…` ou `http://localhost`. Sur un déploiement
HTTP distant, le navigateur refuse le micro (message français dédié `INSECURE_CONTEXT`).

## Utilisation détaillée

### Casque, latence et Bluetooth

- Un **casque filaire** limite l’écho, le larsen et la latence ; il est recommandé pour chanter.
- Le **Bluetooth** ajoute souvent **150 à 250 ms** (parfois davantage selon le codec et le
  téléphone). La compensation manuelle reste approximative : mesurez avec la calibration guidée
  ou ajustez le curseur par pas de 10 ms sur mobile (bornes −400 à +400 ms) et de 5 ms sur
  ordinateur (bornes −300 à +300 ms).
- Un offset **positif** avance la voix pour compenser un retour audio retardé ; un offset négatif
  la retarde. La valeur est enregistrée **par appareil** dans `localStorage`.
- Le protocole d’alignement en plusieurs essais (seuil de 60 ms) est décrit dans
  [`docs/test-matrix-v1.md`](docs/test-matrix-v1.md).

### Importer une chanson

Dans **Import** (`/import`) :

1. Déposez ou choisissez un fichier audio **MP3, WAV ou OGG** (50 Mo maximum), qui est décodé
   localement pour vérifier sa durée et fournir les échantillons PCM à l’analyse.
2. Ajoutez obligatoirement un fichier de sous-titres **LRC** (standard ou enrichi) ou **SRT**
   (sous-titres `.srt`, horodatages `HH:MM:SS,mmm` ou point), 2 Mo maximum. Les erreurs LRC sont
   localisées par numéro de ligne et les SRT invalides (vide, timestamp invalide, aucun cue) sont
   refusés avec un message clair. Les paroles sont **filtrées** pour ne conserver que le texte et
   la ponctuation (emojis, symboles et balises retirés ; voir
   [`docs/import-srt-filtrage.md`](docs/import-srt-filtrage.md)). Le titre et l’artiste sont
   préremplis depuis les métadonnées LRC si elles existent, puis modifiables.
3. Lancez la **génération automatique de la partition** : elle s’exécute dans le navigateur à
   partir de l’audio et des sous-titres, avec progression, annulation et messages français clairs
   en cas d’échec (audio silencieux, trop court, aucune voix détectée, etc.). Aucun fichier
   `chart.json` n’est demandé : l’import se limite à l’audio et aux sous-titres. Détails, seuils et
   limites :
   [`docs/import-generation-locale.md`](docs/import-generation-locale.md).
4. Vérifiez le résumé (durée, notes, alignement syllabique, aperçu des paroles), puis enregistrez :
   rien n’est écrit dans IndexedDB avant la validation finale, et une annulation ne laisse pas de
   blob orphelin.

Le format des partitions générées ou existantes, du LRC et du SRT — champs obligatoires, unités en
**secondes flottantes** (jamais de millisecondes), notes MIDI 0–127, tri, exemples JSON/LRC/SRT
complets, erreurs françaises fréquentes et règles exactes de filtrage — est documenté dans
[`docs/chart-format.md`](docs/chart-format.md) et [`docs/import-srt-filtrage.md`](docs/import-srt-filtrage.md).

### Session de chant

- La démo est chargée depuis IndexedDB si elle a été importée, sinon depuis `public/demo/`.
- **Compte à rebours** : le micro s’ouvre au clic sur « Démarrer la session », puis 3-2-1 précède
  la lecture ; une pause ou un onglet masqué reprend au chiffre restant.
- **Raccourcis clavier** (inactifs dans les champs de saisie et avec `Ctrl`/`Meta`/`Alt`) :
  `Espace` lecture/pause (ou Rejouer depuis la fin), `←`/`→` reculer/avancer de 5 s, `R`
  recommencer, `A`/`B` définir les points de boucle, `X` effacer la boucle.
- **Score et combo** : chaque trame cible dans la tolérance vaut 100 points ; le score est la part
  de trames justes, un silence prévu ne casse pas le combo, une erreur ou une note manquée le
  remet à zéro. L’affichage se met à jour sans re-render React par trame et double chaque état
  d’une icône et d’un libellé.
- **Bilan de fin** : score, temps juste, meilleure série, notes manquées, jusqu’à trois passages
  sous 70 % (avec position et libellé) et aperçu SVG par formes distinctes ; sans voix fiable,
  aucun score trompeur n’est affiché. « Rejouer » remet tout à zéro, « Retour à l’accueil »
  libère le micro.
- **Affichage optionnel du score et du résumé** : dans **Réglages → Affichage**, la case
  « Afficher le score, le combo et le résumé de fin de chanson » (activée par défaut, persistant
  par appareil) masque ces deux panneaux sans bloquer la session : couloir, paroles, justesse,
  transport, « Rejouer » et « Retour » restent disponibles.
- **Transposition** : sélecteur −6 à +6 demi-tons ; l’audio est traité localement hors ligne
  (time-stretch WSOLA + rééchantillonnage) à tempo et durée constants, notes et courbe F0
  affichées sont décalées sans modifier le chart, et le changement de tampon se fait à position
  constante avec un fondu de 12 ms. La validation comparative est dans
  [`docs/transpose-validation.json`](docs/transpose-validation.json).
- **Boucle A-B** : définir A puis B (B avant A est refusé avec un message clair), retour à A après
  compte à rebours 3-2-1 et fondu de 12 ms ; pause, reprise, recherche et effacement restent
  cohérents ; les points sont conservés pendant la session et oubliés au changement de chanson.
  Repères non colorés sur le couloir : A = triangle + trait continu, B = carré + pointillés.
- **Enregistrement local** : bouton « Enregistrer ma performance » en lecture, voix seule depuis le
  micro de la session, indicateur textuel `● REC`, arrêt automatique à la pause, à la fin ou à la
  sortie, écoute et téléchargement via URL Blob locale, effacement après confirmation. Sans
  `MediaRecorder`, un message français l’explique et la session reste jouable.
- **Repères non colorés** : note active = triangle + trait médian, note suivante = pointillés +
  chevron, voix = trait épais avec contour, courbe d’origine = pointillés fins. Chaque état de
  justesse porte un libellé et une icône.
- **Justesse** : six états (`attente`, `silence`, `juste`, `trop-bas`, `trop-haut`,
  `mauvaise-note`), hystérésis de 100 ms, tolérance de 10 à 50 cents (35 par défaut) modifiable en
  direct. Sans voix fiable, l’état n’est jamais « juste ».
- **Octave** : `Auto` choisit parmi {−12, 0, +12} l’octave qui minimise l’écart médian sur une
  fenêtre glissante ; le choix ne modifie jamais la partition.
- **Mobile compact** : sous 768 px (ou en paysage de téléphone), une seule ligne de paroles, couloir
  de 2 s, note géante, contrôles tactiles de 44 px, encoche gérée par safe areas et suggestion
  discrète de passer en paysage. Le canvas est plafonné à un DPR de 1,5 et le mode mouvement réduit
  plafonne son dessin à 30 images/s (audio inchangé). En lecture, Karascope demande un **Wake Lock**
  si le navigateur le permet ; toute absence ou erreur est tolérée sans bloquer la session.
- **Erreurs** : micro refusé/perdu, audio illisible, partition vide, paroles absentes, absence de
  voix et recherche hors notes ont des messages français et des actions de reprise.

### Confidentialité et stockage local

- **Aucun compte, aucun backend, aucune télémétrie.** L’application ne fait aucun appel réseau vers
  un service tiers : seuls les fichiers statiques du site sont servis et les formats audio sont
  décodés dans le navigateur.
- Les chansons importées (métadonnées, partition, LRC, blob audio) sont stockées dans **IndexedDB** ;
  les préférences et l’état d’onboarding sont dans **`localStorage`**, par appareil.
- **Enregistrement de performance** : il reste en mémoire dans la session (URL Blob locale), n’est
  jamais envoyé sur le réseau, n’est pas écrit dans IndexedDB ni ajouté à la bibliothèque, et son
  URL est révoquée à l’effacement, au rejeu ou à la sortie de la session.
- **Stockage** (`/stockage`) affiche l’occupation, permet de supprimer une chanson avec
  confirmation et de nettoyer les blobs orphelins. Effacer les données du site dans le navigateur
  supprime tout le contenu Karascope.
- La PWA précache uniquement la coque et la démonstration intégrée ; les audios importés ne sont
  jamais mis en cache par le service worker.
- Le mode hors-ligne fonctionne après un premier chargement en ligne (service worker `sw.js` généré
  au build, invitation non bloquante à recharger après mise à jour).

### Démonstration « Au clair de la lune »

Le script `scripts/generate-demo.mjs` synthétise la mélodie guide et l’accompagnement, puis écrit
dans `public/demo/` :

- `au-clair-de-la-lune.wav` — PCM 48 kHz, mono, 16 bits, 45 s ;
- `au-clair-de-la-lune.lrc` — paroles synchronisées ;
- `au-clair-de-la-lune.chart.json` — partition valide (44 notes cibles, paroles, crédits) ;
- `CREDITS.md` — crédits et mention du domaine public ;
- `manifest.json` — tailles et empreintes SHA-256.

**Crédits et droits** : la mélodie et les paroles traditionnelles « Au clair de la lune » sont du
**domaine public**. Les enregistrements audio fournis sont **entièrement synthétisés** par le
script ; aucun enregistrement ni interprétation sous droit d’auteur n’est inclus. Le détail figure
dans [`public/demo/CREDITS.md`](public/demo/CREDITS.md). Aucune licence de code source n’est
inventée ni déclarée pour le projet : les dépendances tierces conservent leurs licences
respectives (React et Zod sous licence MIT).

## Limites connues

- **Validation réelle incomplète** : seuls Chromium headless et l’émulation mobile ont été
  exécutés dans cet environnement. Firefox, Edge, Safari desktop/iOS, Android physique, micros et
  casques réels restent à valider selon [`docs/test-matrix-v1.md`](docs/test-matrix-v1.md).
- **Moteur audio** : détection YIN 65–1200 Hz, pas de repli sans AudioWorklet, robustesse limitée
  en bruit très fort ou avec un riche accompagnement ; voir [`docs/audio-limites.md`](docs/audio-limites.md).
- **Performances** : mesures Chromium desktop et mobile émulé (60 fps moyens, 0 frame > 33 ms sur
  la démo) sans garantie sur GPU mobile réel ni batterie physique ; voir
  [`docs/session-performance.md`](docs/session-performance.md) et
  [`docs/mobile-performance.md`](docs/mobile-performance.md).
- **Safari/iOS** : correctifs implémentés et testés unitairement, mais **non validés** sur un
  appareil Apple ; voir [`docs/safari-compatibilite.md`](docs/safari-compatibilite.md).
- **Bibliothèque, import et PWA** : limites de quota, installation réelle, lecteurs d’écran et
  formats audio réels dans [`docs/bibliotheque-import-limites.md`](docs/bibliotheque-import-limites.md).
- **Génération de partition dans le navigateur** : extraction monophonique déterministe, sensible
  aux voix mixées, accompagnements riches, chœurs et instruments graves ; limites détaillées dans
  [`docs/import-generation-locale.md`](docs/import-generation-locale.md).
- **Session** : scénarios d’erreur et procédures manuelles dans
  [`docs/session-limites.md`](docs/session-limites.md) ; audit d’accessibilité dans
  [`docs/session-accessibility.md`](docs/session-accessibility.md).
- **Publication** : Lighthouse n’a pas pu être exécuté dans cet environnement (outil absent) ;
  critère non vérifié dans [`docs/publication-v1.md`](docs/publication-v1.md) et
  [`docs/test-matrix-v1.md`](docs/test-matrix-v1.md).
- **Évolutions #59–#64** : testés et validés automatiquement en Chromium headless (micro
  factice) et Vitest, mais la qualité perçue de l’enregistrement, la transposition en lecture sur
  micro/casque réels, `MediaRecorder` sur Firefox/Safari/iOS/Android et les lecteurs d’écran réels
  restent non testés ; voir [`docs/evolutions-v1.1.md`](docs/evolutions-v1.1.md).

## Création automatique de partitions (`auto-chart`, CLI hors application)

La chaîne CLI locale **`tools/chart`** (Python ≥ 3.11, hors bundle web) transforme un
enregistrement autorisé en stem voix, courbe F0 fine (25 ms par défaut) et `chart.json` validé
pour Karascope, avec manifeste et rapport lisibles. Elle fonctionne hors ligne avec des moteurs
déterministes intégrés et des dépendances optionnelles déclarées (Demucs réel, torchcrepe,
librosa.pyin), sans jamais prétendre utiliser un moteur absent. Guide complet (installation des
extras, CPU/GPU/MPS, licences et poids, droits, tutoriel exécuté, import et dépannage) :
[`docs/auto-chart.md`](docs/auto-chart.md) ; référence technique :
[`tools/chart/README.md`](tools/chart/README.md).

```bash
# Avec uv si installé, ou lanceur de secours stdlib équivalent :
python3 tools/chart/extract.py auto-chart audio.wav --out sortie --title "Ma chanson"
python3 tools/chart/extract.py auto-chart audio.wav --out sortie --lyrics paroles.lrc
python3 tools/chart/run_tests.py
```

Modes de séparation (`auto`, `demucs`, `simulated`, `provided`, `none`), device
(`auto`, `cpu`, `gpu`, `mps`), backend F0 (`auto`, `crepe`, `pyin`), pas `--hop-ms` (25 ms par
défaut), grille `--grid-ms`, cache SHA-256 et replis sont journalisés dans le journal,
`report.md` et `manifest.json`. Le corpus libre de droits compte **10 extraits** ; ses métriques
reproductibles à 25 ms (précision, rappel, F1, erreurs de début/fin, stabilité de hauteur, seuils
et limites) sont dans [`docs/auto-chart-validation.md`](docs/auto-chart-validation.md) et
[`docs/auto-chart-validation.json`](docs/auto-chart-validation.json). Les vrais backends, poids,
GPU et enregistrements réels sous droits restent non vérifiés dans cet environnement hors ligne.
L’outil n’est jamais importé par l’application ni copié dans `dist/` ; `npm run verify:release`
refuse code Python, modèles et poids dans le bundle.

L’**alignement syllabique des paroles** sur les notes (`--lyrics paroles.lrc|paroles.srt`) est
documenté dans [`docs/lyrics-alignment.md`](docs/lyrics-alignment.md) : syllabisation multilingue
déterministe, aligneur DP, mélismes, exports `alignment.json` et `lyrics-aligned.lrc`, backend IA
local optionnel avec repli explicite ([`docs/alignment-backends.md`](docs/alignment-backends.md)),
et import/affichage du résumé dans l’application. Le corpus synthétique dédié de **11 cas**
([`tools/chart/corpus/alignment/`](tools/chart/corpus/alignment/)) et le rapport versionné
(11/11 exacts, F1 1,000, mélismes 4/4, bornes 0 ms) sont dans
[`docs/lyrics-alignment-validation.md`](docs/lyrics-alignment-validation.md) et
[`docs/lyrics-alignment-validation.json`](docs/lyrics-alignment-validation.json) ; aucun modèle,
poids, GPU ni audio réel sous droits n’est utilisé dans cette validation hors ligne.

## Scripts de développement

| Commande                       | Rôle                                                                                                  |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `npm run dev`                  | Serveur de développement Vite                                                                         |
| `npm run build`                | Vérification TypeScript puis build de production dans `dist/`                                         |
| `npm run preview`              | Prévisualisation du build de production                                                               |
| `npm run typecheck`            | Vérification TypeScript stricte                                                                       |
| `npm run lint`                 | ESLint (zéro avertissement toléré)                                                                    |
| `npm run format`               | Formatage Prettier                                                                                    |
| `npm run format:check`         | Vérification du formatage                                                                             |
| `npm test`                     | Tests Vitest (jsdom, Testing Library, fake-indexeddb)                                                 |
| `npm run test:coverage`        | Tests avec rapport de couverture                                                                      |
| `npm run generate:demo`        | Régénère la démo dans `public/demo/`                                                                  |
| `npm run generate:e2e-fixture` | Régénère la fixture WAV du micro factice E2E                                                          |
| `npm run test:e2e`             | Build puis tests Playwright Chromium (prérequis : `npx playwright install chromium`)                  |
| `npm run measure:session`      | Profilage 60 fps de trois lectures de la démo (profil desktop par défaut)                             |
| `npm run measure:transpose`    | Mesure comparative avant/après de la transposition et écrit `docs/transpose-validation.json`          |
| `npm run verify:release`       | Contrôle le bundle `dist/` (secrets, `.env`, fixtures, sources, modèles/poids, base, fichiers requis) |
| `npm run check:reproducible`   | Construit deux fois le bundle et compare les empreintes SHA-256                                       |

Exemple de mesure mobile émulée :

```bash
npm run build
npx playwright install chromium
npm run measure:session -- --profile=mobile --readings=3 --output=docs/mobile-performance.json
```

## Structure du projet

```text
src/
  app/       coque applicative, routes, pages (Accueil, Import, Session, Réglages, Stockage,
             Onboarding, Tuner), composants de session et styles
  audio/     capture micro, contexte audio compatible Safari, pipeline AudioWorklet, YIN,
             post-traitement, transport, pitch shift, enregistrement local, latence, calibration,
             moteur du Tuner
  session/   machine à états, contrôleur, paroles, géométrie du couloir, trace de voix,
             octave, justesse, score/combinaison, boucle A-B, transposition, Wake Lock,
             renderer Canvas, chargement de la démo
  song/      types, validation de partition, parseurs LRC/SRT, filtre des paroles, démo
  import/    validation audio/LRC/SRT, décodage PCM, FFT/F0, syllabation, alignement et
             génération automatique de partition dans le navigateur
  library/   chargement de la bibliothèque et gestion du stockage
  pwa/       générateur de service worker, client de mise à jour
  storage/   IndexedDB des chansons, préférences locales, état d’onboarding
  ui/        tokens CSS et composants réutilisables accessibles
e2e/         tests Playwright (session, mobile, qualité, PWA hors-ligne), fixture WAV factice
docs/        formats, limites, performances, accessibilité, compatibilité, matrice et publication
scripts/     démo déterministe, fixture E2E, mesure de performance, plugin PWA, contrôles release
public/      icônes PWA, manifeste, démo « Au clair de la lune »
```

## Tests et intégration continue

- `npm test` exécute les tests Vitest (unitaires, composants, validation, stockage, PWA, scripts).
- Les tests Playwright (`e2e/`) couvrent la session complète avec micro factice,
  `e2e/session-quality.spec.ts` (1024 px, zoom 200 %, contrastes, mouvement réduit),
  `e2e/mobile.spec.ts` (vue compacte, safe areas, paysage, DPR, latence mobile),
  `e2e/pwa-offline.spec.ts` (manifeste, précache, rechargement et lecture réseau coupé) et
  `e2e/evolutions.spec.ts` (score, bilan, transposition, boucle A-B, enregistrement local et
  affichage optionnel du score et du résumé), `e2e/import-srt.spec.ts` (import audio + SRT/LRC
  filtrés, génération automatique, absence des contrôles retirés, erreur sans voix et parcours
  jusqu’à la session) et `e2e/lyrics-alignment.spec.ts` (génération depuis l’audio et un LRC
  enrichi, affichage du résumé d’alignement en session).
- Le workflow `.github/workflows/ci.yml` exécute sur chaque `push` et `pull_request` : `npm ci`,
  `typecheck`, `lint`, `format:check`, `npm test`, `build` et les tests E2E Chromium. Aucun secret
  n’est requis et aucun déploiement n’est déclenché.
- Avant publication, suivre [`docs/test-matrix-v1.md`](docs/test-matrix-v1.md) et
  [`docs/publication-v1.md`](docs/publication-v1.md).

## Documentation

- [`docs/chart-format.md`](docs/chart-format.md) — format `chart.json`, LRC et SRT, exemples et erreurs.
- [`docs/import-srt-filtrage.md`](docs/import-srt-filtrage.md) — import SRT, détection LRC/SRT, validation et règles exactes de filtrage des paroles (texte et ponctuation uniquement).
- [`docs/import-generation-locale.md`](docs/import-generation-locale.md) — import simplifié audio + sous-titres, architecture de la génération dans le navigateur, erreurs, tests et limites.
- [`docs/separation-lyrics.md`](docs/separation-lyrics.md) — séparation voix/instrumental (#81), modèle à deux flux, stem instrumental joué en session, `extract separate` avec poids Demucs locaux explicites et paroles synchronisées accessibles sur la position réelle (#82).
- [`docs/test-matrix-v1.md`](docs/test-matrix-v1.md) — matrice de tests manuels, protocole
  d’alignement et checklist de publication v1.0.
- [`docs/publication-v1.md`](docs/publication-v1.md) — build statique, base, hébergement, HTTPS,
  PWA, contrôles de release et limites.
- [`docs/safari-compatibilite.md`](docs/safari-compatibilite.md) — compatibilité Safari/iOS
  attendue et non validée.
- [`docs/mobile-performance.md`](docs/mobile-performance.md) — mesures mobile émulées et limites.
- [`docs/session-performance.md`](docs/session-performance.md) — profilage desktop Chromium.
- [`docs/session-accessibility.md`](docs/session-accessibility.md) — audit d’accessibilité.
- [`docs/audio-limites.md`](docs/audio-limites.md) — moteur audio, détection et latence.
- [`docs/session-limites.md`](docs/session-limites.md) — cas limites et procédures manuelles.
- [`docs/bibliotheque-import-limites.md`](docs/bibliotheque-import-limites.md) — import, stockage,
  PWA et limites associées.
- [`docs/research/crepe-wasm-onnx.md`](docs/research/crepe-wasm-onnx.md) — étude CREPE (no-go).
- [`docs/research/browser-melody-extraction.md`](docs/research/browser-melody-extraction.md) — étude extraction de mélodie dans le navigateur WASM/ONNX/WebGPU (no-go).
- [`docs/auto-chart.md`](docs/auto-chart.md) — guide complet de création automatique de partition : installation des extras, commande `auto-chart`, options (25 ms, séparation, device), fichiers produits, import Karascope, licences/droits, dépannage et limites.
- [`docs/auto-chart-validation.md`](docs/auto-chart-validation.md) — rapport versionné à 25 ms du corpus enrichi (10 extraits), métriques, seuils et limites ([JSON](docs/auto-chart-validation.json)).
- [`docs/extraction-f0-backends.md`](docs/extraction-f0-backends.md) — comparaison des backends F0 CREPE/pYIN à 25 ms.
- [`docs/extraction-validation.md`](docs/extraction-validation.md) — ancien corpus 7 extraits, métriques et seuils de validation de l’extraction (#56).
- [`docs/creating-charts.md`](docs/creating-charts.md) — guide de création de partitions : sources, droits, tutoriel CLI, checklist et retouches.
- [`docs/lyrics-alignment.md`](docs/lyrics-alignment.md) — guide complet de l’alignement syllabique : syllabisation multilingue, aligneur déterministe, mélismes, exports `alignment.json`/`lyrics-aligned.lrc`, backend IA local optionnel avec repli, import et affichage.
- [`docs/lyrics-alignment-validation.md`](docs/lyrics-alignment-validation.md) — rapport versionné du corpus synthétique d’alignement (11 cas), métriques, seuils, limites et critères non vérifiés ([JSON](docs/lyrics-alignment-validation.json)).
- [`docs/alignment-backends.md`](docs/alignment-backends.md) — contrat du backend IA local optionnel, repli explicite et étude comparative.
- [`docs/evolutions-v1.1.md`](docs/evolutions-v1.1.md) — score/combo, bilan, transposition, boucle A-B, enregistrement local et critères non exécutés.
- [`CHANGELOG.md`](CHANGELOG.md) — historique des versions.
