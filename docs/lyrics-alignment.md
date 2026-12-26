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
