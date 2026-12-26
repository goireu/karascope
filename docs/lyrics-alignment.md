# Alignement syllabique des paroles sur les notes

Ce guide décrit la chaîne locale d’alignement des paroles de Karascope : découpage des lignes en
syllabes, corrélation déterministe avec les notes cibles, gestion des mélismes, exports et point
d’extension optionnel pour un modèle IA local. Tous les traitements Python vivent dans
`tools/chart/` et ne sont **jamais** embarqués dans l’application web (`dist/` reste sans Python,
sans modèle et sans poids).

## 1. Syllabisation multilingue déterministe

Le module pur
[`tools/chart/karascope_chart/syllabify.py`](../tools/chart/karascope_chart/syllabify.py)
découpe une ligne de paroles en syllabes sans dépendance externe. Il est réutilisable par la CLI,
l’aligneur et les rapports.

### Invariants et sortie

Pour une ligne `text`, `syllabify_text(text, language=...)` retourne des objets `Syllable`
(`text`, `start`, `end`, `wordIndex`) qui garantissent :

- aucun texte de syllabe vide et aucun espace à l’intérieur d’une syllabe ;
- `syllable.text == text[syllable.start:syllable.end]` : les offsets sont des indices de
  caractères Python dans la ligne d’origine ;
- les bornes sont ordonnées et ne se recouvrent pas ;
- la concaténation des textes des syllabes dans l’ordre restitue la ligne privée de ses espaces ;
- chaque caractère non blanc appartient à exactement une syllabe (aucune perte de texte, y compris
  ponctuation, chiffres, apostrophes et traits d’union) ;
- la sortie est strictement déterministe pour une même entrée et une même langue.

`language` accepte `auto`, `fr`, `en`, `es`, `it`, `ja`, `zh` et `ar`. En mode `auto`, un token
contenant des kana est traité en japonais, des idéogrammes Han en chinois, de l’arabe en arabe ; un
token latin suit les règles françaises par défaut ; les autres écritures ont un repli documenté.

### Règles françaises

- Voyelles simples et accentuées : `a à â ä e é è ê ë i î ï o ô ö u ù û ü y ÿ œ æ` (`ç` reste une
  consonne). Les majuscules sont traitées comme leurs minuscules.
- Groupes vocaliques reconnus comme une seule attaque/noyau : `au`, `eau`, `ou`, `où`, `oi`, `oî`,
  `ai`, `aî`, `ei`, `eî`, `eu`, `eû`, `ui`, `oui`, `œu`/`oeu`, `ay`, `oy`, `uy`.
- Une consonne unique entre deux noyaux passe à l’attaque suivante (`pe-tite`, `mai-son`,
  `oi-seau`). Un groupe de consonnes attesté (`bl`, `br`, `cl`, `cr`, `dr`, `fl`, `fr`, `gl`, `gr`,
  `pl`, `pr`, `tr`, `vr`, `ch`, `ph`, `th`, `gn`, `qu`, `gu`) est découpé avant lui (`bon-jour`) ;
  sinon la dernière consonne attaque la syllabe suivante (`bon-jour`, `ap-pelle`).
- Le `e` final muet est retiré raisonnablement lorsqu’il reste au moins un autre noyau et qu’il
  termine le mot (ponctuation finales ignorées) : `lune`, `portes`, `petite` → `pe-tite`,
  `écoles` → `é-coles`. Il est conservé dans les mots d’une seule syllabe (`de`, `le`) ou lorsqu’il
  fait partie d’un groupe vocalique.
- Élisions devant apostrophe (`'`, `’`, `ʼ`, `` ` ``, `´`) : les préfixes `l`, `d`, `j`, `n`, `m`,
  `t`, `s`, `c`, `qu` fusionnent avec la première syllabe du segment suivant quand celui-ci commence
  par une voyelle (ou un `h` muet devant voyelle) : `l'ami` → `l'a` + `mi`, `d'accord` → `d'ac` +
  `cord`, `qu'il` → `qu'il`, `l'homme` → `l'homme`. Les autres apostrophes restent attachées au
  segment précédent (`rock'n'roll` → `rock'`, `n'`, `roll`).
- Traits d’union (`-`, `‐`, `‑`, `‒`, `–`, `—`) : chaque segment est syllabisé séparément, le trait
  d’union reste attaché au segment précédent (`chante-t-il` → `chante-`, `t-`, `il`). Les traits en
  tête ou en queue sont conservés (`-a-`, `b` ; `a--`).
- Ponctuation attachée au même token : elle reste dans la syllabe (`Élise,` → `É`, `lise,`).
  Une ponctuation isolée par une espace forme une syllabe de repli non vide (`!`) qui n’est jamais
  inventée en note par l’aligneur. Une ligne sans aucun caractère alphabétique reste une seule
  syllabe de repli (`xyz`, `...`, `—`).

### Autres langues et repli

- **Anglais (`en`)** : voyelles `a e i o u y`, groupes `ee`, `ea`, `ai`, `ay`, `oo`, `ou`, `ow`,
  `oa`, `oi`, `oy`, `au`, `aw`, `ew`, `ie`, `ei`, `ue`, `ui`, `ey`, `eigh`, `ough`, `igh`, `air`,
  `ear`, avec `e` final muet raisonnable sauf terminaison syllabique `-le`/`-re` après consonne
  (`table` → `ta-ble`, `make` → `make`, `singing` → `sin-ging`).
- **Espagnol (`es`)** : voyelles `a e i o u á é í ó ú ü`, groupes `ue`, `ie`, `ia`, `ió`, `io`,
  `iu`, `ua`, `uo`, `ui`, `ei`, `ai`, `oy`, `uy`, `au`, `eu`, `oi` ; pas de `e` final muet
  (`canción de cuna` → `can-ción` + `de` + `cu-na`).
- **Italien (`it`)** : voyelles `a e i o u à è é ì ò ó ù`, groupes `ia`, `ie`, `io`, `iu`, `iù`,
  `uo`, `ua`, `ue`, `ui`, `ai`, `ei`, `oi`, `au`, `eu` ; consonnes géminées séparées (`bella` →
  `bel-la`, `piano` → `pia-no`, `più`).
- **Japonais (`ja`), chinois (`zh`), arabe (`ar`)** : repli par grappes « caractère de base +
  marques combinantes Unicode » ; une ponctuation interne reste rattachée à la grappe précédente.
  C’est un découpage de secours, pas une tokenisation linguistique complète.
- **Autres écritures** (cyrillique, grec, etc.) : repli en une syllabe par token, sans perte de
  texte, pour ne jamais planter ni inventer de découpage phonétique.

### Cas limites et erreurs

- `None` lève `ValueError` (« Le texte à syllabiser ne doit pas être nul. »), une chaîne vide ou
  uniquement composée d’espaces lève `ValueError` (« … ne doit pas être vide. »), un type non
  textuel lève `TypeError`, une langue inconnue lève `ValueError`.
- Les mots très courts (`a`, `y`, `t`), majuscules, chiffres (`123`, `R2D2`), lignes déjà filtrées
  par l’import (texte Unicode + ponctuation uniquement, sans emoji ni balise) sont acceptés.
- Les espaces ne produisent jamais de syllabe.

### Utilisation en CLI

Le module expose aussi une petite commande autonome :

```bash
PYTHONPATH=tools/chart python3 -m karascope_chart.syllabify --language fr "L'été où l'on chante"
# L'é | té | où | l'on | chante

PYTHONPATH=tools/chart python3 -m karascope_chart.syllabify --json "Au clair de la lune"
```

La sortie JSON contient `language` et `syllables[]` (`text`, `start`, `end`, `wordIndex`).

### Limites documentées

La syllabisation est **orthographique et heuristique** : elle ne réalise aucune reconnaissance
phonétique, ne gère pas les exceptions françaises (`monsieur`, `femme`, consonnes muettes internes,
liaisons), les diphtongues anglaises irrégulières, les langues non latines au-delà du repli par
grappes, ni les paroles déjà découpées en syllabes par tirets. Ces limites n’empêchent pas le
fonctionnement déterministe et réversible du découpage ; la qualité perçue sur de vrais
enregistrements chantés multilingues reste à valider humainement.

## 2. Alignement déterministe syllabes ↔ notes

Le module [`tools/chart/karascope_chart/align.py`](../tools/chart/karascope_chart/align.py)
implémente un programme dynamique ordonné, local et reproductible. Il ne réalise **aucune**
reconnaissance phonétique : il utilise les lignes horodatées et les notes cibles issues de
`tools/chart` (quantification de la F0).

### Entrées, fenêtres et tolérance

- **Paroles** : lignes `{start, end?, text}` issues de LRC ou SRT. Le SRT fournit un `end` explicite ;
  une ligne LRC sans `end` s’étend jusqu’au début de la ligne suivante, et la dernière jusqu’à la
  durée de la chanson.
- **Fenêtre effective** : `[max(0, start - tolérance), min(durée, end + tolérance)]`, avec
  `tolérance = 0,15 s` par défaut (`--alignment-tolerance-ms`, 0 à 1000 ms). La ligne alignée
  exportée porte cette fenêtre effective (`start`/`end`).
- **Appartenance d’une note** : une note est candidate pour une ligne si son **début** tombe dans
  la fenêtre effective, sans dépasser le début de la ligne suivante (bornage strict), si elle
  recouvre réellement la fenêtre, si sa confiance atteint `min_note_confidence` (0,05 par défaut)
  et si elle n’a pas déjà été attribuée à une ligne précédente. Une note hors fenêtre ou dans un
  silence n’est donc jamais attribuée abusivement.
- **Silences** : la quantification ne produit aucune note pendant un silence ; l’absence de note
  n’est jamais comblée par une note inventée.

### Programme dynamique et scores

Pour une ligne de `K` syllabes chantables et `M` notes candidates, l’état `(i, j)` signifie que les
`i` premières syllabes ont été traitées et que les `j` premières notes candidates ont été
consommées ou sautées. Les transitions sont :

| Transition            | Effet                                                      | Coût                         |
| --------------------- | ---------------------------------------------------------- | ---------------------------- |
| saut de note          | note sans syllabe / non retenue                            | `0,60` par note sautée       |
| syllabe vide          | `noteIndices: []`, texte conservé                          | `1,50` par syllabe sans note |
| bloc de `r ≥ 1` notes | une syllabe sur `r` notes consécutives ; `melisma = r > 1` | `0,45 × (r − 1) + 0,05 ×     | r − M/K | `   |

Le terme d’équilibre `|r − M/K|` répartit les notes de façon déterministe (par exemple 2 + 2 pour
deux syllabes et quatre notes) et le coût de saut plus élevé que le surcoût de mélisme privilégie
l’utilisation des notes disponibles. Les égalités sont résolues par l’ordre de parcours déterministe
(syllabes puis notes croissantes).

- **Mélismes** : un bloc de plusieurs notes ne peut franchir un trou entre notes supérieur à
  `max_melisma_gap_seconds` (`0,20 s` par défaut, `--alignment-max-melisma-gap-ms`). Un silence plus
  long sépare les groupes et empêche un mélisme de le traverser.
- **Notes répétées et transitions rapides** : chaque note garde son index propre, même à hauteur
  identique ; deux syllabes et deux notes répétées rapides reçoivent donc deux index distincts.
- **Note très courte partagée** : si une syllabe n’a pas de note et qu’une syllabe voisine utilise
  une seule note de durée `≤ short_note_share_seconds` (`0,25 s` par défaut,
  `--alignment-short-note-share-ms`), la note peut être partagée par des syllabes consécutives.
  Son intervalle est découpé en parts strictement ordonnées, la confiance est multipliée par `0,85`
  et `noteIndices` référence le même index (règle du modèle #73).
- **Syllabe sans note fiable** : conservée avec `noteIndices: []`, `melisma: false`,
  `confidence: 0`, et un intervalle dérivé de la fenêtre de ligne (répartition déterministe des
  créneaux restants, emprunt borné aux voisins si nécessaire). Une ligne sans note fiable est
  signalée dans les diagnostics/rapport sans faire échouer l’alignement.
- **Confiance** : pour une syllabe alignée,
  `confiance = moyenne(confiance des notes) × (0,7 + 0,3 × recouvrement) × facteur_partage`, bornée
  dans `[0, 1]` et arrondie à 4 décimales ; `recouvrement` est la part de l’intervalle de la
  syllabe couverte par ses notes. Une syllabe sans note a une confiance nulle.

### Sortie, déterminisme et cas limites

La sortie utilise le modèle #73 : `version: 1`, `engine: "deterministic-dp-v1"`,
`backend: "deterministic"`, `fallback: false`, `lines[]` avec `lyricIndex`, `text`, `start`, `end`,
`syllables[]` (`text`, `start`, `end`, `noteIndices`, `melisma`, `confidence`, `textStart`,
`textEnd`), et éventuellement `fallbackReason` en cas de repli (#76). Les index de notes référencés
restent croissants et uniques entre syllabes, hors partage documenté d’une note courte.

- Entrées sans paroles : `lines: []` ; notes non attribuées listées dans les diagnostics.
- Entrées sans notes : lignes et syllabes conservées avec `noteIndices: []`.
- Durée nulle ou invalide : aucun alignement temporel (`lines: []`) et avertissement clair, sans
  exception.
- Horodatage de ligne absent, hors durée ou texte vide : ligne ignorée avec avertissement.
- Mêmes entrées + mêmes options ⇒ sortie strictement identique (horodatages, index et confiances).

### Options CLI et intégration `auto-chart`

```bash
python3 tools/chart/extract.py auto-chart audio.wav --out sortie \
  --lyrics paroles.srt --language fr \
  --alignment-tolerance-ms 150 \
  --alignment-max-melisma-gap-ms 200 \
  --alignment-short-note-share-ms 250 \
  --alignment-min-note-confidence 0.05
```

- `--lyrics paroles.lrc|paroles.srt` : active la lecture des paroles (détection par extension ou
  présence de `-->`), filtre le texte (texte + ponctuation uniquement) et alimente `lyrics`.
- `--alignment` (défaut avec `--lyrics`) active l’alignement ; `--no-alignment` conserve
  uniquement `lyrics` dans `chart.json`.
- `--language auto|fr|en|es|it|ja|zh|ar` choisit les règles de syllabisation.
- `--alignment-tolerance-ms`, `--alignment-max-melisma-gap-ms`,
  `--alignment-short-note-share-ms`, `--alignment-min-note-confidence` règlent les seuils ; ils
  sont validés avant tout traitement (code 2, message français).
- La progression reste `[1/4]` à `[4/4]` : l’alignement est produit dans l’étape 4 (export).
  `chart.json` embarque `alignment` ; `summary.json`, `manifest.json` et `report.md` reçoivent un
  résumé (lignes, syllabes, mélismes, notes attribuées/non attribuées, avertissements, moteur,
  backend, repli) et un tableau lisible par ligne.

### Limites documentées

- Sans modèle optionnel (#76), l’alignement repose sur l’ordre et le temps : il ne reconnaît pas
  les phonèmes ni les voyelles chantées, ne détecte pas un mélisme non marqué par le nombre de
  notes, et ne corrige pas une erreur de quantification ou une note parasite.
- La répartition des mélismes entre plusieurs syllabes suit la règle d’équilibre déterministe et
  peut nécessiter une relecture humaine pour des phrasés ambigus (par exemple deux syllabes pour
  trois notes).
- Les vrais enregistrements chantés, la qualité perçue des frontières de syllabes et les langues
  autres que les règles orthographiques décrites restent à valider humainement ; aucun GPU ni
  aucun réseau n’est utilisé.

## 3. Backend IA local optionnel et repli (#76)

Par défaut, seul l’aligneur déterministe est utilisé. Un point d’extension optionnel permet
d’appeler un modèle IA local **installé séparément**, sans jamais l’embarquer ni télécharger quoi que
ce soit. Le contrat complet, les erreurs, la sélection et l’étude comparative des approches
candidates (MFA, WhisperX, TorchAudio/MMS, aeneas, ONNX local) sont documentés dans
[`docs/alignment-backends.md`](alignment-backends.md).

```bash
# Backend par défaut : déterministe
python3 tools/chart/extract.py auto-chart audio.wav --out sortie --lyrics paroles.lrc

# Backend IA local optionnel : chemin de modèle explicite, hors ligne imposé
python3 tools/chart/extract.py auto-chart audio.wav --out sortie --lyrics paroles.srt \
  --alignment-backend local-ai --alignment-model /chemin/vers/modele-local \
  --alignment-device cpu
```

- `--alignment-backend deterministic|local-ai`, `--alignment-model <chemin>` et
  `--alignment-device auto|cpu|gpu|mps` sont validés ; `--alignment-model` exige `local-ai`.
- Si le backend local est demandé mais indisponible (modèle absent, runtime non installé, device
  GPU/MPS indisponible) ou si sa sortie est malformée, Karascope **retombe automatiquement** sur
  `deterministic-dp-v1` avec `fallback: true` et `fallbackReason` dans `chart.json`,
  `summary.json`, `manifest.json`, les journaux et le rapport. En repli, le moteur affiché est
  explicitement déterministe, jamais « IA ».
- Aucune requête réseau, aucun envoi de voix/paroles, aucun poids dans le dépôt ou `dist/`, aucun
  `onnxruntime-web`. Le faux backend de test couvre succès, sortie malformée, modèle absent, erreur
  de périphérique et repli.
