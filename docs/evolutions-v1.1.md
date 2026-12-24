# Évolutions après la v1.0 (#59 à #64)

Cette épopée ajoute six évolutions locales et optionnelles à la session de chant et à l’import.
Aucune ne crée de compte, n’envoie de requête réseau vers un tiers, n’ajoute de classement en
ligne et aucune n’altère le fonctionnement standard de la session lorsqu’elle est désactivée ou
indisponible.

## Affichage optionnel du score et du résumé (#59, #60)

- Le score (#59) et le résumé de fin de chanson (#60) sont **optionnels** : la préférence locale
  `showScore` dans `src/storage/preferences.ts` vaut `true` par défaut, est persistée par appareil
  avec les autres réglages et retombe sur `true` si sa valeur stockée est absente ou invalide.
- Dans **Réglages → Affichage**, la case « Afficher le score, le combo et le résumé de fin de
  chanson » expose un libellé complet et une aide liée par `aria-describedby`, mise à jour selon
  l’état (affiché ou masqué). Le changement s’applique immédiatement à une session ouverte et
  persiste après rechargement.
- Quand l’option est désactivée, `SessionPage` ne rend ni `ScorePanel` ni `SummaryPanel` (même en
  état `ended`). Le couloir, les paroles, la justesse, le transport, « Rejouer » et « Retour »
  restent disponibles ; le moteur de score continue de calculer sans être affiché et la session
  standard n’est jamais bloquée. Les autres fonctionnalités (#61 à #64) ne sont pas modifiées.

## 1. Score de justesse et combo (#59)

- **Moteur pur** : `src/session/scoring.ts` (sans dépendance React ni Web Audio), testé dans
  `src/session/scoring.test.ts`.
- **Barème documenté** :
  - une trame dont une note cible est active vaut au maximum **100 points** ;
  - une trame fiable avec `|cents| ≤ tolérance` rapporte **100 points** ;
  - une trame fiable hors tolérance rapporte **0 point** et casse le combo ;
  - une trame sans cible ou sans voix fiable (état tracker différent de `voice` ou clarté sous le
    seuil) ne rapporte rien ;
  - le score global et le score de phrase sont la part de trames justes parmi les trames cibles
    (`100 × trames justes / trames cibles`), pondérée par la durée réelle pour le pourcentage de
    temps juste ;
  - une note est **manquée** si moins de la moitié de ses trames cibles sont justes à sa fin ; elle
    remet le combo à zéro ;
  - les silences prévus (sans cible active) ne cassent pas le combo.
- **Tolérance et octave** : la tolérance (10–50 cents, 35 par défaut) s’applique aux trames
  suivantes sans recalculer les trames passées ; le décalage d’octave appliqué à la voix modifie
  les trames suivantes de façon cohérente. Les changements de transposition, recherche ou boucle
  réinitialisent explicitement les accumulateurs de score.
- **Phrases** : regroupement des notes par proximité (fenêtre 5 s, écart 1 s) avec libellé de
  paroles ou plage temporelle ; les passages difficiles sont les phrases sous **70 %** avec au
  moins **2 trames de voix fiable**, limités à **3**.
- **Affichage** : `src/app/session/ScorePanel.tsx` s’abonne au flux live du contrôleur et écrit
  directement dans le DOM (aucun `setState` par trame, donc aucun re-render React par frame). Les
  états sont doublés d’une icône et d’un libellé (`✓ Juste`, `✕ Faux`, `○ Sans voix`, etc.), jamais
  de la couleur seule.

## 2. Résumé de fin de chanson (#60)

- Affiché quand la session passe en état `ended` (`src/app/session/SummaryPanel.tsx`).
- Réutilise les accumulateurs et la trace du moteur de score, sans recalcul depuis l’interface.
- Montre **score**, **pourcentage de temps juste**, **meilleure série**, nombre de notes manquées,
  jusqu’à **trois passages à retravailler** avec position temporelle (`0:02–0:08`) et libellé
  (parole ou notes), plus un **aperçu SVG** des notes cibles et de la trace de voix résumée.
- L’aperçu utilise des formes distinctes et une légende textuelle : barres pour les notes cibles,
  ronds pour la voix juste, croix pour la voix hors tolérance, carrés pour le hors-cible.
- **Sans voix fiable**, un message explique l’absence de score trompeur et les statistiques sont
  affichées avec `—` ; aucun passage difficile n’est inventé et l’aperçu reste vide et légendé.
- **Rejouer** réinitialise score, trace, enregistrement local et relance le compte à rebours depuis
  le début. **Retour à l’accueil** libère le contrôleur (micro, transport, URL locales).

## 3. Transposition de la musique et des notes cibles (#61)

- Sélecteur de **−6 à +6 demi-tons** dans le transport (0 = tonalité d’origine), avec état
  « calcul local en cours », durée de calcul et message de repli.
- **Traitement audio hors ligne** dans `src/audio/pitchShift.ts` : time-stretch WSOLA (fenêtre de
  Hann, recouvrement 50 %, recherche de corrélation) suivi d’un rééchantillonnage linéaire. Le
  tempo et la durée restent inchangés (dérive mesurée nulle sur la démo) ; le coût CPU est borné au
  calcul initial, sans worklet supplémentaire.
- **Notes et courbe F0** affichées sont décalées par `src/session/transpose.ts`, bornées à MIDI
  0–127 ; le `chart.json` d’origine n’est jamais modifié ni réécrit. La justesse et le score
  comparent la voix aux notes effectivement transposées.
- **Transitions pendant la lecture** : le tampon transposé est échangé à la position courante
  après arrêt de l’ancienne source, avec un fondu de **12 ms** et **0 ms de latence ajoutée**
  (compensation par changement de tampon à position constante) ; aucun double lecture ni clic
  attendu.
- **Repli** : si le traitement ou la lecture transposée échoue, la transposition est désactivée avec
  un message français clair et la session reste jouable à la tonalité d’origine.
- **Validation comparative** : `npm run measure:transpose` génère
  [`transpose-validation.json`](transpose-validation.json) (démo +2, −3, +6, −6 demi-tons et tons
  de référence à 440 Hz) ; les tests `src/audio/transposeArtifact.test.ts` vérifient que les
  artefacts restent acceptés (durée, latence, écart de hauteur ≤ 25 cents). Limites : le pitch shift
  reste un algorithme maison hors ligne, sans garantie de qualité studio sur polyphonie complexe ni
  de coût CPU sur mobile bas de gamme.

## 4. Assistant de synchronisation LRC (tap-to-sync) (#62)

- Accessible depuis l’étape 2 de l’import (`/import`) après validation de l’audio :
  « Ouvrir l’assistant tap-to-sync » (`src/app/import/LrcSyncAssistant.tsx`).
- Moteur pur `src/song/lrcSync.ts` :
  - collage d’un texte → lignes ordonnées non vides (tags de métadonnées et horodatages existants
    retirés) ;
  - chaque tap horodate la première ligne non horodatée avec **l’horloge de l’audio**
    (`audio.currentTime`, pas un compteur d’interface) ;
  - horodatages quantifiés aux centièmes, jamais négatifs, bornés à la durée ;
  - taps rapides acceptés sans blocage grâce à un **écart minimal de 0,05 s** (décalage automatique) ;
  - ajustement fin par pas documenté de **0,05 s** (boutons −/+), borné entre les lignes voisines
    et la durée ;
  - prévisualisation : la ligne active (dernier horodatage ≤ position de lecture) est mise en
    évidence par un libellé « active », un fond et une bordure, pas seulement la couleur ;
  - export au format `[mm:ss.xx]` avec métadonnées, refus d’export si une ligne n’est pas horodatée,
    relu sans erreur par `parseLrc` ;
  - raccourci clavier `T` (hors champs de saisie) pour taper la ligne suivante.
- **Enregistrement** : « Utiliser ce LRC » valide la durée via le contrôleur d’import existant,
  remplit le fichier LRC et la chanson est persistée dans IndexedDB avec les autres imports ;
  « Annuler » ferme l’assistant sans modifier le LRC existant et le réinitialise à la réouverture.
  Un audio sans parole / un texte vide affiche un état explicite et bloque l’export.

## 5. Boucle A-B (#63)

- Contrôles dans le transport : **Définir A**, **Définir B**, **Effacer la boucle**, avec les
  raccourcis dédiés `A`, `B`, `X` (inactifs dans les champs de saisie et avec `Ctrl`/`Meta`/`Alt`).
  Les raccourcis existants (`Espace`, flèches, `R`) restent inchangés.
- Règles pures `src/session/abLoop.ts` : A puis B dans cet ordre et espacés d’au moins 0,05 s ;
  définir B avant A est refusé avec un message français clair (`Définissez d’abord le point A…`) ;
  définir A après B est également refusé.
- **Retour à A** : quand la position atteint B en lecture, le transport est mis en pause, un
  **compte à rebours 3 → 2 → 1** (500 ms par palier) s’affiche, puis le transport revient à A et
  reprend avec un **fondu de 12 ms** pour éviter tout clic audible.
- **Pause, reprise, recherche, fin** : une pause ou un onglet masqué pendant le compte à rebours
  l’annule et laisse les points ; une recherche annule le retour en cours et repart de la cible ;
  effacer pendant le compte à rebours reprend la lecture normale depuis la position courante ; la
  fin de chanson arrête le ticker et le compte à rebours.
- **Persistance** : A et B restent en mémoire pendant la session (pause, reprise, recherche,
  Rejouer) et sont oubliés à la sortie de la session ou au changement de chanson.
- **Repères non colorés** : sur le couloir, A = triangle + trait continu, B = carré + pointillés,
  avec lettres `A`/`B` et libellés accessibles.

## 6. Enregistrement local de la performance (#64)

- Panneau **Enregistrer ma voix** dans la session (`src/app/session/RecordingPanel.tsx`), actif
  uniquement en lecture et quand `MediaRecorder` est disponible.
- Enveloppe `src/audio/recording.ts` : capture **voix seule** depuis le flux micro déjà autorisé
  par la session (`getStream()`), sans demander une seconde permission et sans enregistrer la
  musique. Formats testés par priorité : `audio/webm;codecs=opus`, `audio/webm`,
  `audio/ogg;codecs=opus`, `audio/ogg`, `audio/mp4`, avec extension lisible `.webm`, `.ogg`,
  `.m4a` ou `.wav` selon le type produit.
- **Indicateur non coloré** : badge texte « ● REC » + « Enregistrement en cours (voix seule) —
  reste sur cet appareil » et pastille de statut ; le bouton devient « Arrêter l’enregistrement ».
- **Arrêt automatique** : pause, fin de chanson, perte du micro, onglet masqué, Rejouer, sortie de
  session ou libération du contrôleur arrêtent la capture. Un enregistrement vide (aucune donnée)
  ne crée pas de fichier et affiche un message ; une annulation/libération jette les fragments
  sans créer d’URL.
- **Écoute et téléchargement** : après arrêt, le résultat est disponible via une **URL Blob locale**
  dans un lecteur `<audio controls>` et un lien `download` avec nom de fichier horodaté. Aucune
  requête réseau n’est effectuée pour enregistrer, écouter ou télécharger.
- **Effacer** demande confirmation dans une modale accessible ; confirmer révoque l’URL Blob et
  supprime le résultat ; annuler le conserve. Le résultat n’est **jamais** écrit dans IndexedDB ni
  dans la bibliothèque et disparaît à la fin de la session.
- **Note de confidentialité** affichée dans le panneau : l’enregistrement reste sur l’appareil,
  n’est jamais envoyé sur le réseau et n’est pas conservé après la fermeture de la session.
- **Repli** : sans `MediaRecorder`, un message français explique l’indisponibilité, le bouton est
  désactivé et la session reste entièrement jouable.

## 7. Import SRT et filtrage des paroles

- L’étape 2 de l’import accepte désormais un fichier `.srt` en plus du `.lrc` (voir
  [`docs/import-srt-filtrage.md`](import-srt-filtrage.md) pour le format, la détection
  extension/contenu, les erreurs et les règles exactes de filtrage).
- Le parseur `src/song/srt.ts` gère numéros optionnels, timestamps virgule/point, réglages ignorés,
  texte multi-lignes, entrées vides, BOM/CRLF, chevauchements et tri stable ; les fins de cue sont
  conservées dans `lyricsLines` (IndexedDB) en plus de la conversion LRC filtrée.
- Le moteur pur `src/song/lyricsFilter.ts` filtre toutes les paroles importées ou collées (SRT,
  LRC lignes/mots, assistant tap-to-sync et son export `.lrc`, chargement de session) pour ne garder
  que texte et ponctuation Unicode : emojis composés, pictogrammes, symboles décoratifs/mathématiques,
  contrôles/invisibles et balises de style retirés, entités HTML décodées, lignes vides supprimées.
- Parcours E2E Chromium dédié : `e2e/import-srt.spec.ts`.

## Validation et critères non exécutés

Les tests automatisés couvrent le moteur pur, le contrôleur et l’interface (Vitest), des parcours
E2E Chromium avec micro factice (`e2e/evolutions.spec.ts` et `e2e/import-srt.spec.ts`) et les
artefacts de transposition.
Les critères suivants exigent un matériel ou un navigateur réel et restent **non cochés** dans cet
environnement Linux arm64 (Chromium headless, micro factice) :

- micro physique et casque réel : qualité d’écoute de l’enregistrement local, absence de larsen,
  latence perçue, clic éventuel lors d’une bascule A-B ou d’une transposition en lecture ;
- Firefox desktop, Safari desktop/iOS, Edge, Chrome graphique et Android/iOS physiques :
  disponibilité et formats réels de `MediaRecorder`, lecture des fichiers téléchargés, qualité du
  pitch shift, fluidité et coût CPU/batterie de la transposition ;
- lecteurs d’écran réels (NVDA/JAWS/VoiceOver) et test daltonisme outillé ;
- enregistrement d’une performance complète avec musique (voix seule uniquement dans cette
  version) et validation de fichiers produits sur plusieurs OS.

## Affichage mobile et zoom

En vue compacte portrait, les panneaux Score et Enregistrement restent accessibles sous la
justesse, avec des cibles tactiles de 44 px. En paysage de téléphone (hauteur ≤ 480 px), ils sont
masqués comme les réglages de session pour conserver le couloir, la note et le transport dans
l’écran. À 200 % de zoom texte, les libellés, pastilles et boutons des nouveaux panneaux
reviennent à la ligne sans débordement horizontal.
