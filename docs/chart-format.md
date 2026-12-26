# Format des partitions `chart.json` et des paroles LRC/SRT

Ce document décrit le contrat de fichiers échangé entre l’import, le stockage local, le moteur
audio et le couloir de hauteur. Les deux formats sont validés **localement dans le navigateur** :
aucun fichier n’est envoyé à un serveur. La référence exécutable est
[`src/song/validation.ts`](../src/song/validation.ts) pour `chart.json` et
[`src/song/lrc.ts`](../src/song/lrc.ts) pour le LRC.

## Règles communes

- **Unités de temps : secondes flottantes**, jamais des millisecondes. Exemple : `1.25` vaut
  1,25 s. Une valeur en millisecondes comme `250` serait interprétée comme 250 secondes et
  refusée si elle dépasse la durée de la chanson.
- Les nombres doivent être **finis** (`NaN`, `Infinity` et les chaînes comme `"1.5"` sont
  refusés).
- Encodage recommandé : **UTF-8** (sans ou avec BOM pour le LRC). Les fins de ligne LF, CRLF et CR
  sont acceptées pour le LRC.
- Taille maximale à l’import : **2 Mo** pour `chart.json` et pour le LRC, **50 Mo** pour l’audio.
- Les clés inconnues de `chart.json` sont refusées (pas de champs libres ni de commentaires JSON).
- Les messages d’erreur sont en français, avec le chemin exact du champ fautif
  (`notes[3].end`, `lyrics[0].words[1].start`, etc.).

## `chart.json` — schéma version 1

Le fichier est un objet JSON strict. `schemaVersion` doit valoir exactement `1`.

| Champ           | Type              | Obligatoire | Contrainte                                                            |
| --------------- | ----------------- | ----------- | --------------------------------------------------------------------- |
| `schemaVersion` | entier            | oui         | exactement `1`                                                        |
| `id`            | texte             | oui         | non vide après suppression des espaces, 120 caractères maximum        |
| `title`         | texte             | oui         | non vide, 200 caractères maximum                                      |
| `artist`        | texte             | non         | non vide s’il est présent, 200 caractères maximum                     |
| `duration`      | nombre            | oui         | strictement supérieur à `0` (durée totale de l’audio, en secondes)    |
| `credits`       | texte             | non         | non vide s’il est présent, 2 000 caractères maximum                   |
| `lyrics`        | tableau de lignes | non         | lignes triées par `start` croissant ; voir ci-dessous                 |
| `notes`         | tableau de notes  | oui         | peut être vide ; notes triées par `start` croissant ; voir ci-dessous |
| `pitchCurve`    | tableau de points | non         | points triés par `t` croissant ; voir ci-dessous                      |
| `alignment`     | objet alignement  | non         | alignement syllabique optionnel ; voir ci-dessous                     |

Les textes sont nettoyés des espaces de début et de fin (`trim`) lors de la validation.

### Notes cibles (`notes[]`)

| Champ        | Type   | Obligatoire | Contrainte                                          |
| ------------ | ------ | ----------- | --------------------------------------------------- |
| `start`      | nombre | oui         | `≥ 0` seconde                                       |
| `end`        | nombre | oui         | strictement supérieur à `start`, et `≤ duration`    |
| `midi`       | entier | oui         | entier de `0` à `127` (60 = Do4, 69 = La4 = 440 Hz) |
| `confidence` | nombre | non         | compris entre `0` et `1` inclus                     |

Deux notes peuvent se chevaucher légèrement ; seul l’ordre de leurs `start` est imposé. Le champ
optionnel `confidence`, ajouté par la CLI d’extraction (`tools/chart`), indique la confiance
moyenne de la note ; il est ignoré par la session et reste facultatif pour les partitions
manuelles ou MIDI. La résolution temporelle et les paramètres de quantification sont reportés
dans `summary.json` et `manifest.json`, pas dans `chart.json`. Voir le guide
[`docs/auto-chart.md`](auto-chart.md) pour la création automatique de partition et l’import.

### Paroles dans la partition (`lyrics[]`)

| Champ   | Type            | Obligatoire | Contrainte                                         |
| ------- | --------------- | ----------- | -------------------------------------------------- |
| `start` | nombre          | oui         | `≥ 0` seconde, `≤ duration`                        |
| `end`   | nombre          | non         | strictement supérieur à `start`, `≤ duration`      |
| `text`  | texte           | oui         | non vide, 500 caractères maximum                   |
| `words` | tableau de mots | non         | mots triés par `start` croissant ; voir ci-dessous |

Chaque mot (`words[]`) contient :

| Champ   | Type   | Obligatoire | Contrainte                                                                                    |
| ------- | ------ | ----------- | --------------------------------------------------------------------------------------------- |
| `start` | nombre | oui         | `≥ 0`, `≥ lyrics[i].start`, et `≤ lyrics[i].end` si la ligne a une fin                        |
| `end`   | nombre | non         | strictement supérieur à `start`, `≤ lyrics[i].end` si la ligne a une fin ; `≤ duration` sinon |
| `text`  | texte  | oui         | non vide, 200 caractères maximum                                                              |

L’ordre des lignes de paroles est vérifié par `start` croissant ; deux lignes au même instant
conservent leur ordre d’apparition.

### Courbe F0 d’origine (`pitchCurve[]`, optionnelle)

| Champ        | Type   | Obligatoire | Contrainte                      |
| ------------ | ------ | ----------- | ------------------------------- |
| `t`          | nombre | oui         | `≥ 0` seconde et `≤ duration`   |
| `hz`         | nombre | oui         | strictement positif (`> 0`)     |
| `confidence` | nombre | non         | compris entre `0` et `1` inclus |

La courbe est affichée en pointillés fins dans le couloir lorsqu’elle est activée dans les
Réglages ; elle ne remplace jamais la partition ni la voix mesurée.

### Alignement syllabique (`alignment`, optionnel)

L’alignement syllabique est un champ **optionnel** de `chart.json`. Son absence laisse les
partitions existantes valides **à l’identique** : `schemaVersion` reste `1`. Le sous-schéma
d’alignement porte sa propre version (`alignment.version`, actuellement `1`), ce qui permet de
faire évoluer le détail de l’alignement sans invalider les charts qui n’en contiennent pas.
Toutes les clés de `alignment` sont strictes : une clé inconnue est refusée avec le chemin
`alignment`.

| Champ `alignment` | Type    | Obligatoire | Contrainte                                                             |
| ----------------- | ------- | ----------- | ---------------------------------------------------------------------- |
| `version`         | entier  | oui         | exactement `1`                                                         |
| `engine`          | texte   | oui         | non vide, 100 caractères maximum (ex. `deterministic-dp-v1`)           |
| `backend`         | texte   | non         | non vide, 100 caractères maximum (`deterministic`, `local-ai`, etc.)   |
| `fallback`        | booléen | non         | vrai lorsque le repli déterministe remplace un backend IA indisponible |
| `fallbackReason`  | texte   | non         | non vide, 500 caractères maximum, raison lisible du repli              |
| `lines`           | tableau | oui         | lignes alignées, référençant `lyrics` par index croissant et unique    |

Chaque ligne alignée (`alignment.lines[]`) contient :

| Champ        | Type    | Obligatoire | Contrainte                                                                   |
| ------------ | ------- | ----------- | ---------------------------------------------------------------------------- |
| `lyricIndex` | entier  | oui         | `≥ 0`, index d’une ligne de `lyrics[]`, croissant et unique entre lignes     |
| `text`       | texte   | oui         | non vide, 500 caractères maximum ; même texte (espaces ignorés) que la ligne |
| `start`      | nombre  | oui         | `≥ 0` seconde, `≤ duration`                                                  |
| `end`        | nombre  | non         | strictement supérieur à `start`, `≤ duration`                                |
| `syllables`  | tableau | oui         | syllabes ordonnées ; voir ci-dessous                                         |

Chaque syllabe alignée (`alignment.lines[].syllables[]`) contient :

| Champ         | Type              | Obligatoire | Contrainte                                                                                     |
| ------------- | ----------------- | ----------- | ---------------------------------------------------------------------------------------------- |
| `text`        | texte             | oui         | non vide, 200 caractères maximum ; accents, apostrophes et ponctuation attachée conservés      |
| `start`       | nombre            | oui         | `≥ 0`, `≥ ligne.start - 1e-6`, `≤ duration`                                                    |
| `end`         | nombre            | oui         | strictement supérieur à `start`, `≤ duration`, `≤ ligne.end + 1e-6` si la ligne a une fin      |
| `noteIndices` | tableau d’entiers | oui         | index de `notes[]` valides, uniques et strictement croissants ; consécutifs pour un mélisme    |
| `melisma`     | booléen           | oui         | vrai exactement si `noteIndices.length > 1`                                                    |
| `confidence`  | nombre            | oui         | compris entre `0` et `1` inclus                                                                |
| `textStart`   | entier            | non         | offset de début dans `line.text`, fourni avec `textEnd` (sinon les deux sont absents)          |
| `textEnd`     | entier            | non         | offset de fin exclusif dans `line.text`, `textStart < textEnd`, bornes comprises dans la ligne |

Règles de cohérence vérifiées par les deux validateurs (Python et application) :

- **Bornes** : une syllabe ou une ligne a toujours `end > start` ; lignes et syllabes restent dans
  `[0, duration]`. Les syllabes d’une ligne sont triées par `start` croissant.
- **Chevauchements** : deux syllabes consécutives ne peuvent se chevaucher de plus de 0,02 s
  (`SYLLABLE_OVERLAP_TOLERANCE_SECONDS`). Un léger chevauchement de queues de syllabe est toléré.
- **Notes** : `noteIndices` ne peut référencer qu’une note existante, sans doublon ni index
  décroissant ; les notes d’un mélisme sont **consécutives** (`[3, 4, 5]`), jamais discontinues.
  Chaque syllabe doit recouvrir ses notes (tolérance 0,02 s). Une note ne peut appartenir qu’à
  une seule syllabe, sauf le cas documenté d’une **note courte partagée par des syllabes
  consécutives** (`noteIndices` de longueur 1 pour chacune) ; partager une note déjà incluse dans
  un mélisme est refusé.
- **Texte** : `line.text` correspond à la ligne de `lyrics[lyricIndex]` ; si `textStart`/`textEnd`
  sont fournis, `line.text.slice(textStart, textEnd) === syllable.text`, sinon c’est refusé avec un
  message sur les bornes.
- **Champs manquants** : `text`, `start`, `end`, `noteIndices`, `melisma` et `confidence` sont
  obligatoires sur chaque syllabe ; `version`, `engine` et `lines` sur l’alignement. Un champ
  manquant est signalé par son chemin exact (`alignment.lines[0].syllables[0].confidence`).

### Exemple complet minimal

```json
{
  "schemaVersion": 1,
  "id": "ma-chanson-001",
  "title": "Ma chanson",
  "duration": 4.5,
  "notes": [
    { "start": 0.5, "end": 1.25, "midi": 60 },
    { "start": 1.25, "end": 2, "midi": 62 },
    { "start": 2, "end": 3.5, "midi": 64 },
    { "start": 3.5, "end": 4.5, "midi": 60 }
  ]
}
```

### Exemple complet enrichi

```json
{
  "schemaVersion": 1,
  "id": "ma-chanson-enrichie",
  "title": "Ma chanson enrichie",
  "artist": "Interprète imaginaire",
  "duration": 8,
  "credits": "Paroles et mélodie originales de démonstration, libres d’utilisation.",
  "lyrics": [
    {
      "start": 1,
      "end": 4,
      "text": "Au clair de la lune",
      "words": [
        { "start": 1, "end": 1.5, "text": "Au" },
        { "start": 1.5, "end": 2, "text": "clair" },
        { "start": 2, "end": 2.5, "text": "de" },
        { "start": 2.5, "end": 3, "text": "la" },
        { "start": 3, "end": 3.5, "text": "lune" }
      ]
    },
    {
      "start": 4,
      "end": 8,
      "text": "Mon ami Pierrot",
      "words": [
        { "start": 4, "text": "Mon" },
        { "start": 5, "text": "ami" },
        { "start": 6, "text": "Pierrot" }
      ]
    }
  ],
  "notes": [
    { "start": 1, "end": 1.5, "midi": 60 },
    { "start": 1.5, "end": 2, "midi": 60 },
    { "start": 2, "end": 2.5, "midi": 64 },
    { "start": 2.5, "end": 3, "midi": 64 },
    { "start": 3, "end": 3.5, "midi": 62 },
    { "start": 3.5, "end": 4, "midi": 60 },
    { "start": 4, "end": 5, "midi": 62 },
    { "start": 5, "end": 6, "midi": 64 },
    { "start": 6, "end": 7, "midi": 65 },
    { "start": 7, "end": 8, "midi": 67 }
  ],
  "pitchCurve": [
    { "t": 0.5, "hz": 261.63, "confidence": 0.9 },
    { "t": 1, "hz": 262.1 },
    { "t": 3.5, "hz": 440, "confidence": 1 },
    { "t": 7.5, "hz": 392, "confidence": 0.95 }
  ]
}
```

### Exemple avec alignement syllabique

```json
{
  "schemaVersion": 1,
  "id": "alignement-exemple",
  "title": "Alignement d’exemple",
  "duration": 4,
  "lyrics": [
    { "start": 0, "end": 2, "text": "La lu ne" },
    { "start": 2, "end": 4, "text": "Oh, l'é" }
  ],
  "notes": [
    { "start": 0, "end": 0.5, "midi": 60, "confidence": 0.9 },
    { "start": 0.5, "end": 1, "midi": 62, "confidence": 0.9 },
    { "start": 1, "end": 1.5, "midi": 64, "confidence": 0.9 },
    { "start": 1.5, "end": 2, "midi": 65, "confidence": 0.9 },
    { "start": 2, "end": 2.5, "midi": 67, "confidence": 0.9 },
    { "start": 2.5, "end": 3, "midi": 69, "confidence": 0.9 },
    { "start": 3, "end": 3.5, "midi": 71, "confidence": 0.9 }
  ],
  "alignment": {
    "version": 1,
    "engine": "deterministic-dp-v1",
    "backend": "deterministic",
    "fallback": false,
    "lines": [
      {
        "lyricIndex": 0,
        "text": "La lu ne",
        "start": 0,
        "end": 2,
        "syllables": [
          {
            "text": "La",
            "start": 0,
            "end": 0.5,
            "noteIndices": [0],
            "melisma": false,
            "confidence": 0.9,
            "textStart": 0,
            "textEnd": 2
          },
          {
            "text": "lu",
            "start": 0.5,
            "end": 1,
            "noteIndices": [1],
            "melisma": false,
            "confidence": 0.9,
            "textStart": 3,
            "textEnd": 5
          },
          {
            "text": "ne",
            "start": 1,
            "end": 1.5,
            "noteIndices": [2],
            "melisma": false,
            "confidence": 0.9,
            "textStart": 6,
            "textEnd": 8
          }
        ]
      },
      {
        "lyricIndex": 1,
        "text": "Oh, l'é",
        "start": 2,
        "end": 4,
        "syllables": [
          {
            "text": "Oh,",
            "start": 2,
            "end": 2.5,
            "noteIndices": [4],
            "melisma": false,
            "confidence": 0.85,
            "textStart": 0,
            "textEnd": 3
          },
          {
            "text": "l'é",
            "start": 2.5,
            "end": 3.5,
            "noteIndices": [5, 6],
            "melisma": true,
            "confidence": 0.8,
            "textStart": 4,
            "textEnd": 7
          }
        ]
      }
    ]
  }
}
```

Le second exemple montre un **mélisme** : « l’é » est tenue sur deux notes consécutives
(`[5, 6]`), avec `melisma: true`. Les notes 3 et 4 ne sont pas référencées (silence ou note sans
syllabe) ; une note sans syllabe est autorisée et n’est jamais inventée.

### Erreurs fréquentes de `chart.json`

| Situation                                 | Chemin affiché                                   | Extrait du message français                                                       |
| ----------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------- |
| JSON mal formé                            | —                                                | `Le fichier de partition « … » n'est pas un JSON valide.`                         |
| `schemaVersion` absent                    | `schemaVersion`                                  | `version de schéma absente (attendu : 1).`                                        |
| `schemaVersion` différent                 | `schemaVersion`                                  | `version de schéma non prise en charge (reçu : 2 ; attendu : 1).`                 |
| Clé inconnue (ex. `tempo`)                | `chart`                                          | `clé inconnue : « tempo ».`                                                       |
| `notes` absent                            | `notes`                                          | `doit être un tableau de notes.`                                                  |
| Note avec `end <= start`                  | `notes[0].end`                                   | `la fin doit être strictement postérieure au début.`                              |
| Note au-delà de la durée                  | `notes[0].end`                                   | `la note se termine après la durée de la chanson (12.5 s).`                       |
| Notes non triées                          | `notes[1].start`                                 | `les notes cibles doivent être triées par temps de début croissant.`              |
| `midi` hors bornes ou décimal             | `notes[0].midi`                                  | `doit être compris entre 0 et 127.` / `doit être un entier MIDI.`                 |
| Paroles non triées                        | `lyrics[1].start`                                | `les lignes de paroles doivent être triées par temps de début croissant.`         |
| Mot avant sa ligne                        | `lyrics[0].words[0].start`                       | `le mot commence avant le début de sa ligne.`                                     |
| Mots non triés                            | `lyrics[0].words[1].start`                       | `les mots doivent être triés par heure de début croissante.`                      |
| `hz` nul ou négatif                       | `pitchCurve[0].hz`                               | `doit être strictement positif.`                                                  |
| Courbe F0 non triée                       | `pitchCurve[1].t`                                | `les points F0 doivent être triés par temps croissant.`                           |
| `confidence` de note hors `[0, 1]`        | `notes[0].confidence`                            | `doit être compris entre 0 et 1.`                                                 |
| `confidence` hors `[0, 1]`                | `pitchCurve[0].confidence`                       | `doit être compris entre 0 et 1.`                                                 |
| Alignement avec `version` différente      | `alignment.version`                              | `version d'alignement non prise en charge (reçu : 2 ; attendu : 1).`              |
| Note inexistante dans `noteIndices`       | `alignment.lines[0].syllables[0].noteIndices[0]` | `la note référencée n'existe pas (index 99 sur 7 notes).`                         |
| Mélisme non consécutif                    | `alignment.lines[0].syllables[0].noteIndices[1]` | `un mélisme doit référencer des notes consécutives.`                              |
| Mélisme incohérent                        | `alignment.lines[0].syllables[0].melisma`        | `indicateur de mélisme incohérent avec le nombre de notes référencées.`           |
| Chevauchement incompatible de syllabes    | `alignment.lines[0].syllables[1].start`          | `chevauchement de syllabes incompatible avec la syllabe précédente.`              |
| Bornes de texte incohérentes              | `alignment.lines[0].syllables[0].text`           | `le texte de la syllabe ne correspond pas à ses bornes textStart/textEnd.`        |
| `confidence` de syllabe manquante         | `alignment.lines[0].syllables[0].confidence`     | `doit être compris entre 0 et 1.`                                                 |
| Durée du chart > audio (+ 0,05 s tolérés) | —                                                | `La partition annonce une durée de … s alors que l'audio décodé ne dure que … s.` |

## Fichier LRC (paroles optionnelles à l’import)

Le LRC est analysé par `parseLrc`. Il peut être **standard** (une ligne horodatée par ligne) ou
**enrichi** (mots horodatés par balises `<mm:ss.xx>`).

### Horodatages de ligne

- Format : `[mm:ss]`, `[mm:ss.x]`, `[mm:ss.xx]` ou `[mm:ss.xxx]`. La fraction a 1 à 3 chiffres et
  est convertie en fraction décimale de seconde (`[00:01.5]` = 1,5 s).
- Minutes : 1 à 3 chiffres ; secondes : `00` à `59`.
- Le séparateur de fraction `.` est recommandé (deux-points accepté par le parseur).
- Une ligne peut porter **plusieurs horodatages** : `[00:10.00][00:25.50]Refrain` produit deux
  lignes au même texte, aux instants 10 s et 25,5 s. Les balises de mots éventuelles sont
  décalées pour chaque occurrence.
- Les lignes sont triées par instant croissant ; à égalité, l’ordre du fichier est conservé.
- Les lignes vides, les commentaires commençant par `#` ou `//` et les lignes horodatées sans
  texte sont ignorés. Les espaces multiples sont réduits.

### Métadonnées

Les tags se placent en tête de ligne, avant tout horodatage, et leur clé est insensible à la
casse :

- `[ti:Titre]` : titre (ignoré si vide) ;
- `[ar:Artiste]` : artiste (ignoré si vide) ;
- `[al:Album]` : album (ignoré si vide) ;
- `[offset:+250]` ou `[offset:-250]` : décalage global en **millisecondes entières signées**,
  ajouté à tous les temps (positif = paroles plus tard). Les temps résultants sont bornés à `0`
  minimum ;
- autres tags `[clé:valeur]` (par exemple `[by:…]`) : conservés dans `metadata.extra`.

### LRC standard — exemple

```lrc
[ti:Ma chanson]
[ar:Interprète imaginaire]
[al:Démonstration]
[offset:0]
[00:01.00]Première ligne
[00:04.50]Deuxième ligne
[00:10.00][00:25.50]Refrain répété
```

### LRC enrichi — exemple avec mots

```lrc
[ti:Ma chanson enrichie]
[offset:250]
[00:01.00]<00:01.00>Au <00:01.50>clair <00:02.00>de <00:02.50>la <00:03.00>lune
[00:04.00]<00:04.00>Mon <00:05.00>ami <00:06.00>Pierrot
```

Ici, `[offset:250]` décale les lignes et les mots de 0,25 s : « Au » commence à 1,25 s, « lune » à
3,25 s, etc. Le texte complet d’une ligne enrichie est reconstruit en joignant les mots par une
espace ; le texte placé avant la première balise est rattaché au début de la ligne.

### Erreurs fréquentes de LRC

Le parseur s’arrête à la première erreur et fournit le numéro de ligne (1-based) et l’extrait
fautif :

| Situation                                 | Message (préfixé par `Ligne N : `)                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Horodatage mal formé                      | `horodatage invalide (attendu [mm:ss.xx]) — extrait : « … »`                                         |
| Crochet `]` manquant                      | `crochet fermant manquant`                                                                           |
| Tag inconnu ou non reconnu                | `tag non reconnu`                                                                                    |
| `offset` non entier                       | `offset invalide (entier de millisecondes attendu)`                                                  |
| Texte sans horodatage                     | `horodatage manquant (attendu [mm:ss.xx])`                                                           |
| Métadonnée suivie de texte                | `texte sans horodatage`                                                                              |
| Métadonnée après horodatage               | `tag de métadonnée placé après un horodatage`                                                        |
| Métadonnée et paroles sur la même ligne   | `tag de métadonnée combiné à des paroles`                                                            |
| Balise de mot invalide                    | `horodatage de mot invalide (attendu <mm:ss.xx>)`                                                    |
| Balise de mot non fermée                  | `balise de mot non fermée`                                                                           |
| LRC dépassant la durée (+ 0,05 s tolérés) | `Le fichier LRC contient des paroles au-delà de la durée de la chanson (… s pour une durée de … s).` |
| LRC > 2 Mo                                | `Le fichier « … » dépasse la taille maximale autorisée de 2 Mo.`                                     |

## Fichier SRT (paroles optionnelles à l’import)

L’import de chanson accepte aussi un fichier **SRT** (`.srt`, 2 Mo maximum) à la place du LRC.
Le parseur `src/song/srt.ts` accepte les numéros de séquence optionnels, les horodatages
`HH:MM:SS,mmm` ou `HH:MM:SS.mmm`, les réglages après la flèche (ignorés), le texte multi-lignes
(joint par une espace), les entrées vides, le BOM/CRLF et un fichier sans saut de ligne final. Les
cues sont triés par début croissant (ordre du fichier conservé à égalité), les chevauchements sont
acceptés et chaque cue conserve sa fin (`end`) dans le modèle de paroles. Le texte est filtré
(texte et ponctuation uniquement) puis converti en LRC `[mm:ss.mmm] texte` pour le stockage ; un
SRT vide, sans cue exploitable, avec un horodatage invalide ou une fin antérieure au début lève une
erreur explicite.

```srt
1
00:00:01,250 --> 00:00:03,500 X1:100
<i>Première ligne</i> 😀 filtrée

2
00:00:04.000 --> 00:00:06.000
Deuxième ligne &amp; suite
```

### Filtrage des paroles (SRT, LRC et assistant)

Toutes les paroles importées ou collées passent par `src/song/lyricsFilter.ts` : entités HTML
décodées, balises de style `<i>`, `<font …>`, `{\an8}` retirées en conservant le texte, séquences
emoji complètes (ZWJ, skin tones, drapeaux, keycaps, sélecteurs de variation), pictogrammes et
symboles décoratifs/mathématiques/monétaires, contrôles et caractères invisibles supprimés. Sont
conservés les lettres Unicode (accents, ligatures, alphabets non latins), marques combinantes,
chiffres, ponctuation Unicode et espaces normaux ; les espaces multiples sont réduits et les
lignes devenues vides sont retirées. Les règles détaillées et les exemples sont documentés dans
[`docs/import-srt-filtrage.md`](import-srt-filtrage.md).

| Situation SRT                             | Message (préfixé par `Ligne N : ` si localisé)                   |
| ----------------------------------------- | ---------------------------------------------------------------- |
| Fichier vide                              | `Le fichier SRT est vide.`                                       |
| Aucun cue exploitable                     | `aucun cue exploitable : …`                                      |
| Horodatage mal formé                      | `horodatage invalide (attendu HH:MM:SS,mmm ou HH:MM:SS.mmm)`     |
| Fin antérieure ou égale au début          | `la fin du cue doit être strictement postérieure au début`       |
| SRT dépassant la durée (+ 0,05 s tolérés) | `Le fichier SRT contient des paroles au-delà de la durée …`      |
| SRT > 2 Mo                                | `Le fichier « … » dépasse la taille maximale autorisée de 2 Mo.` |

## Validation et tests

- `validateChart(input)` retourne `{ ok: true, value }` ou `{ ok: false, errors }` sans lever
  d’exception ; `assertValidChart(input)` lève `ChartValidationError` avec la liste des chemins.
- `parseLrc(text)` retourne `{ metadata, lines }` ou lève `LrcParseError` (ligne + extrait).
- `parseSrt(text)` retourne `{ lines }` (avec `end`, texte filtré) ou lève `SrtParseError`.
- `filterLyricsText`, `filterLyricsLines`, `parseSyncLines` et `exportSyncLrc` appliquent le
  filtrage texte/ponctuation décrit ci-dessus et dans [`docs/import-srt-filtrage.md`](import-srt-filtrage.md).
- À l’import, `parseChartFile`, `parseLrcFile`, `parseSrtFile` et `parseLyricsFile` ajoutent les
  contrôles de taille, de type, de durée par rapport à l’audio décodé (tolérance de 0,05 s) et des
  messages prêts à afficher.
- Les trois exemples JSON complets (minimal, enrichi et aligné), les exemples LRC et l’exemple SRT de ce document sont extraits et validés par
  [`src/song/chartFormatDocs.test.ts`](../src/song/chartFormatDocs.test.ts), afin que la
  documentation reste exécutable.
- Un exemple minimal téléchargeable est fourni dans
  [`public/exemple-chart.json`](../public/exemple-chart.json) et proposé par l’assistant d’import.
