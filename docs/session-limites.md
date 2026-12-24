# Session de chant — cas limites et procédures manuelles (#35)

Les scénarios d’erreur et de limite sont couverts par des tests de composant dans
`src/app/pages/SessionPage.test.tsx` et par le test E2E `e2e/session.spec.ts`. Les points qui
exigent un matériel ou un navigateur réel restent des procédures manuelles.

## Scénarios couverts automatiquement

| Scénario                        | Comportement attendu                                                                       | Test                   |
| ------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------- |
| Micro refusé                    | Bandeau « Micro indisponible », message français, « Réessayer » et « Ouvrir les Réglages » | `SessionPage.test.tsx` |
| Micro perdu en cours de lecture | Pause sans perte de position ; « Réessayer » reprend au même endroit et relance le micro   | `SessionPage.test.tsx` |
| Audio indécodable               | État `error`, titre « Audio illisible », message français, « Retour » vers l’accueil       | `SessionPage.test.tsx` |
| Partition vide                  | Avertissement « Partition vide », session jouable, justesse en attente, aucune barre       | `SessionPage.test.tsx` |
| Paroles absentes                | Message discret « Paroles indisponibles », session jouable                                 | `SessionPage.test.tsx` |
| Recherche hors notes            | Aucune note cible ni erreur ; justesse en attente                                          | `SessionPage.test.tsx` |
| Aucune voix détectée            | Conseil « Aucune voix détectée » avec lien vers les Réglages                               | `SessionPage.test.tsx` |
| Onglet masqué                   | Pause unique puis reprise unique, sans boucle audio ni accumulation                        | `SessionPage.test.tsx` |
| Échec de chargement de la démo  | État `error`, message français, « Réessayer » recharge la démo                             | `SessionPage.test.tsx` |
| Fin de chanson                  | État `ended`, bouton « Rejouer », micro arrêté, réinitialisation avant nouvelle lecture    | `SessionPage.test.tsx` |

## Procédures manuelles restantes

1. **Micro physique refusé** : dans un navigateur réel, ouvrir `/session`, cliquer sur « Démarrer la
   session », refuser la permission micro dans la barre d’adresse. Vérifier le bandeau, puis
   autoriser le micro dans les réglages du navigateur et cliquer sur « Réessayer ».
2. **Micro débranché** : lancer la lecture avec un micro USB, le débrancher en cours de chanson.
   Vérifier la pause, la conservation de la position, puis rebrancher et cliquer sur « Réessayer ».
3. **Onglet masqué réel** : lancer la lecture, changer d’onglet pendant 10 s, revenir. Vérifier
   qu’une seule reprise a lieu et que la position a bien été suspendue pendant l’absence.
4. **Audio corrompu** : remplacer temporairement le WAV de la démo par un fichier tronqué dans
   `public/demo/`, relancer l’application et vérifier le message « Audio illisible ».
5. **Silence prolongé** : lancer la session sans chanter ; vérifier que le conseil « Aucune voix
   détectée » apparaît pendant la lecture et que l’état de justesse reste « En attente » ou
   « Silence », jamais « Juste ».

Ces procédures ne sont pas exécutées dans l’environnement de développement (pas de micro physique
ni de navigateur graphique interactif) et restent donc des vérifications manuelles à faire sur un
poste équipé.
