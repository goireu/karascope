# Import SRT et filtrage des paroles

L’import accepte des sous-titres au format **SRT** à côté du **LRC**, et applique un filtrage
déterministe à toutes les paroles importées : **texte et ponctuation uniquement**. Depuis #79, ces
sous-titres sont **obligatoires** avec l’audio et servent aussi à générer et aligner la partition
dans le navigateur (voir [`docs/import-generation-locale.md`](import-generation-locale.md)).
Aucune requête réseau, aucune dépendance supplémentaire et aucune modification du format
`chart.json` ne sont nécessaires.

## 1. Import de paroles LRC ou SRT

Dans **Import** (`/import`), l’étape 2 exige un fichier de sous-titres `.lrc` ou `.srt`
(obligatoire, 2 Mo maximum) avant de lancer la génération automatique de la partition. Le
sélecteur de fichier expose
`accept=".lrc,.srt,text/plain,application/x-subrip,application/srt"`, avec libellés et aide en
français.

### Validation et détection

- **Taille** : 2 Mo maximum (`TEXT_TOO_LARGE`) ; au-delà, message français avec le nom du fichier.
- **Type** : extensions `.lrc` et `.srt` (prioritaires, quel que soit le type MIME fourni par le
  navigateur), types texte usuels (`text/plain`, `text/lrc`, `text/x-lrc`, `text/srt`, `text/x-srt`,
  `application/x-subrip`, `application/srt`, `application/x-srt`, `application/x-lrc`,
  `application/octet-stream`) ou type vide. Pour une autre extension, un type binaire (PDF, image,
  etc.) est refusé avec un message clair (`LYRICS_FORMAT`).
- **Détection la plus sûre** : l’extension `.lrc` ou `.srt` est prioritaire. Pour toute autre
  extension (par exemple `.txt`, `.lyrics` ou aucune extension) avec un type texte, le contenu est
  examiné : la présence d’un horodatage SRT `HH:MM:SS,mmm --> …` impose le parseur SRT, sinon un
  crochet LRC `[mm:ss.xx]` ou un tag `[clé:valeur]` impose le parseur LRC. Un contenu sans structure
  reconnue est refusé (`LYRICS_FORMAT`).
- **Durée** : comme pour le LRC, toutes les paroles (débuts, fins et mots horodatés) doivent tenir
  dans la durée de la chanson, avec une tolérance de **0,05 s**. Un dépassement produit
  `SRT_TOO_LONG` ou `LRC_TOO_LONG` avec les durées en clair.
- **Non-régression LRC** : `parseLrc` et `parseLrcFile` conservent leur comportement (métadonnées,
  offset, mots horodatés, erreurs localisées `Ligne N`). `parseLrcFile` et `parseLyricsFile`
  acceptent désormais aussi un `.srt` ; `parseSrtFile` force le parseur SRT.

### Format SRT accepté

Le parseur `src/song/srt.ts` (`parseSrt`) accepte :

- **numéros de séquence optionnels** avant l’horodatage ;
- horodatages **`HH:MM:SS,mmm`** et variante point **`HH:MM:SS.mmm`** (heures 1 à 3 chiffres,
  minutes et secondes `00` à `59`, fraction 1 à 3 chiffres) ;
- espaces libres autour de la flèche `-->`, et **lignes de réglage ignorées** après l’horodatage de
  fin (`X1:100 X2:200`, `align:start position:0%`, etc.) ;
- texte **multi-lignes** : les lignes nettoyées d’un cue sont jointes par une espace ;
- **entrées vides** et cues sans texte ignorés ;
- **BOM**, fins de ligne **CRLF/CR/LF**, fichier sans saut de ligne final ;
- **chevauchements** et cues hors ordre : les lignes sont triées par début croissant, à égalité
  l’ordre du fichier est conservé ;
- cues collés sans ligne vide (tolérance).

Chaque cue exploitable produit une `LyricsLine` avec `start`, `end` (fin conservée) et `text`
nettoyé. Pour la compatibilité avec le stockage et `parseLrc`, le texte est aussi sérialisé en LRC
`[mm:ss.mmm] texte` dans `lrcText` ; les lignes complètes (avec `end`) sont conservées dans
`lyricsLines` et prioritaires au chargement de la session.

Erreurs explicites (`SrtParseError` puis `SRT_INVALID` à l’import) sans plantage :

| Situation                              | Exemple de message                                       |
| -------------------------------------- | -------------------------------------------------------- |
| Fichier vide ou uniquement des espaces | `Le fichier SRT est vide.`                               |
| Aucun cue exploitable après nettoyage  | `aucun cue exploitable : …`                              |
| Horodatage mal formé                   | `Ligne 2 : horodatage invalide (attendu HH:MM:SS,mmm …)` |
| Fin antérieure ou égale au début       | `la fin du cue doit être strictement postérieure …`      |
| Numéro de séquence sans horodatage     | `horodatage SRT attendu après le numéro de séquence`     |
| Texte hors cue                         | `Ligne 1 : horodatage SRT attendu …`                     |

## 2. Filtrage des paroles — règles exactes

Le moteur pur `src/song/lyricsFilter.ts` expose `filterLyricsText`, `filterLyricsTextLines`,
`filterLyricsLines`, `decodeHtmlEntities` et `stripLyricsStyleTags`. Il est utilisé par SRT, LRC
(lignes et mots), la conversion SRT → LRC, le chargement de session et la génération de partition
(y compris les paroles intégrées à `chart.json`).

Pipeline, dans cet ordre :

1. **BOM de tête** retiré.
2. **Entités HTML usuelles décodées** avant filtrage : entités nommées courantes (`&amp;`,
   `&quot;`, `&apos;`, `&eacute;`, `&laquo;`, `&raquo;`, `&nbsp;`, `&hellip;`, etc.) et entités
   numériques décimales ou hexadécimales (`&#233;`, `&#x1F600;`). Une entité numérique invalide
   est retirée ; une entité nommée inconnue est conservée telle quelle.
3. **Balises de style retirées en conservant leur contenu textuel** :
   - balises HTML/SRT `<i>`, `</i>`, `<b>`, `<u>`, `<font color="…">`, etc. ;
   - `<br>` / `</br>` remplacés par une espace ;
   - balises ASS/LRC `{\an8}`, `{\pos(...)}`… ;
   - balises d’horodatage de mots LRC `<mm:ss.xx>` lors d’un filtrage direct (le parseur LRC
     enrichi les traite d’abord comme des horodatages).
4. **Séquences emoji retirées en entier** : pictogrammes étendus, séquences ZWJ (familles,
   métiers), modificateurs de peau, drapeaux (indicateurs régionaux), keycaps (`1️⃣`, `#️⃣`) dont
   le chiffre de base est retiré avec la séquence, sélecteurs de variation (U+FE00–FE0F,
   U+E0100–E01EF) et U+20E3. Les autres pictogrammes/dingbats et symboles décoratifs, monétaires
   ou mathématiques (catégories Unicode `S`) sont retirés par l’étape suivante.
5. **Caractères de format/invisibles retirés** (`\p{Cf}`) sans créer d’espace parasite : largeur
   nulle (ZWSP, ZWNJ, ZWJ), LRM/RLM, contrôles bidi, BOM interne, trait d’union conditionnel
   (soft hyphen), etc. Les caractères de contrôle sont éliminés par la liste blanche.
6. **Conservation uniquement de** :
   - lettres Unicode (`\p{L}`) : accents, ligatures (`œ`, `æ`), alphabets non latins (cyrillique,
     grec, arabe, hébreu, japonais, chinois, etc.) ;
   - marques combinantes (`\p{M}`) utiles aux accents et diacritiques ;
   - nombres Unicode (`\p{N}`) : chiffres utiles au texte ;
   - ponctuation Unicode (`\p{P}`) : apostrophes, tirets, points, virgules, `?`, `!`, guillemets,
     deux-points, points-virgules, parenthèses, slash, `&`, `@`, `#`, `%`, etc. ;
   - espace normale ASCII.
7. **Normalisation** : toutes les séparations Unicode (tabulations, espaces insécables, sauts de
   ligne) deviennent une espace normale, les espaces multiples sont réduits et les bords rognés.
   Une ligne devenue vide est supprimée ; un texte entièrement emoji ne produit donc aucune ligne
   ni résidu.

Points explicitement retirés : emojis et séquences emoji, symboles monétaires (`€`, `$`, `£`,
`¥`), symboles mathématiques (`+`, `=`, `<`, `>`, `×`, `÷`, `±`), symboles décoratifs (`★`, `♪`,
`©`, `®`, `™`), contrôles et caractères invisibles. Les lettres, chiffres et la ponctuation
légitime ne sont jamais supprimés.

## 3. Effets sur l’affichage, le stockage et l’export

- **LRC importé** : le texte source est conservé dans `lrcText` ; `parseLrc` filtre chaque ligne et
  chaque mot lors de l’analyse, donc l’aperçu, le résumé, la session et toute relecture sont
  filtrés. Les lignes devenues vides sont ignorées sans casser l’ordre ni les horodatages.
- **SRT importé** : conversion en LRC filtré pour `lrcText` et conservation des lignes complètes
  (dont `end`) dans `lyricsLines` (IndexedDB, sans changement de version de base).
- **Génération automatique** : les lignes filtrées alimentent `lyrics` et l’alignement syllabique
  de la partition générée dans le navigateur ; l’aperçu, le résumé et le stockage n’exposent jamais
  les emojis ni les balises retirées.
- **Session** : `loadSessionSong` utilise en priorité les lignes stockées filtrées `lyricsLines`,
  sinon le LRC analysé filtré, sinon les paroles de `chart.json` filtrées.
- **Accessibilité** : aide sous le champ de sous-titres, erreurs en `role="alert"` en français,
  aucun mouvement ajouté.

## 4. Tests

- `src/song/lyricsFilter.test.ts` : emojis simples/composés, drapeaux, skin tones, keycaps,
  variation selectors, balises et entités, accents/ligatures, alphabets non latins, ponctuation,
  chiffres, invisibles, espaces/lignes vides, lignes entièrement emoji, lignes typées horodatées.
- `src/song/srt.test.ts` : SRT standard, variantes de timestamps, BOM/CRLF, multi-lignes, réglages,
  entrées vides, chevauchements/ordre, conversion LRC relue par `parseLrc`, erreurs explicites.
- `src/song/lrc.test.ts` : non-régression LRC et filtrage des lignes et mots.
- `src/import/import.test.ts`, `src/import/autoChart.test.ts`,
  `src/app/pages/ImportPage.test.tsx`, `src/session/songLoader.test.ts` : validation, détection,
  persistance des fins SRT, rechargement session, génération alignée et erreurs.
- `e2e/import-srt.spec.ts` : parcours Chromium audio + SRT filtré puis génération jusqu’à la
  session, SRT invalide, non-régression LRC filtré et erreur d’extraction sans voix.

## 5. Limites connues

- Le `.lrc` source importé n’est pas réécrit dans le stockage ; le filtrage est appliqué à
  l’analyse, à l’affichage et à l’export.
- Les fins de cue SRT sont conservées dans le modèle et au rechargement, mais pas dans le format
  LRC standard lui-même (pas de champ de fin normalisé).
- Les symboles Unicode classés « symbole » (catégories `S`) ne sont pas considérés comme de la
  ponctuation et sont retirés ; les nombres Unicode (catégories `N`, y compris fractions) sont
  conservés.
