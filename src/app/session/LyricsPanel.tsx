import { useEffect, useRef } from 'react';
import type { Alignment, AlignmentLine, LyricsLine, LyricWord } from '../../song/types';
import type { LyricsView } from '../../session/lyrics';
import type { SessionController, SessionSnapshot } from '../../session/controller';
import { IconLyrics } from '../shell/icons';

export interface LyricsPanelProps {
  lyrics: readonly LyricsLine[];
  view: LyricsView;
  /** Vue compacte : une seule ligne de paroles, sans aperçu de la suivante. */
  compact?: boolean;
  /** Alignement syllabique optionnel (syllabes actives et progression). */
  alignment?: Alignment;
  /**
   * Contrôleur optionnel : permet de mettre à jour la progression du mot ou de
   * la syllabe active à chaque trame sans re-render React (#82).
   */
  controller?: Pick<SessionController, 'subscribeLive' | 'getLiveSnapshot'>;
  /** Mouvement réduit : désactive le défilement animé de la ligne active. */
  reducedMotion?: boolean;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function progressFor(snapshot: SessionSnapshot): number | null {
  const { lyricsView, position } = snapshot;
  if (!lyricsView.active) return null;
  const syllable = lyricsView.activeSyllable;
  if (syllable && syllable.end > syllable.start) {
    return clamp01((position - syllable.start) / (syllable.end - syllable.start));
  }
  const word = lyricsView.activeWord;
  if (word && word.end > word.start) {
    return clamp01((position - word.start) / (word.end - word.start));
  }
  return null;
}

function alignmentFor(
  alignment: Alignment | undefined,
  lyricIndex: number | null,
): AlignmentLine | null {
  if (!alignment || lyricIndex === null || lyricIndex < 0) return null;
  return alignment.lines.find((line) => line.lyricIndex === lyricIndex) ?? null;
}

function LineWithAlignment({
  line,
  alignmentLine,
  activeSyllableIndex,
}: {
  line: LyricsLine;
  alignmentLine: AlignmentLine;
  activeSyllableIndex: number | null;
}) {
  // Les syllabes alignées portent des offsets dans le texte ; on ne les rend
  // que si elles reconstituent exactement la ligne (sinon repli sur le texte).
  const syllables = alignmentLine.syllables;
  const canRender =
    syllables.length > 0 &&
    syllables.every((s) => s.textEnd !== undefined && s.textStart !== undefined);
  if (!canRender) {
    return <span className="session-lyrics__text">{line.text}</span>;
  }
  const parts: Array<{ text: string; index: number | null }> = [];
  let cursor = 0;
  let valid = true;
  for (let index = 0; index < syllables.length; index += 1) {
    const syllable = syllables[index]!;
    const start = syllable.textStart!;
    const end = syllable.textEnd!;
    if (start < cursor || end < start || line.text.slice(start, end) !== syllable.text) {
      valid = false;
      break;
    }
    if (start > cursor) parts.push({ text: line.text.slice(cursor, start), index: null });
    parts.push({ text: syllable.text, index });
    cursor = end;
  }
  if (!valid) {
    return <span className="session-lyrics__text">{line.text}</span>;
  }
  if (cursor < line.text.length) parts.push({ text: line.text.slice(cursor), index: null });
  return (
    <span className="session-lyrics__text session-lyrics__text--syllables">
      {parts.map((part, partIndex) => {
        if (part.index === null) {
          return <span key={`gap-${partIndex}`}>{part.text}</span>;
        }
        const active = part.index === activeSyllableIndex;
        return (
          <span
            key={`syllable-${part.index}-${partIndex}`}
            className={[
              'session-lyrics__syllable',
              active ? 'session-lyrics__syllable--active' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-testid="lyrics-syllable"
            data-active={active ? 'true' : 'false'}
            data-melisma={alignmentLine.syllables[part.index]?.melisma ? 'true' : 'false'}
            aria-current={active ? 'true' : undefined}
          >
            {part.text}
          </span>
        );
      })}
    </span>
  );
}

function LineWords({
  line,
  activeWordIndex,
}: {
  line: LyricsLine;
  activeWordIndex: number | null;
}) {
  if (!line.words || line.words.length === 0) {
    return <span className="session-lyrics__text">{line.text}</span>;
  }
  const words: LyricWord[] = line.words;
  return (
    <span className="session-lyrics__text">
      {words.map((word, index) => {
        const active = index === activeWordIndex;
        return (
          <span key={`${word.start}-${index}`}>
            <span
              className={['session-lyrics__word', active ? 'session-lyrics__word--active' : '']
                .filter(Boolean)
                .join(' ')}
              data-testid="lyrics-word"
              data-active={active ? 'true' : 'false'}
              aria-current={active ? 'true' : undefined}
            >
              {word.text}
            </span>
            {index < words.length - 1 ? ' ' : ''}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Paroles synchronisées : ligne courante en grand, ligne suivante en aperçu.
 * Avant la première ligne, celle-ci n’apparaît qu’en aperçu (jamais comme courante).
 * La ligne active est repérable sans la couleur (badge « Maintenant », bordure,
 * gras, `aria-current`), et sa progression (mot ou syllabe alignée) est mise à
 * jour à chaque trame sans ré-render React.
 */
export function LyricsPanel({
  lyrics,
  view,
  compact = false,
  alignment,
  controller,
  reducedMotion = false,
}: LyricsPanelProps) {
  const hasLyrics = lyrics.length > 0;
  const current = view.current;
  const next = view.next;
  const currentRef = useRef<HTMLDivElement | null>(null);

  // Progression mot/syllabe : écriture directe d'une variable CSS sur la ligne
  // active à chaque trame, sans passer par l'état React (pas de re-render).
  useEffect(() => {
    if (!controller) return;
    const currentElement = currentRef.current;
    if (!currentElement) return;
    const update = () => {
      const snapshot = controller.getLiveSnapshot();
      const progress = progressFor(snapshot);
      if (progress === null) {
        currentElement.style.removeProperty('--lyric-progress');
        delete currentElement.dataset.progress;
        return;
      }
      currentElement.style.setProperty('--lyric-progress', progress.toFixed(4));
      currentElement.dataset.progress = progress.toFixed(4);
    };
    update();
    return controller.subscribeLive(update);
  }, [controller, view.currentIndex, view.activeSyllableIndex]);

  // Défilement contrôlé : on amène la ligne active dans la zone visible à chaque
  // changement de ligne (jamais animé si l'utilisateur préfère réduire les mouvements).
  useEffect(() => {
    const element = currentRef.current;
    if (!element || typeof element.scrollIntoView !== 'function') return;
    element.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, [view.currentIndex, reducedMotion]);

  const currentAlignment = alignmentFor(alignment, view.currentIndex);

  return (
    <section className="session-lyrics" aria-labelledby="session-lyrics-title">
      <div className="panel__header">
        <div>
          <p className="eyebrow">Paroles</p>
          <h2 id="session-lyrics-title">Texte synchronisé</h2>
        </div>
        <IconLyrics size={22} />
      </div>

      {!hasLyrics ? (
        <p className="session-lyrics__empty" data-testid="lyrics-empty">
          Paroles indisponibles pour cette chanson. La session reste jouable.
        </p>
      ) : (
        <div
          className="session-lyrics__lines"
          data-single-line={compact ? 'true' : 'false'}
          data-lyrics-state={current ? 'current' : view.afterLastLine ? 'finished' : 'preview'}
        >
          {current ? (
            <div
              ref={currentRef}
              className="session-lyrics__current"
              data-testid="lyrics-current"
              data-line-index={view.currentIndex}
              data-lyric-state="current"
              data-has-syllables={currentAlignment ? 'true' : 'false'}
              aria-current="true"
              style={
                {
                  '--lyric-progress': '0',
                } as React.CSSProperties
              }
            >
              <span className="session-lyrics__badge">
                Maintenant
                <span className="session-lyrics__badge-marker" aria-hidden="true" />
              </span>
              <p className="session-lyrics__line">
                {currentAlignment ? (
                  <LineWithAlignment
                    line={current}
                    alignmentLine={currentAlignment}
                    activeSyllableIndex={view.activeSyllableIndex}
                  />
                ) : (
                  <LineWords line={current} activeWordIndex={view.activeWordIndex} />
                )}
              </p>
              <span className="session-lyrics__progress" aria-hidden="true">
                <span className="session-lyrics__progress-fill" />
              </span>
            </div>
          ) : next ? (
            <div
              className="session-lyrics__next session-lyrics__next--preview"
              data-testid="lyrics-next"
              data-preview="true"
              data-lyric-state="preview"
            >
              <span className="session-lyrics__badge">À venir</span>
              <p className="session-lyrics__line session-lyrics__line--next">{next.text}</p>
            </div>
          ) : null}

          {!compact && current && next ? (
            <div className="session-lyrics__next" data-testid="lyrics-next" data-lyric-state="next">
              <span className="session-lyrics__badge">Suivant</span>
              <p className="session-lyrics__line session-lyrics__line--next">{next.text}</p>
            </div>
          ) : null}

          {!current && !next ? (
            <p className="session-lyrics__empty" data-testid="lyrics-empty">
              {view.afterLastLine
                ? 'Fin des paroles.'
                : 'Paroles indisponibles pour cette chanson. La session reste jouable.'}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
