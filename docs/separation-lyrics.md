# Séparation voix/instrumental (#81) et paroles synchronisées (#82)

Ce guide décrit comment Karascope sépare la **partition** de la **lecture** quand des stems voix et
instrumental sont disponibles, et comment les paroles suivent la position réelle de l’audio en
session. Tout reste local-first : aucun réseau, aucun Python, aucun poids ni WebAssembly dans le
bundle web.

## 1. Modèle à deux flux

Chaque chanson importée peut porter jusqu’à trois blobs audio dans IndexedDB (base `karascope`,
version 3) :

| Flux                | Stockage                             | Rôle                                                                  |
| ------------------- | ------------------------------------ | --------------------------------------------------------------------- |
| `audio`             | `songFiles.audio` (obligatoire)      | Audio principal de lecture : instrumental fourni, sinon mix importé.  |
| `vocal` (optionnel) | `songFiles.vocal`                    | Stem voix isolé ; source PCM de la partition et des paroles alignées. |
| `instrumental`      | `songFiles.instrumental` (optionnel) | Stem instrumental distinct ; préféré au mix pour la lecture.          |

Le résumé d’une chanson (`SongSummary`) expose `hasVocal`, `vocalSize`, `hasInstrumental`,
`instrumentalSize` et `separation` (`status: 'separated' | 'fallback' | 'mix'`, `engine`,
`instrumentalSource`, `fallbackReason`). La migration v2 → v3 ne réécrit pas les chansons
existantes : les champs optionnels absents signifient « mix seul ».

### Ce que joue la session

`selectPlaybackAudio` (`src/session/songLoader.ts`) retourne `instrumental ?? audio`. Le
contrôleur charge **uniquement** ce flux dans le transport : le stem voix n’est **jamais** joué en
lecture normale. L’interface affiche le flux réellement utilisé (`session-playback-stream` :
« Lecture : instrumental », « Voix isolée, lecture instrumental » ou « Repli explicite : mix ») et,
en repli, la raison (`session-separation-fallback`).

### Parcours d’import

1. Déposer l’audio principal (mix ou instrumental) et les sous-titres LRC/SRT (toujours
   obligatoires).
2. À l’étape 2, déposer éventuellement le **stem voix isolé** et/ou un **stem instrumental
   distinct** (`#import-vocal`, `#import-instrumental`). Les deux sont décodés pour vérifier
   qu’ils sont lisibles.
3. Le statut de séparation (`import-separation-status`, repris dans `summary-separation`) est
   honnête et jamais « IA » :
   - stem voix fourni → **Séparation réelle** (`status: 'separated'`, `engine: 'imported'`) ;
   - sans stem voix → **Repli explicite sur le mix** (`status: 'fallback'`, `engine: 'mix'`) avec
     un message français expliquant qu’aucune séparation neuronale n’a été effectuée.
4. La partition est générée depuis le PCM du **stem voix** quand il est fourni (`vocalInfo`), sinon
   depuis l’audio principal. Les notes et l’alignement ne proviennent donc pas de l’accompagnement
   quand un stem voix existe.
5. À l’enregistrement, `audio` = stem instrumental distinct s’il est fourni, sinon l’audio
   principal ; `vocal` et `instrumental` sont stockés séparément. Les tailles cumulées (audio +
   stems) sont comptées dans la bibliothèque, la page Stockage et `measureStorageUsage`.

### Chemin réalisable hors navigateur : `tools/chart separate` (Demucs local optionnel)

Karascope n’embarque pas Demucs dans le navigateur. Pour obtenir de vrais stems avec un modèle
`htdemucs` (CPU, GPU CUDA ou MPS), installez Demucs hors application avec ses **poids locaux
explicites** (aucun téléchargement automatique), puis :

```bash
# 1. Séparer hors ligne (poids htdemucs déjà présents localement) :
python3 tools/chart/extract.py separate audio.wav \
  --out sortie \
  --separation demucs --model htdemucs \
  --weights poids/htdemucs.th --device auto

# Sortie : sortie/voice/<clé>-vocals.wav et sortie/voice/<clé>-instrumental.wav,
# manifest.json (section « import » : chemins voix/instrumental, moteur réel ou repli),
# cache par empreinte SHA-256 de l’audio ET des poids, journal.
# 2. Dans Karascope → Importer : audio = instrumental.wav, « Stem voix isolé » = vocals.wav,
#    sous-titres LRC/SRT, puis enregistrer. La session joue l’instrumental.
```

- `--separation demucs` exige la dépendance Demucs **et** un chemin `--weights` valide (fichier
  ou dossier contenant `htdemucs.th`) ; sinon erreur française explicite. `--separation auto`
  utilise Demucs seulement si les deux sont prêts, sinon **repli simulé marqué comme tel** dans
  le manifeste (`fallback: true`, `fallback_reason`). `none` joue l’audio source comme
  instrumental ; `provided` accepte `--stem`, `--instrumental-stem` (stem voix et instrumental
  fournis).
- L’instrumental est la somme des stems Demucs `drums + bass + other` (ou le stem `no_vocals`
  s’il est fourni) ; le stem voix est le stem `vocals`.
- Aucune requête réseau : les variables `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`,
  `DEMUCS_OFFLINE=1` et `TORCH_HOME` local sont imposées, et les poids explicites sont copiés
  dans `TORCH_HOME/hub/checkpoints/htdemucs.th`.
- Erreurs françaises dédiées : dépendance `demucs` absente, poids locaux introuvables, stem voix
  silencieux, audio illisible. Le runner Demucs est injectable (`DemucsRunner`) ; les tests le
  simulent sans poids ni GPU.

## 2. Paroles synchronisées sur la position réelle (#82)

`src/session/lyrics.ts` (`getLyricsView`) calcule la ligne, le mot et la syllabe alignée actifs à
partir de la position de lecture du transport (pas d’horloge indépendante) :

- **Bornes de fin** : une ligne avec `end` explicite (SRT, LRC enrichi) ou dernier mot horodaté
  n’est active que jusqu’à cette fin ; dans un silence entre deux lignes, aucune ligne n’est
  active et la suivante est affichée en aperçu. Un LRC simple sans fin reste actif jusqu’au début
  de la ligne suivante ; la dernière ligne sans fin reste active jusqu’à la fin du morceau
  (`implicitEnd: 'open'`, défaut) ou s’arrête à son dernier mot (`implicitEnd: 'strict'`).
- **Après la dernière ligne** : plus rien n’est actif (`afterLastLine: true`), l’interface affiche
  « Fin des paroles. ».
- **Mots et syllabes** : les mots horodatés LRC enrichi ont leur propre fenêtre (`activeWordIndex`,
  `activeWord`) ; un alignement syllabique (`alignment`) fournit la syllabe active
  (`activeSyllableIndex`, `activeSyllable`, mélisme) et les syllabes sont rendues avec leurs
  offsets de texte quand elles reconstituent exactement la ligne.
- **Synchronisation** : recherche (seek), pause/reprise, transposition, boucle A-B et fin de
  compte à rebours passent par le même `refresh` du contrôleur ; toute position s’affiche
  instantanément. La signature « coarse » inclut ligne, mot, syllabe, `active`,
  `beforeFirstLine`, `afterLastLine` : React n’est re-rendu qu’aux transitions, jamais à chaque
  trame.
- **Repères accessibles non colorés** : la ligne active porte `aria-current="true"`, un badge
  texte « Maintenant », un nom accessible, une bordure gauche épaissie, un soulignement et un
  point plein ; le mot/syllabe actif porte `aria-current`, un soulignement et un fond ; une barre
  de progression (variable CSS `--lyric-progress`) est mise à jour directement dans le DOM depuis
  `subscribeLive` sans re-render React.
- **Mouvement réduit et défilement contrôlé** : `scrollIntoView` utilise `behavior: 'auto'` quand
  `prefers-reduced-motion` est actif (ou option réduite de la session) et les transitions CSS de
  la barre sont désactivées dans ce cas. La zone des paroles défile verticalement dans une hauteur
  bornée, y compris sur mobile (vue compacte à une seule ligne).

### Limites et critères non vérifiés

- **Non vérifié dans cet environnement** : exécution réelle de Demucs `htdemucs` avec poids
  téléchargés par l’utilisateur, GPU CUDA/MPS réel, audio chanté réel sous droits et qualité
  perçue de la séparation ; les chemins Python réels sont couverts par des runners injectés et le
  mode `simulated` explicite.
- La sélection de stem dans l’import est manuelle (l’application ne lance pas Demucs) ; les
  formats MP3/OGG dépendent du décodage du navigateur.
- Les navigateurs autres que Chromium headless (Playwright) et les appareils physiques (lecteurs
  d’écran mobiles, VoiceOver/TalkBack) n’ont pas été testés ; l’accessibilité est vérifiée par
  attributs ARIA, classes et textes dans les tests DOM et Chromium.
- La progression par trame est visuelle (barre + `data-progress`) ; elle n’est pas annoncée à
  chaque trame aux lecteurs d’écran (pas de `aria-live` à haute fréquence).
