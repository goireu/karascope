# Bibliothèque, import, réglages et PWA — vérifications et limites (#37 à #43)

Ce document complète l’épopée « Bibliothèque, import & réglages ». Il distingue ce qui est couvert
par les tests automatisés (Vitest, Playwright Chromium, fake-indexeddb) de ce qui dépend d’un
appareil ou d’un navigateur réel et reste non vérifié dans l’environnement de développement.

## Couvert automatiquement

| Domaine                    | Vérifications principales                                                                                                                                                                                                                                                                                                                                    | Tests                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accueil et bibliothèque    | Démo épinglée, chansons importées triées, durée du chart, jauge, suppression confirmée, erreur + Réessayer                                                                                                                                                                                                                                                   | `HomePage.test.tsx`, `App.test.tsx`, `LibrarySection.test.tsx`                                                                                                                      |
| Import audio + sous-titres | Audio MP3/WAV/OGG décodé et PCM exposé, sous-titres LRC/SRT **obligatoires** et bornés, détection de format, filtrage texte/ponctuation, fins SRT stockées, génération automatique locale (progression, annulation, erreurs françaises), absence des contrôles retirés (partition externe, MIDI, synchronisation manuelle), annulation sans écriture, résumé | `ImportPage.test.tsx`, `src/import/import.test.ts`, `src/import/autoChart.test.ts`, `lyricsFilter.test.ts`, `srt.test.ts`, `e2e/import-srt.spec.ts`, `e2e/lyrics-alignment.spec.ts` |
| Réglages                   | Application immédiate (session, Tuner, coque), persistance, bornes 10–50 cents, confirmations, clavier/ARIA                                                                                                                                                                                                                                                  | `SettingsPage.test.tsx`, `controller.test.ts`, `preferences.test.ts`                                                                                                                |
| Onboarding                 | Affichage avant l’accueil, 3 étapes, micro explicite, refus mémorisé, calibration ou manuel, relance                                                                                                                                                                                                                                                         | `OnboardingPage.test.tsx`, `interactiveCalibration.test.ts`, `App.test.tsx`                                                                                                         |
| Stockage                   | Estimation API et repli sur blobs, tailles lisibles, suppression complète, orphelins, quota français                                                                                                                                                                                                                                                         | `StoragePage.test.tsx`, `storageManagement.test.ts`, `songStorage.test.ts`                                                                                                          |
| PWA hors-ligne             | Manifeste/icônes, précache explicite, aucun cache runtime ni audio importé, nettoyage anciens caches, E2E                                                                                                                                                                                                                                                    | `serviceWorkerSource.test.ts`, `pwaPlugin.test.ts`, `PwaUpdatePrompt.test.tsx`, `e2e/pwa-offline.spec.ts`                                                                           |

## Limites et vérifications manuelles restantes

1. **Installation réelle de la PWA** : Chromium headless vérifie le manifeste, le service worker,
   le rechargement et la lecture de la démo réseau coupé, mais pas la boîte de dialogue « Installer
   l’application », l’icône maskable sur un lanceur mobile ni le comportement en fenêtre standalone
   sur Android/iOS. À vérifier sur un appareil réel en HTTPS (ou localhost).
2. **Mise à jour réelle entre deux déploiements** : le client, le message `SKIP_WAITING` et la
   suppression des anciens caches sont testés avec des workers simulés et le harnais `vm` du
   service worker. Une mise à jour live depuis deux builds servis successivement n’est pas jouée
   de bout en bout dans le navigateur.
3. **Micro physique et autorisation réelle** : l’onboarding utilise un micro simulé dans les tests
   (TunerEngine factice ou flux Playwright). Le refus dans la barre d’adresse, le débranchement et
   le rendu du niveau avec un micro physique restent manuels.
4. **Calibration de latence interactive** : les bips Web Audio et les appuis Espace/bouton sont
   testés avec une horloge simulée. La précision acoustique réelle dépend du casque, de la sortie
   audio et de l’appareil ; le réglage manuel reste disponible en repli.
5. **Stockage navigateur réel** : `navigator.storage.estimate()` et les erreurs de quota réelles
   varient selon le navigateur et le profil. Les tests couvrent l’API simulée, le repli calculé
   sur les blobs et fake-indexeddb, pas le remplissage réel du quota d’un appareil.
6. **Lecteurs d’écran et zoom** : les libellés, ARIA, focus et mouvement réduit sont testés dans
   jsdom/Chromium, mais aucune navigation avec NVDA, JAWS ou VoiceOver n’a été exécutée ici.
7. **Formats audio réels** : le décodage MP3/OGG/WAV repose sur l’`AudioContext` du navigateur.
   Les tests utilisent un décodeur simulé et le WAV de démonstration ; la prise en charge de
   fichiers MP3/OGG particuliers dépend du navigateur.

8. **Import SRT et filtrage** : le parseur SRT et le filtre des paroles sont purement locaux et
   couverts par des tests unitaires, UI et E2E Chromium (voir
   [`docs/import-srt-filtrage.md`](import-srt-filtrage.md)). Les formats exotiques (SRT non UTF-8,
   sous-titres avec styles avancés imbriqués, timestamps télécine ou hours > 999) restent hors
   périmètre ; le LRC source importé n’est pas réécrit dans le stockage, le filtrage s’appliquant à
   l’analyse, l’affichage et la génération.
9. **Génération automatique de partition (#79)** : l’extraction F0, la quantification et
   l’alignement sont déterministes et purement JavaScript dans le navigateur, sans backend, réseau,
   Python, modèle ni WASM. Les voix mixées, chœurs, accompagnements riches, notes répétées sans
   silence et appareils mobiles modestes restent des limites explicites détaillées dans
   [`docs/import-generation-locale.md`](import-generation-locale.md) ; seuls des WAV/Chromium
   headless et des PCM synthétiques sont validés automatiquement ici.
