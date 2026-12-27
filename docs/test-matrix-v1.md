# Matrice de tests manuels et checklist de publication v1.0 (#50)

Ce document est la référence de validation réelle avant de créer un tag ou de publier la version
**1.0.0**. Il distingue les vérifications automatisées (Vitest, Playwright Chromium, scripts de
release) de celles qui exigent un navigateur, un appareil ou un matériel réel.

## 1. Environnement de validation disponible

- **Exécuté ici** : Linux arm64 (Debian GNU/Linux 13, conteneur), Node.js `v26.15.1`,
  Chromium `161.0.8219.4` (Playwright, canal `chromium`, headless), micro factice WAV PCM 48 kHz,
  émulation mobile 390×844 DPR 3 tactile.
- **Non disponible ici** : Chrome desktop graphique, Edge, Firefox, Safari macOS, Safari iOS,
  Android physique, casque ou micro physique, mesure de batterie réelle, Lighthouse (non installé,
  aucun binaire Chrome/Chromium CLI dans le `PATH`).
- Conséquence : **aucune ligne réelle Firefox/Edge/Safari/iOS/Android ne peut être cochée dans cet
  environnement**. Les tests automatiques ci-dessous sont des preuves de non-régression, pas une
  validation de ces navigateurs.

## 2. Matrice de configurations

Légende : **Validé auto** = couvert par tests automatisés dans l’environnement ci-dessus ;
**À faire** = validation réelle requise avant publication, non exécutée ici.

| Configuration                                      | Attendu                                                | Micro physique              | Casque / latence                              | Import      | Hors-ligne / PWA | Accessibilité                                    | Performance                           | Statut réel                |
| -------------------------------------------------- | ------------------------------------------------------ | --------------------------- | --------------------------------------------- | ----------- | ---------------- | ------------------------------------------------ | ------------------------------------- | -------------------------- |
| Chromium desktop Linux (Playwright, micro factice) | Session, mobile simulé, PWA                            | Validé auto (micro factice) | Partiel (bornes/UI auto, pas de son physique) | Validé auto | Validé auto      | Validé auto (contrastes, zoom, mouvement réduit) | Validé auto (60 fps, 0 frame > 33 ms) | **Validé automatiquement** |
| Chrome desktop (Windows/macOS/Linux, micro réel)   | Parcours complet                                       | À faire                     | À faire                                       | À faire     | À faire          | À faire                                          | À faire                               | **Non testé**              |
| Edge desktop (Windows/macOS)                       | Même moteur Chromium                                   | À faire                     | À faire                                       | À faire     | À faire          | À faire                                          | À faire                               | **Non testé**              |
| Firefox desktop                                    | Web Audio/AudioWorklet/PWA                             | À faire                     | À faire                                       | À faire     | À faire          | À faire                                          | À faire                               | **Non testé**              |
| Safari desktop 17/18 (macOS)                       | Repli `webkitAudioContext`, reprise sur geste          | À faire                     | À faire                                       | À faire     | À faire          | À faire                                          | À faire                               | **Non testé**              |
| Android Chrome (smartphone réel)                   | Vue compacte, tactile, Wake Lock, latence ±400 ms, PWA | À faire                     | À faire                                       | À faire     | À faire          | À faire                                          | À faire (FPS/batterie réels)          | **Non testé**              |
| Safari iOS 17/18 (iPhone, optionnel)               | Session, reprise après interruption, PWA limitée       | À faire                     | À faire                                       | À faire     | À faire          | À faire                                          | À faire                               | **Non testé**              |

### 2.1 Configurations minimales et recommandées

Les versions ci-dessous sont des **cibles de validation et des planchers techniques retenus pour
la v1.0**, pas des configurations déjà validées. **Aucune de ces configurations réelles n’a été
testée dans cet environnement Linux** (seul Chromium headless Playwright a été exécuté) : toutes
les lignes « Non testé ici » restent à cocher avec preuve avant publication. La version
« recommandée » désigne la dernière version stable au moment du test ; noter le numéro exact, le
système et l’appareil dans le compte rendu. Les navigateurs iOS autres que Safari utilisent WebKit
et restent soumis aux mêmes limites non validées.

| Configuration                                      | Version minimale retenue                                                                                          | Version recommandée                              | Appareil / OS indicatif                                                                      | Statut dans cet environnement                          |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Chrome desktop (Windows/macOS/Linux)               | Chrome **111**                                                                                                    | Dernière stable **≥ 111**                        | PC ou Mac récent, Windows 10+/macOS 12+/Ubuntu 22.04+, micro ou casque filaire               | **Non testé ici**                                      |
| Edge desktop (Windows/macOS)                       | Edge **111** (même moteur Chromium)                                                                               | Dernière stable **≥ 111**                        | PC ou Mac récent, Windows 10+/macOS 12+                                                      | **Non testé ici**                                      |
| Firefox desktop (Windows/macOS/Linux)              | Firefox **115 ESR**                                                                                               | Dernière stable **≥ 115**                        | PC ou Mac récent, Windows 10+/macOS 12+/Ubuntu 22.04+                                        | **Non testé ici**                                      |
| Chromium desktop Linux (Playwright, micro factice) | `161.0.8219.4` headless                                                                                           | — (environnement de test uniquement)             | Conteneur Linux arm64, 1280×900 DPR 2, micro factice                                         | **Validé automatiquement** (pas une cible utilisateur) |
| Android Chrome (smartphone/tablette)               | Chrome **111** sur Android **10+**                                                                                | Dernière stable **≥ 111** sur Android **13/14+** | Appareil récent (≥ 4 Go de RAM conseillés), micro ou casque filaire                          | **Non testé ici**                                      |
| Safari desktop (macOS)                             | Plancher technique **14.1** (AudioWorklet), non recommandé                                                        | Safari **17/18**                                 | Mac récent sous macOS 13+ (ou version compatible Safari 17/18)                               | **Non testé ici**                                      |
| Safari iOS (iPhone) — optionnel                    | Plancher technique **iOS 14.5** (AudioWorklet), non recommandé                                                    | Safari **iOS 17/18**                             | iPhone compatible iOS 17/18 (par exemple iPhone 11 ou plus récent), casque filaire conseillé | **Non testé ici**                                      |
| Chrome / Edge / Firefox sur iOS                    | Même plancher WebKit qu’iOS **14.5**, non recommandé                                                              | iOS **17/18** (dernière stable)                  | iPhone compatible iOS 17/18                                                                  | **Non testé ici**                                      |
| Safari desktop < **14.1** / Safari iOS < **14.5**  | **Non supporté** : AudioWorklet absent, la session affiche un message français et recommande un navigateur récent | —                                                | —                                                                                            | **Non supporté** (non exécuté)                         |

Précisions :

- **Safari desktop 14.1–16** et **Safari iOS 14.5–16** se situent au-dessus du plancher technique
  AudioWorklet mais **ne sont ni recommandés ni validés** ; les limites de stockage, de PWA et
  d’interruption audio y sont plus marquées.
- Les versions minimales Chrome/Edge **111** et Firefox **115 ESR** sont des planchers de support
  pour la v1.0 ; elles ne dispensent pas des tests S1–S8 sur les versions stables recommandées.
- Les capacités réellement disponibles sont détectées à l’exécution (Web Audio, `getUserMedia`,
  AudioWorklet, canvas 2D, service worker, Wake Lock) ; une version inférieure peut afficher un
  message français non bloquant, sans être déclarée prise en charge.

### Vérifications automatiques exécutées

| Commande                           | Résultat attendu                                            | Résultat local du 27 décembre 2026                                          |
| ---------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| `npm run typecheck`                | 0 erreur                                                    | Réussi (0 erreur), 24/12/2026                                               |
| `npm run lint`                     | 0 avertissement                                             | Réussi (0 avertissement), 24/12/2026                                        |
| `npm run format:check`             | Tous fichiers conformes                                     | Réussi (tous fichiers conformes), 24/12/2026                                |
| `npm test`                         | Tous les tests Vitest verts                                 | 74 fichiers, 629 tests verts, 27/12/2026 (#79 inclus)                       |
| `npm run build`                    | Build de production dans `dist/`                            | Réussi (`dist/`, 27/12/2026)                                                |
| `npm run test:e2e`                 | Playwright Chromium : session, qualité, mobile, PWA, import | 20 tests E2E verts (Chromium), 27/12/2026                                   |
| `npm run verify:release`           | Bundle sans secret/fixture/source map                       | Réussi (15 fichiers, 4,94 Mo, base `/`), 27/12/2026                         |
| `npm run check:reproducible`       | Deux builds identiques octet pour octet                     | Réussi (15 fichiers identiques), 27/12/2026                                 |
| `npm run measure:session`          | 3 lectures, rapport JSON desktop/mobile                     | Desktop 60 fps / 0 frame > 33 ms ; mobile émulé 59,99 fps / 0 frame > 33 ms |
| `npm run measure:transpose`        | Artefact comparatif avant/après accepté                     | Réussi : démo +2/−3/+6/−6 et tons 440 Hz, `docs/transpose-validation.json`  |
| `python3 tools/chart/run_tests.py` | Suite Python stdlib verte                                   | 143 tests verts, 27/12/2026                                                 |

> Les compteurs exacts et les sorties finales sont consignés dans le rapport de livraison de
> l’épopée #5 et dans `CHANGELOG.md`. Cette matrice ne doit pas être cochée sur la base d’un seul
> test unitaire. Les évolutions #59–#64 sont détaillées dans
> [`evolutions-v1.1.md`](evolutions-v1.1.md) ; l’import simplifié #79 et la génération locale de
> partition sont détaillés dans [`import-generation-locale.md`](import-generation-locale.md).
> Leurs critères matériels/navigateurs réels restent explicitement non cochés.

## 3. Scénarios manuels détaillés

Pour chaque scénario : exécuter sur au moins **Chrome desktop**, **Firefox desktop** et **Android
Chrome** ; Edge, Safari desktop et iOS sont recommandés/optionnels selon la matrice. Noter le
navigateur, la version, le système, le matériel audio et la date dans la colonne Statut.

### S1 — Micro physique : autorisation, refus, perte et reprise

1. Ouvrir `/session` en HTTPS ou sur `http://localhost`, cliquer sur « Démarrer la session ».
2. **Refuser** la permission micro dans le navigateur.
   - Attendu : bandeau « Micro indisponible », message français, boutons « Réessayer » et « Ouvrir
     les Réglages » ; aucun crash, aucune lecture audio.
3. Autoriser le micro dans les réglages du navigateur puis cliquer sur « Réessayer ».
   - Attendu : compte à rebours 3-2-1 puis lecture ; la trace de voix apparaît sur le couloir.
4. En cours de lecture, **débrancher** un micro USB (ou couper la permission micro).
   - Attendu : passage en pause sans perte de position, message français, action de reprise ; après
     rebranchement, « Réessayer » reprend au même endroit.
5. Lancer le **Tuner** (`/tuner`), chanter une note tenue.
   - Attendu : note française, octave, cents et clarté cohérents, historique sur 5 s, micro arrêté
     en quittant la page.

**Statut** : Non exécuté (pas de micro physique ni de navigateur graphique interactif ici).

### S2 — Casque filaire, Bluetooth et réglage de latence

1. Brancher un **casque filaire**, lancer la démo avec le décalage de latence à `0 ms`.
2. Chanter la première phrase et observer le décalage perçu entre le retour audio et le retour de
   justesse/trace.
3. Ouvrir **Réglages** ou l’onboarding, régler le décalage :
   - ordinateur : −300 à +300 ms par pas de 5 ms ;
   - mobile (requête compacte ou pointeur grossier) : −400 à +400 ms par pas de 10 ms.
4. Vérifier que la valeur s’applique immédiatement et persiste après rechargement.
5. Refaire l’essai avec un casque **Bluetooth** (codec et appareil notés). Le Bluetooth ajoute
   typiquement 150 à 250 ms ; vérifier que la plage mobile ±400 ms permet de compenser ou noter la
   limite si l’appareil dépasse la borne.
6. En vue compacte mobile, vérifier la présence du curseur de latence dans le transport et son
   pas de 10 ms.

**Statut** : À faire sur matériel réel (bornes/UI/persistance couvertes par tests unitaires et
E2E simulés).

### S3 — Protocole d’alignement en trois essais (seuil 60 ms)

Objectif : vérifier objectivement l’alignement après réglage, sur au moins **3 essais
consécutifs**.

1. Installer le casque cible (filaire puis Bluetooth), baisser les autres sons, se placer dans un
   endroit calme.
2. Ouvrir l’étape latence de l’onboarding (ou **Réglages** → « Lancer la calibration »). Lancer
   la calibration guidée : appuyer sur Espace/bouton à chaque bip entendu. Refaire **trois
   calibrations complètes**.
3. Relever pour chaque essai le décalage estimé (`estimatedOffsetMs`) et l’écart
   (`spreadMs`). La calibration est classée `acceptable` par l’application lorsque l’écart entre
   appuis est **≤ 60 ms** et que la valeur reste dans les bornes.
4. Appliquer la **médiane** des trois estimations (arrondie au pas de 5 ms desktop ou 10 ms
   mobile), puis refaire **trois nouveaux essais** de calibration.
5. Critère de réussite : sur ces trois essais de contrôle, l’écart interne de chaque essai est
   **≤ 60 ms** et l’écart absolu entre l’estimation médiane et la valeur appliquée est **≤ 60 ms**.
   En complément, chanter la première phrase sur trois lectures complètes : aucun décalage
   systématique perceptible de plus de 100 ms entre la note cible et la voix.
6. Si le critère échoue : vérifier le casque, refaire les essais, ou noter la limite (notamment
   Bluetooth au-delà de ±400 ms ou environnement bruyant). Ne pas déclarer l’alignement validé si
   les trois essais n’ont pas été faits.

**Statut** : Non exécuté sur matériel réel. Les seuils et la classification sont testés
unitairement (`src/audio/latency.test.ts`, `src/audio/interactiveCalibration.test.ts`).

### S4 — Import audio et sous-titres, génération automatique de partition

1. Ouvrir `/import`, vérifier qu’aucun champ de partition `chart.json`, d’import MIDI ou
   d’assistant de synchronisation manuelle n’est présent. Sans audio, « Suivant » est bloqué avec
   une mention explicite que l’audio est obligatoire.
2. Déposer un WAV/MP3/OGG valide de moins de 50 Mo.
   - Attendu : décodage local, durée affichée.
3. À l’étape 2, vérifier que les sous-titres sont obligatoires : sans fichier, la génération est
   bloquée. Ajouter un LRC standard puis un LRC enrichi ou un SRT ; vérifier le filtrage
   texte + ponctuation (emojis et balises retirés), l’aperçu des lignes et le préremplissage
   titre/artiste depuis les métadonnées LRC.
4. Lancer la génération : vérifier la barre de progression, le message de phase et le bouton
   d’annulation. Annuler puis relancer ; en cas de succès, vérifier le résumé (durée, notes,
   alignement syllabique) puis enregistrer et retrouver la chanson sur **Accueil**, la lancer et
   la supprimer avec confirmation.
5. Tester des cas d’échec : LRC avec horodatage invalide ou dépassant la durée, SRT invalide,
   audio > 50 Mo, audio silencieux, audio de moins de 0,5 s, audio sans voix détectable.
   - Attendu : message français localisé ou erreur de génération claire avec action Réessayer,
     rien n’est enregistré dans IndexedDB et la session n’est pas modifiée.
6. Annuler en cours d’import puis vérifier **Stockage** : aucun blob orphelin.

**Statut** : Couvert automatiquement avec PCM/fixtures et Chromium headless (voir
[`docs/import-generation-locale.md`](import-generation-locale.md)) ; **à refaire** avec de vrais
MP3/OGG et de vrais fichiers utilisateur sur chaque navigateur cible.

### S5 — Mode hors-ligne et PWA

1. Servir le build en **HTTPS** (ou localhost), ouvrir l’application une première fois en ligne
   et attendre que le service worker prenne le contrôle.
2. Passer en mode avion / couper le réseau, recharger l’accueil puis ouvrir `/session` et lancer la
   démo.
   - Attendu : l’accueil, la session et la démo se chargent et jouent hors-ligne.
3. Importer une chanson en ligne, la jouer hors-ligne hors précache : vérifier que l’audio importé
   n’a **pas** été mis en cache par le service worker (la lecture hors-ligne d’un import non
   précaché n’est pas garantie).
4. Déployer une nouvelle version (contenu modifié) : après rechargement, l’application propose
   « Nouvelle version disponible » ; accepter recharge et vérifier la disparition des anciens
   caches `karascope-precache-*`.
5. Sur Android Chrome réel, tester l’installation (manifeste, icône maskable, lancement standalone).
   Sur iOS, noter les limites de stockage et d’installation.

**Statut** : Étape 2 et manifeste/précache validés en Chromium headless (réseau coupé) ; étapes
1, 3, 4 et 5 **à faire** sur appareils/navigateurs réels (installation et mise à jour live non
exécutées).

### S6 — Accessibilité réelle

1. Naviguer uniquement au clavier sur Accueil, Session, Réglages et Import : vérifier l’ordre de
   tabulation, le lien d’évitement, le focus visible et l’absence de piège.
2. Dans **Session**, tester `Espace`, `←`, `→`, `R`, le sélecteur d’octave, la tolérance et le
   curseur de latence au clavier.
3. Activer le **mouvement réduit** (système et réglage local) : vérifier la disparition des
   animations/transitions, le plafond 30 fps du canvas et l’absence de clignotement.
4. Tester le **zoom navigateur 200 %** (pas seulement la taille de police) et le mode contraste
   élevé du système.
5. Parcourir Session et Import avec **NVDA/JAWS** (Windows), **VoiceOver** (macOS/iOS) : vérifier
   les rôles, libellés, erreurs et la région live discrète (sans annonce des cents par frame).
6. Vérifier les contrastes et les repères non colorés sur un écran réel.

**Statut** : Contrastes, zoom texte 200 % simulé, mouvement réduit et clavier sont **validés
automatiquement** en Chromium/Vitest ; zoom navigateur réel, contraste élevé système, daltonisme
simulé et lecteurs d’écran réels **à faire**.

### S7 — Performance, mémoire, batterie et Wake Lock (mobile réel)

1. Sur Android Chrome réel, ouvrir `/session` en paysage et lancer la démo trois fois de suite.
2. Observer la fluidité (idéalement 60 fps, minimum 30 fps en mouvement réduit), l’absence de
   saccades et la stabilité de la mémoire (aucune croissance continue).
3. Vérifier que l’écran ne s’éteint pas pendant la lecture si le Wake Lock est accordé ; mettre
   l’onglet en arrière-plan puis revenir, vérifier la pause/reprise et la réacquisition tolérante
   du verrou.
4. Relever la consommation de batterie sur une lecture complète (niveau de batterie avant/après,
   durée, luminosité, volume) et comparer avec une lecture écran éteint si possible.
5. Refaire le contrôle sur desktop Chrome/Firefox avec GPU réel.

**Statut** : Desktop et mobile émulé mesurés dans [`session-performance.md`](session-performance.md)
et [`mobile-performance.md`](mobile-performance.md) (60 fps moyens, 0 frame > 33 ms, mémoire
stable) ; **batterie, GPU mobile réel, Wake Lock réel et Firefox/Chrome graphiques à faire**.

### S8 — Vérification de la publication statique et de la base

1. Construire à la racine : `npm ci`, `npm run build`, `npm run verify:release`,
   `npm run check:reproducible`.
2. Construire sous un sous-chemin : `KARASCOPE_BASE=/karascope/ npm run build` puis
   `npm run verify:release -- --base=/karascope/`.
3. Servir `dist/` derrière un hébergement avec **fallback SPA** (voir
   [`publication-v1.md`](publication-v1.md)), en HTTPS. Ouvrir directement `/session`, `/reglages`
   et `/import` (ou `/karascope/session`, etc.) par URL, recharger la page.
4. Vérifier que le manifeste, les icônes, la démo, le service worker et le cache utilisent tous la
   base ; vérifier `sw.js` sans cache longue durée.
5. Ouvrir la console et l’onglet réseau : aucun appel vers un tiers, aucune erreur 404, aucun
   mixed-content HTTP.

**Statut** : Étapes 1–2 et contrôles de base/sous-chemin **validés par scripts** en local ; étapes
3–5 **à faire** sur un hébergement réel HTTPS (Lighthouse non exécuté ici, voir
[`publication-v1.md`](publication-v1.md)).

## 4. Checklist de publication v1.0

### Blocage et décision

- **Version** : `1.0.0` (`package.json`, `package-lock.json`, pied de page `v1.0`, `CHANGELOG.md`).
- **Tag Git** : **aucun tag créé** dans cet environnement. Ne créer le tag `v1.0.0` qu’après avoir
  coché avec preuves les lignes obligatoires ci-dessous.
- **Responsable de version** : mainteneur Karascope (à nommer dans la PR de publication). Chaque
  ligne non validée ci-dessous a un responsable et une preuve attendue ; aucun blocage n’est
  laissé sans responsable.

### Contrôles automatiques et build (obligatoires)

- [x] `npm run typecheck` sans erreur.
- [x] `npm run lint` sans avertissement.
- [x] `npm run format:check` sans écart.
- [x] `npm test` : tous les tests Vitest passent.
- [x] `npm run build` : build de production réussi.
- [x] `npm run test:e2e` : session, qualité, mobile et PWA hors-ligne verts sur Chromium local.
- [x] `npm run verify:release` : aucun secret, `.env`, fixture E2E, test ou source map ; fichiers
      requis présents ; base cohérente.
- [x] `npm run check:reproducible` : deux builds identiques octet pour octet.
- [x] Build sous `KARASCOPE_BASE=/karascope/` vérifié par `verify:release --base=/karascope/`.
- [x] `CHANGELOG.md`, README et documentation à jour ; aucun secret dans le dépôt.

### Validations réelles avant tag (obligatoires, non exécutées ici)

- [ ] **Chrome desktop** : parcours complet S1–S8, avec micro et casque physiques.
      _Responsable : mainteneur/validateur désigné — preuve : tableau rempli avec versions et date._
- [ ] **Firefox desktop** : parcours complet S1–S6 et S8.
      _Responsable : mainteneur/validateur désigné — preuve : tableau rempli._
- [ ] **Edge desktop** : vérification de non-régression Chromium (au minimum S1, S4, S5, S8).
      _Responsable : mainteneur/validateur désigné — preuve : tableau rempli._
- [ ] **Android Chrome physique** : S1, S2, S3, S5, S7 (dont Wake Lock, tactile, FPS et batterie).
      _Responsable : mainteneur/validateur désigné — preuve : mesures et versions notées._
- [ ] **Safari desktop et iOS (optionnel selon périmètre)** : S1, S2, S3, S5 ; si non exécuté,
      consigner explicitement « non supporté/non validé » sans le présenter comme validé.
      _Responsable : mainteneur/validateur désigné — preuve : tableau ou mention de limite._
- [ ] **Alignement S3** : trois essais avec seuil 60 ms sur casque filaire et Bluetooth.
      _Responsable : mainteneur/validateur désigné — preuve : valeurs des essais._
- [ ] **Accessibilité réelle S6** : zoom navigateur 200 %, contraste élevé, lecteur d’écran.
      _Responsable : mainteneur/validateur désigné — preuve : compte rendu NVDA/JAWS/VoiceOver._
- [ ] **Hébergement réel S8** : HTTPS, fallback SPA, en-têtes `sw.js`, absence de requêtes tierces.
      _Responsable : mainteneur/validateur désigné — preuve : URL de préproduction et captures/rapport._
- [ ] **Lighthouse** (performance/accessibilité/PWA) sur le build de préproduction.
      _Responsable : mainteneur/validateur désigné — preuve : rapport Lighthouse. Non exécuté ici
      car Lighthouse n’est pas installé et aucun binaire Chrome CLI n’est disponible ; cette ligne
      reste volontairement non cochée._

### Décision de publication

| Rôle                           | Nom / date                  | Décision                                                                                                                                        |
| ------------------------------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Développement / automatisation | Épopée #5, 24 décembre 2026 | Contrôles automatiques et build validés localement                                                                                              |
| Validation manuelle réelle     | _à compléter_               | **En attente** — lignes obligatoires ci-dessus non exécutées                                                                                    |
| Responsable de version         | _à compléter_               | **Aucun tag v1.0.0 créé** tant que les validations obligatoires ne sont pas cochées ou explicitement acceptées comme limites par le responsable |

**Règle de sortie** : un tag ou une publication v1.0 ne peut être créé que si toutes les lignes
obligatoires de validation réelle sont cochées avec leur preuve, ou si le responsable de version
consigne explicitement une dérogation motivée pour chacune. En l’état de cet environnement, la
version 1.0.0 est **prête techniquement pour le build statique et les tests Chromium**, mais **non
validée pour une publication multi-navigateurs/multi-appareils**.
