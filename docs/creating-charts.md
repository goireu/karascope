# Créer une partition `chart.json` pour Karascope : bonnes pratiques, droits et tutoriel

Ce guide s’adresse à toute personne qui veut préparer une chanson pour Karascope, avec ou sans
la chaîne CLI [`tools/chart`](../tools/chart/README.md). Il rappelle les droits, décrit les
sources possibles, montre un tutoriel complet jusqu’à un `chart.json` validé, puis propose une
checklist de relecture et les limites honnêtes de l’extraction automatique.

> **Avertissement juridique.** Ce document n’est pas un avis juridique. Les règles de droit
> d’auteur varient selon les pays et les usages (usage privé, partage, publication). Pour un cas
> particulier, consultez un professionnel du droit.

## 1. Sources possibles pour créer une partition

| Source                                                                                                                              | Avantages                                                                                                           | Limites et points de vigilance                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Enregistrement personnel a cappella** (votre voix ou celle d’une personne autorisée, sans musique)                                | Voix isolée, donc extraction F0 et quantification les plus fiables ; vous maîtrisez les droits sur l’enregistrement | Qualité micro et justesse variables ; une reprise d’une œuvre existante reste soumise aux droits de l’œuvre et des paroles                                                                                |
| **Instrumental ou karaoké autorisé + voix de référence enregistrée par vous**                                                       | La mélodie guide est claire et synchronisée avec l’accompagnement final ; permet de séparer la voix de référence    | L’instrumental et la bande-son doivent être licenciés ou libres ; ne pas télécharger ni rediffuser une version non autorisée ; le rythme doit correspondre à l’audio final                                |
| **Partition existante créée par la CLI** (ou un outil compatible) pour valider le contrat `validateChart` ou annoter une référence  | Hauteurs, durées et tempo exacts ; aucune estimation de hauteur ; idéal quand la partition existe déjà              | L’application n’importe plus de fichier `chart.json` : l’écran Import génère la partition depuis l’audio et les sous-titres ; les notes d’une partition existante ne suivent pas forcément le phrasé réel |
| **Enregistrement du domaine public ou sous licence libre** (démo « Au clair de la lune », œuvres dont vous avez vérifié la licence) | Utilisable dans le corpus local et parfois redistribuable si la licence le permet                                   | Vérifier séparément les droits de l’œuvre, des paroles, de l’arrangement et de l’enregistrement ; une œuvre du domaine public peut avoir un enregistrement récent encore protégé                          |
| **Extraction automatique depuis un enregistrement autorisé** (voix isolée ou stem voix fourni)                                      | Accélère le brouillon de partition ; fournit `chart.json`, `f0.csv` et une courbe de confiance                      | Résultats à relire ; limites sur voix mixée, chœurs, fausses notes et instruments graves (voir section 7) ; les paroles alignées ne sont pas déduites automatiquement                                     |

Quelle que soit la source, notez la provenance, les droits et les particularités de chaque extrait
(comme dans [`tools/chart/corpus/manifest.json`](../tools/chart/corpus/manifest.json)). Ne
versionnez pas d’audio protégé : conservez-le localement ou ne versionnez que son empreinte.

## 2. Droits : ce qu’il ne faut pas faire

- **Ne diffusez, ne partagez et ne publiez pas d’audio protégé sans autorisation** (ni dans le
  dépôt, ni dans un site, ni dans une application).
- **Ne diffusez pas de paroles protégées sans autorisation**, même si vous avez généré la
  partition vous-même. Les paroles ont leurs propres ayants droit, distincts de la musique et de
  l’enregistrement.
- La copie pour usage strictement privé n’est pas la même chose qu’un partage, une mise en ligne,
  un cours ou une diffusion publique : en cas de doute, demandez l’autorisation ou utilisez une
  œuvre dont la licence est vérifiée.
- Karascope ne déclare **aucune licence** pour son propre code ni pour `tools/chart` au-delà de ce
  que le dépôt indique ; ne supposez pas qu’une licence couvre les tiers. Les dépendances et poids
  tiers conservent leurs licences respectives : voir
  [`tools/chart/README.md`](../tools/chart/README.md) (Demucs MIT mais conditions des poids à
  vérifier, CREPE/torchcrepe MIT, librosa ISC ; React et Zod MIT).
- Lorsque vous créez une partition à partir d’une source autorisée, conservez les crédits dans le
  champ `credits` de `chart.json` et dans le fichier LRC si vous en utilisez un.

## 3. Tutoriel CLI : de l’audio à un `chart.json` validé

Le tutoriel utilise un extrait **synthétique** du corpus, donc sans droit tiers. Il fonctionne
hors ligne avec le lanceur Python de secours ; avec `uv`, remplacez `python3 tools/chart/extract.py`
par `uv run extract` (voir [`tools/chart/README.md`](../tools/chart/README.md)).

### 3.1 Préparer et vérifier l’audio

L’exemple est déjà dans le dépôt :

```bash
ls -l tools/chart/corpus/audio/melodie-trois-notes.wav
```

En mode hors ligne sans Demucs, la CLI lit les WAV PCM. Pour un enregistrement réel, utilisez de
préférence un WAV ou un stem voix déjà séparé (`--separation provided --stem voix.wav`) ; Demucs
optionnel accepte davantage de formats quand il est installé.

### 3.2 Lancer l’extraction

```bash
python3 tools/chart/extract.py auto-chart \
  tools/chart/corpus/audio/melodie-trois-notes.wav \
  --out sortie/trois-notes-auto \
  --separation none \
  --backend crepe \
  --title "Mélodie de test" \
  --artist "Synthétique" \
  --credits "Signal synthétique généré localement (aucun droit tiers)."
```

Sortie observée le 26/12/2026 (les journaux `[INFO]`/`[WARNING]` et la progression sont sur
stderr, le résumé sur stdout) :

```text
[WARNING] torchcrepe indisponible : moteur déterministe intégré crepe-reference utilisé (pas de réseau neuronal).
[1/4] Séparation de la voix (stem)
[2/4] Extraction F0 et courbe de confiance
[3/4] Quantification en notes cibles
[4/4] Export de chart.json, f0.csv et résumé
Résumé : 3 note(s), durée 3.000 s ; résolution 25 ms, voisement >= 0.50, durée min 80 ms, filtre médian 50 ms, fusion trou <= 50 ms.
```

Si `torchcrepe` ou `librosa` ne sont pas installés, la CLI le signale et utilise le moteur
déterministe intégré (`crepe-reference` ou `pyin-reference`) : le manifeste ne prétend jamais
avoir utilisé le réseau de neurones. Pour un vrai enregistrement mixé, installez les extras
(`uv sync --extra demucs --extra crepe`) puis utilisez `--separation demucs` ; sans Demucs,
`--separation auto` bascule explicitement sur le backend simulé et l’écrit dans le journal et
`manifest.json`. Le guide complet d’installation, les options avancées et le dépannage sont dans
[`docs/auto-chart.md`](auto-chart.md).

### 3.3 Lire les fichiers produits

Dans `sortie/trois-notes-auto/` :

- `chart.json` : partition conforme au schéma 1 et au contrat `validateChart` de Karascope, avec
  confiance optionnelle par note ;
- `f0.csv` : courbe brute `t,hz,confiance` (pas de 25 ms par défaut) pour le diagnostic ;
- `summary.json` : nombre de notes, durée, résolution et paramètres de quantification ;
- `report.md` : rapport lisible des étapes, moteurs, replis et limites ;
- `manifest.json` : options, moteurs, étapes, sorties et empreintes ;
- éventuellement le stem voix, les stems Demucs ou le cache de séparation.

Le `chart.json` obtenu contient `schemaVersion: 1`, `id: "melodie-trois-notes"`,
`title: "Mélodie de test"`, `duration: 3.0` et trois notes :

```json
{
  "schemaVersion": 1,
  "id": "melodie-trois-notes",
  "title": "Mélodie de test",
  "duration": 3.0,
  "notes": [
    { "start": 0.0, "end": 0.8375, "midi": 57, "confidence": 0.9909 },
    { "start": 0.9625, "end": 1.8375, "midi": 60, "confidence": 0.9789 },
    { "start": 1.9625, "end": 2.8375, "midi": 64, "confidence": 0.9764 }
  ],
  "artist": "Synthétique",
  "credits": "Signal synthétique généré localement (aucun droit tiers)."
}
```

### 3.4 Vérifier la validation dans l’application

1. Le `chart.json` de la CLI est validé par le contrat de l’application (`validateChart`).
2. Dans Karascope, ouvrez **Import** : l’écran ne demande plus de fichier `chart.json`. Déposez
   l’audio (par exemple `melodie-trois-notes.wav`) et des sous-titres **LRC ou SRT obligatoires**,
   confirmez le titre, puis lancez la génération automatique dans le navigateur.
3. Vérifiez le résumé (durée, notes, alignement) et enregistrez ; la session utilise la partition
   générée comme toute chanson de la bibliothèque. Voir
   [`docs/import-generation-locale.md`](import-generation-locale.md).

Le même contrat est vérifié automatiquement par
[`src/song/extractionContract.test.ts`](../src/song/extractionContract.test.ts) : la CLI produit
un `chart.json` qui passe le vrai `validateChart` de l’application (schéma 1, notes triées, MIDI
entiers, durées bornées, `pitchCurve` optionnelle triée et finie). Pour inclure la courbe brute
dans la partition, ajoutez `--include-pitch-curve` ; sinon elle reste dans `f0.csv` uniquement.

### 3.5 Ajouter des paroles LRC (optionnel)

```bash
python3 tools/chart/extract.py audio.wav --out sortie/avec-paroles \
  --lyrics paroles.lrc --separation none --backend pyin
```

Les lignes horodatées LRC sont ajoutées au champ `lyrics` ; aucun alignement mot à mot n’est
inventé. Vérifiez que les paroles sont libres ou autorisées avant tout partage.

### 3.6 Réglages utiles

| Option                                       | Effet                                            | Quand l’ajuster                                                                                                          |
| -------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `--backend crepe` / `pyin`                   | Choix du backend F0                              | Comparer sur votre extrait ; `crepe-reference` est plus stable sur nos signaux à harmoniques, `pyin` dépend de la source |
| `--separation auto/demucs/provided/none`     | Isole ou non la voix                             | `provided --stem voix.wav` si vous avez déjà la voix ; `demucs` pour un mix réel                                         |
| `--device auto/cpu/gpu/mps`                  | Matériel de calcul                               | `gpu` si CUDA ou `mps` sur Apple Silicon ; sinon repli CPU expliqué                                                      |
| `--hop-ms`                                   | Pas F0 (25 ms par défaut, 10–100 ms)             | Baisser pour plus de finesse si l’audio est propre ; augmenter pour accélérer                                            |
| `--min-voicing`                              | Confiance minimale de voisement (0,5 par défaut) | Monter à 0,6–0,65 pour réduire le bruit, au risque de perdre des notes faibles                                           |
| `--min-duration-ms`                          | Durée minimale d’une note (80 ms par défaut)     | 100–120 ms pour supprimer des notes parasites                                                                            |
| `--median-filter-ms`, `--hysteresis-cents`   | Lissage anti-vibrato                             | Ajuster si un vibrato large fragmente une note tenue                                                                     |
| `--bridge-gap-ms`                            | Fusion d’un trou court de même hauteur           | `0` pour préserver des notes répétées très rapprochées                                                                   |
| `--grid-ms`                                  | Grille d’arrondi des bornes (`0` par défaut)     | `25` ou `50` pour des bornes calées sur une grille fine                                                                  |
| `--fmin` / `--fmax`                          | Bornes F0 (65–1200 Hz par défaut)                | Voix très grave : baisser `fmin` avec prudence ; sifflets : monter `fmax`                                                |
| `--cache-dir`, `--no-cache`, `--purge-cache` | Gestion du cache des stems                       | Réutiliser un stem ; `--purge-cache` libère l’espace                                                                     |
| `--include-pitch-curve`                      | Ajoute `pitchCurve` à `chart.json`               | Diagnostic ou affichage de la courbe dans la session                                                                     |

## 4. Checklist de relecture avant d’utiliser la partition

- [ ] **Durée** : `duration` correspond à la durée réelle de l’audio ; aucune note ne dépasse la
      fin ; l’intro et l’outro ne contiennent pas de notes fantômes.
- [ ] **Notes manquantes ou parasites** : écouter les passages où la voix est fragile ; supprimer
      les notes isolées très courtes ou les notes d’accompagnement prises pour la voix.
- [ ] **Silences** : aucune note ne doit apparaître dans les silences, respirations ou bruit de
      fond ; les notes tenues ne doivent pas être coupées par un faux silence.
- [ ] **Paroles** : lignes et mots autorisés, horodatages cohérents avec l’audio, pas de paroles
      protégées ajoutées sans droit ; orthographe et accents vérifiés.
- [ ] **Hauteurs et durée des notes** : chaque note porte un `midi` entier entre 0 et 127 ; les
      notes sont triées par `start` croissant ; `end > start`.
- [ ] **Écoute finale** : relire la partition en lançant une session Karascope avec
      l’audio et le micro (ou le mode sans micro), vérifier l’alignement et corriger les notes
      restantes.
- [ ] **Droits et crédits** : provenance et autorisations conservées ; `credits` renseigné ;
      aucun audio ou parole protégé dans le dépôt ou un partage public.

## 5. Retoucher `chart.json` sans casser le schéma

Le contrat complet et les erreurs françaises fréquentes sont dans
[`docs/chart-format.md`](chart-format.md). Règles à retenir :

- **Champs modifiables sans risque** : `id` (texte non vide ≤ 120 caractères), `title`
  (≤ 200), `artist` (≤ 200, optionnel), `credits` (≤ 2 000), `duration` (> 0), chaque
  `notes[i].start` (≥ 0), `notes[i].end` (> `start` et ≤ `duration`), `notes[i].midi` (entier
  0–127), `lyrics` (lignes triées par `start`, texte ≤ 500, `words` éventuels triés et dans la
  ligne), et `pitchCurve` (points triés par `t`, `hz > 0`, `confidence` entre 0 et 1).
- **Ne pas ajouter de clés inconnues** (par exemple `tempo`, `bpm`, `commentaire`) : le schéma est
  strict et l’import les refuse. Ne pas passer les temps en millisecondes : l’unité est la
  **seconde flottante**.
- **Ne pas supprimer** `schemaVersion` (doit valoir exactement `1`), `id`, `title`, `duration`
  ni `notes` (même vide).
- **Ne pas trier les notes ou les lignes à l’envers**, ni mettre `end <= start`, ni dépasser
  `duration` ; après avoir raccourci `duration`, réduire les notes et les lignes qui dépassent.
- Si vous modifiez les paroles dans le LRC, réimportez le LRC ou reportez les changements dans
  `lyrics` ; vérifiez toujours avec **Import** avant de sauvegarder.

## 6. Erreurs fréquentes de la CLI

| Message / situation                                             | Cause probable                                          | Solution                                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `Fichier audio introuvable` ou `Audio illisible ou non WAV PCM` | Chemin erroné ou format non WAV en mode hors ligne      | Corriger le chemin ; fournir un WAV PCM ou installer Demucs pour d’autres formats                   |
| `Demucs n'est pas installé` avec `--separation demucs`          | Extras optionnels absents                               | `uv sync --extra demucs` ou `--separation simulated` / `provided`                                   |
| `Stem voix absent ou négligeable`                               | Audio silencieux, trop faible ou sans voix              | Vérifier la source, augmenter le niveau ou essayer un autre enregistrement                          |
| `GPU demandé mais indisponible : repli sur le CPU`              | Pas de GPU détecté par PyTorch                          | Avertissement non bloquant ; utiliser `--device cpu` pour le silence ou installer un GPU compatible |
| `Le dossier de sortie est invalide`                             | `--out` pointe sur un fichier existant                  | Choisir un dossier ou supprimer le fichier                                                          |
| Partition importée refusée                                      | Clé inconnue, notes triées/trop longues, `end <= start` | Comparer avec `docs/chart-format.md` et corriger les chemins signalés                               |

## 7. Limites et seuils de confiance issus des rapports #56 et #70

Le rapport auto-chart à **25 ms** [`docs/auto-chart-validation.md`](auto-chart-validation.md)
(JSON [`docs/auto-chart-validation.json`](auto-chart-validation.json)) évalue les **10 extraits**
libres de droits du corpus enrichi (démo « Au clair de la lune » + 9 signaux synthétiques :
notes tenues, répétées, vibrato, glissando, harmoniques, silence/bruit, voix mixée) avec
appariement à **±50 cents** et **±100 ms**. L’ancien rapport [`docs/extraction-validation.md`](extraction-validation.md)
(7 extraits, plusieurs réglages) reste versionné pour l’historique. Points à retenir :

- **Seuils proposés** (à recalibrer sur audio réel) : extraction recommandée comme brouillon si
  **F1 ≥ 0,85, précision ≥ 0,80 et rappel ≥ 0,80** (avec relecture) ; **relecture manuelle
  obligatoire** si F1 ≥ 0,65 sans tous les critères ; **extraction non recommandée** si F1 < 0,65.
- Sur le corpus enrichi à 25 ms, `crepe-reference` obtient un **F1 moyen de 0,994** (précision
  0,988, rappel 1,000, erreur moyenne de début 14,2 ms, de fin 18,7 ms, hauteur médiane 4,1 cents) ;
  `pyin-reference` obtient **0,859** (précision 0,844, rappel 0,890), tiré vers le bas par la démo
  mixée et l’extrait voix mixée + accompagnement sans séparation neuronale réelle.
- La démo « Au clair de la lune » sert de cas de référence : avec le seul repli simulé,
  `crepe-reference` obtient précision 0,882 / rappel 1,000 / F1 0,938 (34 notes estimées pour 30
  notes de référence), tandis que `pyin-reference` obtient F1 0,593 (précision 0,443) à cause des
  harmoniques et de la basse.
- **Voix mixée** : sans séparation réelle (ou si Demucs se trompe), la batterie et les instruments
  masquent ou décalent la mélodie.
- **Chœurs et voix multiples** : l’extraction mono-hauteur saute d’une voix à l’autre ou produit
  une moyenne sans sens musical.
- **Fausses notes et ornements** : une note volontairement fausse est transcrite telle quelle ; les
  glissades rapides sont approximées. Les notes répétées séparées par un silence suffisant sont
  conservées ; deux notes legato identiques sans coupure restent indiscernables.
- **Instruments graves** : basse, contrebasse ou accords sous ~150 Hz peuvent être pris pour la
  voix, surtout sans séparation ou avec pYIN.
- **Validation incomplète** : le corpus est majoritairement synthétique ; les vrais Demucs,
  torchcrepe, librosa.pyin, GPU, poids et enregistrements réels sous droits n’ont pas été testés
  dans cet environnement hors ligne. Utilisez toujours la checklist et l’écoute finale.
