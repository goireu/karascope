# Compatibilité Safari desktop et iOS

## Périmètre et méthode

Karascope détecte les **fonctionnalités réellement disponibles** (Web Audio, `getUserMedia`,
`AudioWorkletNode`, canvas 2D, service worker, Wake Lock), jamais l'agent utilisateur. Cette
approche évite de bloquer un navigateur récent ou de promettre une fonction absente.

> **État de validation dans cet environnement.** L'environnement de développement utilisé pour
> cette version est Linux arm64 avec Chromium (Playwright). Safari macOS, Safari iOS et les
> appareils physiques Android n'ont **pas** pu être exécutés ici. Les colonnes « attendu » ci-dessous
> décrivent le comportement visé et les API standards utilisées ; elles ne constituent pas une
> validation réelle. Les cases correspondantes restent à cocher dans
> [`test-matrix-v1.md`](test-matrix-v1.md).

## Matrice de compatibilité

Légende : **Attendu** = implémenté et couvert par tests unitaires/Chromium simulé ; **Non testé**
= aucun essai réel dans cet environnement ; **Limite** = comportement navigateur à connaître.

| Configuration                          | Capture micro                                           | AudioWorklet                                                | Lecture audio                                                 | Canvas 2D           | Hors-ligne / PWA                                                                          | Statut réel           |
| -------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------- | --------------------- |
| Chromium desktop (Playwright, Linux)   | Attendu + testé E2E micro factice                       | Attendu + testé                                             | Attendu + testé E2E                                           | Attendu + testé E2E | Attendu + testé E2E                                                                       | **Validé localement** |
| Safari desktop 17 / 18 (macOS)         | Attendu (`getUserMedia`, contraintes audio)             | Attendu (AudioWorklet depuis Safari 14.1)                   | Attendu (`webkitAudioContext`, reprise sur geste)             | Attendu             | Attendu (service worker, manifest, stockage)                                              | **Non testé**         |
| Safari iOS 17 / 18 (iPhone, optionnel) | Attendu (permission par geste, piste interrompue gérée) | Attendu (AudioWorklet depuis iOS 14.5)                      | Attendu (contexte `interrupted`/`suspended` repris sur geste) | Attendu             | **Limite** : stockage évincé, pas d'invite d'installation standard, service worker limité | **Non testé**         |
| Firefox desktop                        | Attendu                                                 | Attendu                                                     | Attendu                                                       | Attendu             | Attendu                                                                                   | **Non testé**         |
| Edge desktop                           | Attendu (même moteur que Chromium)                      | Attendu                                                     | Attendu                                                       | Attendu             | Attendu                                                                                   | **Non testé**         |
| Safari iOS plus ancien (< 14.5)        | Attendu                                                 | **Non supporté** : message français + navigateur recommandé | Attendu                                                       | Attendu             | Limité                                                                                    | **Non testé**         |

## Correctifs et garde-fous implémentés

- **Déverrouillage sur geste utilisateur** : `resumeAudioContext()` est appelé lors du clic de
  démarrage et sur `pointerdown` / `touchstart` / `keydown` dans la session. Le contexte micro est
  créé et repris **avant** `getUserMedia`, pendant le geste, pour éviter un contexte suspendu après
  le compte à rebours.
- **Contexte interrompu** : les états `suspended` et `interrupted` (spécifique à Safari iOS) sont
  détectés. Une reprise réussie conserve la session ; un échec affiche un message français
  `AUDIO_INTERRUPTED` (« L'audio a été interrompu par le système… ») et libère proprement les
  ressources, sans exception non gérée.
- **Changement de permission** : si l'API Permissions expose un événement `change` et que le micro
  passe en `denied`, la capture s'arrête avec le message français de permission refusée. Si l'API
  est absente (Safari), l'état reste `unknown` et aucune erreur n'est levée.
- **Micro interrompu** : la fin de piste (`ended`) ou une erreur système arrête le pipeline, passe
  la session en erreur récupérable et propose « Réessayer ».
- **Repli Safari préfixé** : `AudioContext` ou `webkitAudioContext` est choisi selon les API
  présentes, dans la capture micro, le pipeline, le transport et la calibration.
- **Fonctionnalité absente** : `CapabilityNotice` affiche un message français avec un navigateur
  récent recommandé (Chrome, Edge, Firefox ou Safari) sur la session, le Tuner et l'installation.
  L'encart reste non bloquant et n'utilise aucun test d'agent utilisateur.
- **PWA iOS** : le service worker et le manifeste restent facultatifs ; sans eux, l'application
  fonctionne en ligne. Les limites de stockage iOS sont documentées dans
  [`publication-v1.md`](publication-v1.md) et la matrice de tests manuels.

## Limites restantes

1. **Validation réelle Safari/iOS non effectuée** dans cet environnement Linux. Le parcours de base
   (autorisation micro, Session complète, reprise après verrouillage, hors-ligne) doit être coché
   sur un Mac et un iPhone réels selon [`test-matrix-v1.md`](test-matrix-v1.md).
2. **Permissions API** : Safari n'expose pas toujours `navigator.permissions.query({ name:
'microphone' })`. L'application affiche alors l'état inconnu et se fie au résultat de
   `getUserMedia`.
3. **AudioWorklet** : indispensable à la détection de hauteur temps réel. Sur un navigateur sans
   AudioWorklet, la session affiche un message français et recommande un navigateur récent ; il
   n'existe pas de moteur d'analyse alternatif.
4. **Compensation Bluetooth** : quelle que soit la plateforme, la latence Bluetooth varie selon le
   codec et le casque ; la compensation manuelle reste approximative (voir README et la matrice).
5. **PWA iOS** : pas de garantie d'installation équivalente à Android ni de conservation durable
   du stockage ; le hors-ligne dépend de la politique de service worker d'iOS.
