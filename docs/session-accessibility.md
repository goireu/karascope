# Session de chant — audit d’accessibilité (#34)

Cet audit consigne les critères vérifiés, les outils utilisés et les limites connues de l’écran
Session. Les vérifications automatisées sont reproductibles avec `npm run test:e2e` (Chromium
headless, Playwright) et `npm test` (Vitest / Testing Library).

## Critères vérifiés

| Critère                                                             | Vérification                                                                                        | Statut  |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------- |
| États distinguables sans la couleur                                 | Formes, pointillés, chevrons, icônes et libellés textuels (voir ci-dessous)                         | Vérifié |
| Contraste ≥ 4,5:1 pour le texte courant                             | Mesure des styles calculés dans Chromium (`e2e/session-quality.spec.ts`) + calcul des jetons        | Vérifié |
| `prefers-reduced-motion` neutralise les animations non essentielles | Émulation Playwright `reducedMotion: 'reduce'`, styles calculés `animation-duration`/`transition`   | Vérifié |
| Zoom texte 200 % sans perte d’information critique                  | `font-size: 200 %` sur la racine à 1024 px, contrôle de débordement horizontal et des zones clés    | Vérifié |
| Toutes les actions accessibles au clavier avec focus visible        | Ordre de tabulation natif, `:focus-visible` global, test clavier Espace/Entrée, raccourcis testés   | Vérifié |
| Région live discrète, sans cents à chaque frame                     | `role="status" aria-live="polite"` ; test vérifiant que les cents ne modifient pas le texte annoncé | Vérifié |
| Pas plus de trois clignotements par seconde                         | Aucune animation clignotante ; transitions ≤ 200 ms et supprimées en mouvement réduit               | Vérifié |
| Palette compatible daltonisme                                       | Combinaisons bleu/ambre/vert/rouge doublées par des formes et du texte ; pas de simulation outillée | Partiel |

### Indices non colorés

- **Couloir** : note active = triangle + trait médian ; note suivante = contour en pointillés +
  chevron ; voix = trait épais avec contour clair ; courbe d’origine = pointillés fins. La légende
  nomme « Notes cibles », « Voix d’origine » et « Votre voix ».
- **Justesse** : chaque état porte un libellé français et une icône (`✓`, `↑`, `↓`, `✕`, `○`) en
  plus de la couleur et de la position de l’aiguille.
- **Paroles** : le mot actif est en gras, souligné et sur fond, pas seulement coloré.
- **Score et combo (#59)** : chaque issue porte une icône et un libellé (`✓ Juste`, `✕ Faux`,
  `○ Sans voix`, `– Non compté`, `… Hors note`) ; la série affiche `▲ Série N` ou `– Série 0`.
- **Bilan et aperçu (#60)** : notes cibles en barres, voix juste en ronds, hors tolérance en croix,
  hors cible en carrés, avec légende textuelle et comptes ; état sans voix annoncé par un texte.
- **Boucle A-B (#63)** : A = triangle + trait continu + lettre `A`, B = carré + pointillés + lettre
  `B`, en plus de la couleur ; compte à rebours textuel dans le transport et sur le couloir.
- **Enregistrement (#64)** : indicateur textuel `● REC` et phrase « Enregistrement en cours »,
  statut « Prêt à écouter », note de confidentialité, erreurs en `role="alert"`, confirmation
  d’effacement dans une modale accessible. L’assistant LRC (#62) signale la ligne active par le
  texte « active », un fond et une bordure, et expose le raccourci `T`.
- **Statut** : libellé français (« Prêt à chanter », « Lecture en cours », etc.) et attribut
  `data-session-status` ; le code technique reste visible à côté.

### Contrastes mesurés

Calculs WCAG 2.1 sur les jetons (`src/ui/tokens.css`) et vérification dans le navigateur sur les
textes courants de la session (titre, chapô, métadonnées, pastille de statut, légende, description
de justesse) : tous ≥ 4,5:1.

| Combinaison                                          | Rapport |
| ---------------------------------------------------- | ------- |
| Texte principal `#f3f6ff` / fond `#080d1a`           | 17,95:1 |
| Texte principal `#f3f6ff` / panneau `#121b31`        | 15,84:1 |
| Texte secondaire `#b9c4e2` / fond surélevé `#0d1426` | 10,53:1 |
| Texte discret `#98a7ca` / panneau `#121b31`          | 7,10:1  |
| Primaire `#8ea6ff` / fond `#080d1a`                  | 8,36:1  |
| Succès `#63e6a6` / fond `#080d1a`                    | 12,38:1 |
| Avertissement `#ffd166` / fond `#080d1a`             | 13,45:1 |
| Danger `#ff9292` / fond `#080d1a`                    | 9,03:1  |
| Texte sur bouton primaire `#07102a` / `#8ea6ff`      | 8,10:1  |
| Texte sur accent `#2a1700` / `#ffc266`               | 10,78:1 |

### Clavier et lecteur d’écran

- `Espace` bascule lecture/pause (ou Rejouer depuis `ended`), `←`/`→` déplacent de ±5 s, `R`
  recommence, `A`/`B` définissent les points de boucle et `X` l’efface ; ces raccourcis sont
  ignorés dans les champs de saisie, les contrôles natifs et lorsque `Ctrl`/`Meta`/`Alt` est
  enfoncé. Les boutons portent `aria-keyshortcuts`. Dans l’assistant LRC, `T` horodate la ligne
  suivante hors champs de saisie.
- Le bouton principal, « Recommencer », la barre de progression (libellé « Position de lecture »),
  le sélecteur d’octave, la case courbe, le curseur de tolérance (« Zone juste (±N cents) ») et
  tous les liens sont atteignables dans un ordre logique.
- La région live (`data-testid="session-live-region"`) annonce le chargement, l’erreur, le statut,
  la note cible, la ligne de paroles et la fin de chanson, sans jamais lire les cents ni la
  fréquence à chaque frame.
- **Réglages → Affichage** : la case « Afficher le score, le combo et le résumé de fin de
  chanson » est une case native avec libellé complet et aide liée (`aria-describedby`) décrivant
  l’état actif ou masqué ; désactiver l’option retire les deux panneaux sans retirer le couloir,
  les paroles, la justesse, le transport, « Rejouer » ni « Retour ».
- En mouvement réduit, les animations du compte à rebours et les transitions de l’aiguille sont
  supprimées ; la préférence système et le réglage local `reducedMotion` sont tous deux appliqués
  (`data-reduced-motion="true"`).

## Outils

- Playwright 1.66.1 + Chromium 161 headless (`e2e/session-quality.spec.ts`) : mise en page 1024 px,
  zoom texte 200 %, contrastes calculés, mouvement réduit.
- Vitest 5 + Testing Library + jsdom : rôles, labels, clavier, région live, focus, états d’erreur.
- Calculs de luminance WCAG 2.1 en Python/Node pour les jetons de couleur.

## Limites connues et critères non vérifiés

- **Daltonisme simulé** : aucune simulation outillée (filtres de vision des couleurs) n’a été
  exécutée ; l’audit repose sur les indices redondants et les contrastes. Le critère « niveaux de
  gris et daltonisme simulé » n’est pas coché intégralement.
- **Lecteur d’écran réel** : NVDA, JAWS et VoiceOver n’ont pas été testés ; seuls les rôles ARIA
  et la région live sont vérifiés automatiquement.
- **Zoom navigateur réel à 200 %** : le test émule le zoom texte en doublant la taille de police
  racine ; le zoom navigateur complet (y compris média) et le mode contraste élevé du système
  n’ont pas été testés.
- **Navigateurs** : Firefox et Safari ne sont pas couverts ; le test Playwright cible Chromium.
- **Mobile et tactile** : hors périmètre de cette épopée (voir #50).
- **Évolutions #59–#64** : contrastes des nouveaux panneaux, libellés/icônes et clavier sont
  vérifiés automatiquement (Vitest/Chromium headless), mais daltonisme simulé, lecteurs d’écran
  réels et enregistrement audio réel restent non testés ; voir
  [`evolutions-v1.1.md`](evolutions-v1.1.md).
