# Journal des modifications

Toutes les dates sont au format AAAA-MM-JJ. Les versions suivent le versionnage sémantique à
partir de la version 1.0.0 ; aucun tag n’est créé automatiquement par le dépôt.

## [1.0.0] — 2026-12-24

Épopée « Mobile, compatibilité, documentation et publication v1.0 » (#44 à #51).

### Ajouté

- **Vue mobile compacte (#44)** : sous 768 px ou en paysage de téléphone, une seule ligne de
  paroles, couloir de 2 s, note géante, transport adapté, cibles tactiles de 44 px, safe areas
  (encoches) et correction du débordement ; le rendu desktop ≥ 768 px reste inchangé.
- **Performance mobile, Wake Lock et orientation (#45)** : canvas plafonné à un DPR de 1,5,
  dessin plafonné à 30 fps en mouvement réduit, suggestion discrète de paysage en portrait,
  Wake Lock tolérant aux échecs (demandé en lecture, libéré en pause/fin, réacquis à la reprise),
  profil de mesure mobile et rapport [`docs/mobile-performance.md`](docs/mobile-performance.md).
- **Latence et périphériques mobiles (#46)** : bornes −400 à +400 ms par pas de 10 ms sur mobile
  (contre −300 à +300 ms par pas de 5 ms sur ordinateur), détection par capacités/pointeur,
  curseur compact dans le transport, aide filaire/Bluetooth et protocole d’alignement.
- **Compatibilité Safari/iOS (#47)** : repli `webkitAudioContext`, reprise des contextes
  `suspended`/`interrupted`, déverrouillage sur geste utilisateur, gestion des changements de
  permission et des interruptions micro (`AUDIO_INTERRUPTED`), détection de capacités sans test
  d’agent utilisateur et encart `CapabilityNotice` ; documentation
  [`docs/safari-compatibilite.md`](docs/safari-compatibilite.md) (validation réelle non effectuée).
- **Documentation utilisateur (#48)** : README français orienté usage, confidentialité,
  navigateurs, casque/latence/Bluetooth, import, mobile, limites et crédits.
- **Formats chart.json et LRC (#49)** : [`docs/chart-format.md`](docs/chart-format.md) avec
  schéma, unités, deux exemples JSON complets, exemples LRC standard/enrichi, erreurs françaises
  et test exécutable des exemples.
- **Matrice de tests manuels et publication v1.0 (#50)** :
  [`docs/test-matrix-v1.md`](docs/test-matrix-v1.md) (scénarios numérotés, protocole d’alignement
  en trois essais avec seuil 60 ms, checklist de publication et décision de tag).
- **Build de production statique v1.0 (#51)** : base Vite configurable (`KARASCOPE_BASE` /
  `--base`), routeur et manifeste compatibles sous-chemin, liens `index.html` en `%BASE_URL%`,
  service worker et enregistrement adaptés à la base, version 1.0.0, scripts
  `verify:release` et `check:reproducible`, documentation
  [`docs/publication-v1.md`](docs/publication-v1.md).

### Modifié

- Version portée à `1.0.0` (`package.json`, `package-lock.json`) et pied de page `v1.0`.
- Le script `measure:session` accepte `--profile=mobile` (viewport 390×844, DPR 3, tactile) en
  plus du profil desktop.
- Les tests E2E couvrent la vue compacte mobile, les safe areas, le paysage, le DPR mobile et la
  latence ±400 ms ; la CI inchangée exécute lint, formatage, tests, build et E2E Chromium.

### Limites et validations non effectuées

- Seuls Chromium headless/Playwright et l’émulation mobile ont été exécutés dans cet
  environnement Linux. Firefox, Edge, Safari desktop/iOS, Android physique, micros/casques réels
  et Lighthouse restent **non validés** ; les critères correspondants ne sont pas cochés et aucun
  tag n’est créé.
- La batterie et les FPS sur GPU mobile réel ne sont pas mesurés (valeurs émulées uniquement).

## [0.4.0] — 2026-12-23

Épopée « Bibliothèque, import & réglages » (#37 à #43) : accueil et bibliothèque locale, assistant
d’import audio/LRC/chart/MIDI, réglages appliqués en direct, onboarding, gestion du stockage et
PWA hors-ligne (manifeste, service worker explicite, invite de mise à jour).

## [0.3.0] — 2026-12-23

Épopée « Session karaoké & visualisation » (#24 à #36) : écran Session, couloir Canvas, paroles,
justesse, transport, E2E micro factice, qualité, accessibilité et performances.

## [0.2.0] — 2026-12-23

Épopée « Moteur audio & détection de hauteur » (#15 à #23) : capture micro, AudioWorklet, YIN,
post-traitement, transport, latence, Tuner, réglages audio et étude CREPE (no-go).

## [0.1.0] — 2026-12-23

Socle initial (#1 à #14) : shell React accessible, CI, modèle de partition, parseur LRC, démo
« Au clair de la lune », stockage IndexedDB et préférences locales.
