import type { LyricsLine } from '../../song/types';
import type { LyricsView } from '../../session/lyrics';
import { IconLyrics } from '../shell/icons';

export interface LyricsPanelProps {
  lyrics: readonly LyricsLine[];
  view: LyricsView;
  /** Vue compacte : une seule ligne de paroles, sans aperçu de la suivante. */
  compact?: boolean;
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
  return (
    <span className="session-lyrics__text">
      {line.words.map((word, index) => {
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
            {index < line.words!.length - 1 ? ' ' : ''}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Paroles synchronisées : ligne courante en grand, ligne suivante en aperçu.
 * Avant la première ligne, celle-ci n’apparaît qu’en aperçu (jamais comme courante).
 * Aucune transition ne masque le couloir ; le texte long revient à la ligne.
 */
export function LyricsPanel({ lyrics, view, compact = false }: LyricsPanelProps) {
  const hasLyrics = lyrics.length > 0;
  const current = view.current;
  const next = view.next;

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
        <div className="session-lyrics__lines" data-single-line={compact ? 'true' : 'false'}>
          {current ? (
            <div
              className="session-lyrics__current"
              data-testid="lyrics-current"
              data-line-index={view.currentIndex}
            >
              <span className="session-lyrics__badge">Maintenant</span>
              <p className="session-lyrics__line">
                <LineWords line={current} activeWordIndex={view.activeWordIndex} />
              </p>
            </div>
          ) : next ? (
            <div
              className="session-lyrics__next session-lyrics__next--preview"
              data-testid="lyrics-next"
              data-preview="true"
            >
              <span className="session-lyrics__badge">À venir</span>
              <p className="session-lyrics__line session-lyrics__line--next">{next.text}</p>
            </div>
          ) : null}

          {!compact && current && next ? (
            <div className="session-lyrics__next" data-testid="lyrics-next">
              <span className="session-lyrics__badge">Suivant</span>
              <p className="session-lyrics__line session-lyrics__line--next">{next.text}</p>
            </div>
          ) : null}

          {!current && !next ? (
            <p className="session-lyrics__empty" data-testid="lyrics-empty">
              Paroles indisponibles pour cette chanson. La session reste jouable.
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
