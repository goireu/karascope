# Moteur audio — limites connues et choix techniques

Ce document complète l’épopée « Moteur audio & détection de hauteur » (#2). Il décrit ce qui est
garanti par les tests automatisés, ce qui dépend du navigateur ou du matériel, et les limites
assumées de la détection YIN/McLeod.

## Capture micro (#15)

- Contraintes transmises à `getUserMedia` : `echoCancellation: false`,
  `noiseSuppression: false`, `autoGainControl: false`, `channelCount: 1`. Elles sont vérifiées par
  test sur les options, mais le navigateur reste libre de les ignorer partiellement selon le
  pilote ou le système.
- `window.isSecureContext` doit être vrai (HTTPS ou `localhost`). Un contexte non sécurisé produit
  une erreur française dédiée (`INSECURE_CONTEXT`).
- Les libellés des périphériques ne sont disponibles qu’après autorisation ; avant, seuls des
  libellés génériques (« Micro 1 », « Micro 2 ») sont affichés.
- Le débranchement d’un micro en cours de capture place le service en erreur et libère le pipeline.
  La reprise nécessite une action explicite dans le Tuner.
- Le niveau RMS est normalisé dans `[0, 1]` par une courbe bornée ; il sert d’indicateur visuel et
  non de mesure calibrée en dBFS.

## Pipeline AudioWorklet et détecteur YIN (#16, #17)

- Fenêtre d’analyse : 2048 échantillons à 48 kHz (environ 42 ms), hop de 1024 échantillons
  (environ 21 ms, soit environ 47 trames/s). Le worklet ne renvoie aucun signal vers les
  haut-parleurs : la sortie est reliée à un `GainNode` à gain nul.
- Plage de détection : 65–1200 Hz. Les estimations hors plage sont rejetées (`hz: 0`) et ne sont
  jamais repliées dans la plage.
- Mesure CPU sur la machine de développement (Node 22, un cœur, fenêtre 2048, hop 1024) :
  **environ 1,1 ms par trame** après échauffement JIT, soit environ 5,5 % d’un cœur à 20 ms par
  trame. Le test de non-régression accepte une marge large (`< 12 ms/trame`) pour rester fiable
  sur les runners CI. La valeur réelle dépend du processeur, de la taille de fenêtre et du nombre
  de périphériques audio.
- Sans `AudioWorklet` (ou si le chargement du module échoue), aucun repli `ScriptProcessorNode`
  n’est utilisé : un message français est remonté, le micro est arrêté et les ressources sont
  libérées.
- Les timestamps des trames sont relatifs au démarrage du flux et monotones. Les trames reçues
  hors ordre ou invalides sont ignorées côté pipeline.

## Post-traitement et robustesse (#18, #22)

- Conversion : `midi = 69 + 12 × log2(f / 440)`, noms français (`Do`, `Do#`, `Ré`… `Si`), octave
  scientifique (`La4 = 69`). Les cents sont bornés dans `[−50, +50)` et toutes les sorties sont
  finies (aucun `NaN`).
- Lissage : médiane sur 5 trames valides puis moyenne exponentielle (`α = 0,35`), avec maintien de
  la dernière note fiable pendant 150 ms avant de déclarer le silence.
- Plancher de bruit adaptatif : montée en 0,25 s, descente en 0,35 s, mis à jour uniquement quand
  la clarté est faible ou pendant les pauses (seuil `1,15 × plancher`), pour ne pas étouffer une
  voix douce et stable. Un changement de bruit de fond est donc suivi en moins de deux secondes.
- Sensibilité micro (`0` à `1`, enregistrée par appareil dans les Réglages) : multiplie le plancher
  de bruit par `3,2 − 1,6 × sensibilité`, soit un seuil de `3,2 × bruit` à sensibilité nulle et
  `1,6 × bruit` à sensibilité maximale. La valeur par défaut `0,5` est conservatrice.
- Sauts d’octave : une trame isolée à ±12 demi-tons est rejetée ; il faut 3 trames consécutives
  cohérentes pour accepter un vrai changement d’octave. Un changement confirmé réinitialise le
  lissage pour éviter de traverser les notes intermédiaires.
- Vibrato : un vibrato de ±50 cents à 5–6 Hz reste sur une seule note grâce à la médiane et à
  l’EMA ; un vibrato plus large ou plus lent peut traverser la frontière de demi-ton et afficher
  brièvement la note voisine.
- Limites restantes :
  - bruit large bande très fort (< 10 dB de SNR) ou voix chuchotée : la clarté chute et le Tuner
    passe en silence plutôt que d’afficher une note fausse ;
  - accompagnement musical riche ou seconde voix proche : YIN peut hésiter entre la fondamentale
    et une harmonique, malgré la garde d’octave ;
  - sons très graves sous 65 Hz (voix d’homme très grave, bourdon) : rejetés par conception ;
  - le plancher de bruit s’adapte plus lentement qu’un changement brutal si la clarté reste élevée
    (par exemple un bourdonnement stable et périodique est interprété comme une voix) ;
  - aucune suppression active du bruit ni séparation de sources.
- Ces limites sont mesurées sur fixtures synthétiques (sinus, timbre harmonique, bruit blanc à
  plusieurs SNR, vibrato). Aucun micro physique ni navigateur réel n’est disponible dans
  l’environnement de CI : les critères correspondants restent explicitement non vérifiés.

## Transport, latence et Tuner (#19, #20, #21)

- Le transport recrée un `AudioBufferSourceNode` à chaque reprise ou recherche ; la position est
  dérivée de `AudioContext.currentTime` et ne dérive pas cumulativement. La fin n’est émise qu’une
  fois ; l’arrêt libère la source et les écouteurs.
- Latence : `baseLatency`, `outputLatency` et `getOutputTimestamp` sont lus s’ils existent, sans
  erreur s’ils manquent. Le décalage manuel est borné à `[−300, +300] ms` par pas de 5 ms sur
  ordinateur et à `[−400, +400] ms` par pas de 10 ms sur mobile/pointeur grossier (#46), avec
  bornage selon l’appareil. Un offset positif avance la voix dans le temps de lecture.
- Le décalage manuel et la sensibilité sont enregistrés dans les préférences par appareil
  (`localStorage`) et restaurés au lancement suivant.
- Calibration guidée : le service pur planifie les bips, associe les onsets micro et classe le
  résultat en `acceptable`, `adjustable` ou `insufficient` avec une estimation bornée. L’étape
  latence de l’onboarding (#41) propose une calibration interactive (bips Web Audio et appuis
  Espace/bouton) avec repli vers le réglage manuel ; le Tuner se limite au test micro et ne règle
  pas la latence.
- Le Tuner démarre le micro uniquement sur action explicite, l’arrête au démontage de la page et
  vide l’historique à l’arrêt. L’historique SVG conserve au moins cinq secondes de hauteur.
- Le Tuner et la capture micro ne peuvent pas être validés avec un micro physique ni dans
  Chrome/Firefox/Safari réels dans cet environnement (seul Chromium Playwright headless est
  disponible) ; les tests couvrent le pipeline avec des objets simulés, la structure des options
  et les correctifs de compatibilité Safari (voir `safari-compatibilite.md`).
- Aucune donnée audio ne quitte le navigateur : pas de backend, pas de télémétrie, pas de service
  tiers.

## Extraction de partition hors application (`tools/chart`)

Les limites ci-dessus concernent le moteur audio **dans le navigateur**. La création automatique
de partition via la CLI locale `auto-chart` a ses propres limites (corpus synthétique, voix mixée,
chœurs, fausses notes, instruments graves, notes legato identiques, glissandos lents, vrais
modèles/poids/GPU non vérifiés ici) : voir [`docs/auto-chart.md`](auto-chart.md),
[`docs/auto-chart-validation.md`](auto-chart-validation.md) et
[`docs/creating-charts.md`](creating-charts.md). Aucun code de cette CLI ni aucun modèle n’entre
dans le bundle web.
