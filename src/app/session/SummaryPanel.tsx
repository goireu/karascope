import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { midiToPitch } from '../../audio/pitchPostprocess';
import type { SessionController } from '../../session/controller';
import type { PitchRange } from '../../session/laneGeometry';
import type { ScoreTracePoint, SongScoreSummary } from '../../session/scoring';
import type { TargetNote } from '../../song/types';
import { Button, buttonClassName } from '../../ui';
import { formatTime } from './format';

export interface SummaryPanelProps {
  controller: SessionController;
  summary: SongScoreSummary;
  notes: readonly TargetNote[];
}

const PREVIEW_WIDTH = 640;
const PREVIEW_HEIGHT = 200;
const PAD_LEFT = 40;
const PAD_RIGHT = 16;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;
const MAX_PREVIEW_POINTS = 140;

function downsample(points: readonly ScoreTracePoint[], maxPoints: number): ScoreTracePoint[] {
  if (points.length <= maxPoints) return [...points];
  const result: ScoreTracePoint[] = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let index = 0; index < maxPoints; index += 1) {
    const point = points[Math.round(index * step)];
    if (point) result.push(point);
  }
  return result;
}

function previewRange(notes: readonly TargetNote[], trace: readonly ScoreTracePoint[]): PitchRange {
  const midis = [
    ...notes.map((note) => note.midi).filter((midi) => Number.isFinite(midi)),
    ...trace.map((point) => point.midi).filter((midi) => Number.isFinite(midi)),
  ];
  if (midis.length === 0) return { minMidi: 60, maxMidi: 72 };
  const lowest = Math.min(...midis) - 1.5;
  const highest = Math.max(...midis) + 1.5;
  const minMidi = Math.max(0, Math.min(126, lowest));
  const maxMidi = Math.min(127, Math.max(minMidi + 1, highest));
  return { minMidi, maxMidi };
}

function SummaryPreview({
  summary,
  notes,
  duration,
}: {
  summary: SongScoreSummary;
  notes: readonly TargetNote[];
  duration: number;
}) {
  const trace = useMemo(() => downsample(summary.traceSummary, MAX_PREVIEW_POINTS), [summary]);
  const range = previewRange(notes, trace);
  const maxTime = Math.max(
    1,
    duration,
    summary.durationSeconds,
    ...notes.map((note) => note.end),
    ...trace.map((point) => point.timeSeconds),
  );
  const plotWidth = PREVIEW_WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotHeight = PREVIEW_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const xFor = (time: number): number => PAD_LEFT + (Math.max(0, time) / maxTime) * plotWidth;
  const yFor = (midi: number): number =>
    PAD_TOP +
    (1 -
      (Math.max(range.minMidi, Math.min(range.maxMidi, midi)) - range.minMidi) /
        (range.maxMidi - range.minMidi)) *
      plotHeight;

  const tickRatios = [0, 0.25, 0.5, 0.75, 1];
  const justCount = trace.filter((point) => point.just === true).length;
  const incorrectCount = trace.filter((point) => point.just === false).length;
  const neutralCount = trace.filter((point) => point.just === null).length;
  const ariaLabel = `Aperçu de la chanson : ${notes.length} note(s) cible et ${trace.length} point(s) de voix résumée (${justCount} juste(s), ${incorrectCount} hors tolérance).`;

  return (
    <div className="summary-preview">
      <svg
        className="summary-preview__svg"
        data-testid="summary-preview"
        viewBox={`0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}`}
        role="img"
        aria-label={ariaLabel}
        data-note-count={notes.length}
        data-trace-points={trace.length}
        data-just-points={justCount}
        data-incorrect-points={incorrectCount}
      >
        <rect
          x={PAD_LEFT}
          y={PAD_TOP}
          width={plotWidth}
          height={plotHeight}
          rx={8}
          className="summary-preview__background"
        />
        {tickRatios.map((ratio) => {
          const x = PAD_LEFT + ratio * plotWidth;
          const label = formatTime(ratio * maxTime);
          return (
            <g key={ratio}>
              <line
                x1={x}
                x2={x}
                y1={PAD_TOP}
                y2={PAD_TOP + plotHeight}
                className="summary-preview__grid"
              />
              <text
                x={x}
                y={PREVIEW_HEIGHT - 8}
                textAnchor={ratio === 0 ? 'start' : ratio === 1 ? 'end' : 'middle'}
                className="summary-preview__axis-label"
              >
                {label}
              </text>
            </g>
          );
        })}
        {notes.map((note, index) => {
          const x = xFor(note.start);
          const width = Math.max(3, xFor(note.end) - x);
          const y = yFor(note.midi) - 6;
          const pitch = midiToPitch(note.midi);
          return (
            <rect
              key={`${note.start}-${note.midi}-${index}`}
              x={x}
              y={y}
              width={width}
              height={12}
              rx={3}
              className="summary-preview__note"
              data-shape="target-note"
              data-midi={note.midi}
            >
              <title>{`${pitch?.label ?? `MIDI ${note.midi}`} à ${formatTime(note.start)}`}</title>
            </rect>
          );
        })}
        {trace.map((point, index) => {
          const x = xFor(point.timeSeconds);
          const y = yFor(point.midi);
          if (point.just === true) {
            return (
              <circle
                key={`${point.timeSeconds}-${index}`}
                cx={x}
                cy={y}
                r={2.6}
                className="summary-preview__trace summary-preview__trace--just"
                data-shape="voice-just"
              />
            );
          }
          if (point.just === false) {
            return (
              <g
                key={`${point.timeSeconds}-${index}`}
                className="summary-preview__trace summary-preview__trace--wrong"
                data-shape="voice-wrong"
              >
                <path
                  d={`M ${x - 3} ${y - 3} L ${x + 3} ${y + 3} M ${x + 3} ${y - 3} L ${x - 3} ${y + 3}`}
                />
              </g>
            );
          }
          return (
            <rect
              key={`${point.timeSeconds}-${index}`}
              x={x - 2}
              y={y - 2}
              width={4}
              height={4}
              className="summary-preview__trace summary-preview__trace--neutral"
              data-shape="voice-neutral"
            />
          );
        })}
        {trace.length === 0 ? (
          <text
            x={PAD_LEFT + plotWidth / 2}
            y={PAD_TOP + plotHeight / 2}
            textAnchor="middle"
            className="summary-preview__empty"
            data-testid="summary-preview-empty"
          >
            Aucune trace de voix fiable
          </text>
        ) : null}
      </svg>
      <ul className="summary-preview__legend" aria-label="Légende de l’aperçu">
        <li>
          <span className="summary-legend-shape summary-legend-shape--note" aria-hidden="true" />
          Notes cibles (barres)
        </li>
        <li>
          <span className="summary-legend-shape summary-legend-shape--just" aria-hidden="true" />
          Voix juste (rond plein, {justCount})
        </li>
        <li>
          <span className="summary-legend-shape summary-legend-shape--wrong" aria-hidden="true">
            ×
          </span>
          Voix hors tolérance (croix, {incorrectCount})
        </li>
        <li>
          <span className="summary-legend-shape summary-legend-shape--neutral" aria-hidden="true" />
          Hors cible (carré, {neutralCount})
        </li>
      </ul>
    </div>
  );
}

/** Écran de bilan local affiché à la fin de la chanson (#60). */
export function SummaryPanel({ controller, summary, notes }: SummaryPanelProps) {
  const hasVoice = summary.hasReliableVoice;
  const duration =
    summary.durationSeconds > 0 ? summary.durationSeconds : (notes.at(-1)?.end ?? 0) || 1;
  const hardPassages = summary.hardPassages.slice(0, 3);

  return (
    <section
      className="panel summary-panel"
      aria-labelledby="summary-title"
      data-testid="song-summary"
      data-has-voice={hasVoice ? 'true' : 'false'}
    >
      <div className="panel__header">
        <div>
          <p className="eyebrow">Bilan local</p>
          <h2 id="summary-title">Résumé de fin de chanson</h2>
        </div>
        <span className="pill" data-testid="summary-voice-pill">
          {hasVoice ? 'Voix fiable détectée' : 'Sans voix fiable'}
        </span>
      </div>

      {!hasVoice ? (
        <div className="callout callout--warning" role="status" data-testid="summary-no-voice">
          <p>
            <strong>Aucune voix fiable n’a été détectée pendant cette chanson.</strong> Le score, le
            temps juste et la meilleure série ne sont pas affichés pour éviter un bilan trompeur.
            Vérifiez le micro et la sensibilité dans les <Link to="/reglages">Réglages</Link>, puis
            rejouez la chanson.
          </p>
        </div>
      ) : null}

      <dl className="summary-stats">
        <div>
          <dt>Score</dt>
          <dd data-testid="summary-score">{hasVoice ? `${summary.score} %` : '—'}</dd>
        </div>
        <div>
          <dt>Temps juste</dt>
          <dd data-testid="summary-just-time">{hasVoice ? `${summary.percentJustTime} %` : '—'}</dd>
        </div>
        <div>
          <dt>Meilleure série</dt>
          <dd data-testid="summary-best-combo">{hasVoice ? String(summary.bestCombo) : '—'}</dd>
        </div>
        <div>
          <dt>Notes manquées</dt>
          <dd data-testid="summary-missed-notes">{hasVoice ? String(summary.missedNotes) : '—'}</dd>
        </div>
      </dl>

      <div className="summary-grid">
        <div className="summary-hard">
          <h3>Passages à retravailler</h3>
          {!hasVoice ? (
            <p className="panel__hint" data-testid="summary-hard-empty">
              Aucun passage difficile calculable sans voix fiable.
            </p>
          ) : hardPassages.length > 0 ? (
            <ol className="summary-hard__list" data-testid="summary-hard-passages">
              {hardPassages.map((passage) => (
                <li key={passage.phraseIndex} data-testid="summary-hard-passage">
                  <span className="summary-hard__position">{passage.positionLabel}</span>
                  <span>{passage.label}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="panel__hint" data-testid="summary-hard-empty">
              Aucun passage sous le seuil de 70 % : beau parcours !
            </p>
          )}
          <p className="panel__hint">
            Un passage difficile est une phrase ou fenêtre sous 70 % de justesse, avec au moins deux
            trames de voix fiable ; seuls les trois plus difficiles sont listés.
          </p>
        </div>

        <div className="summary-preview-wrap">
          <h3>Aperçu des notes et de la voix</h3>
          <SummaryPreview summary={summary} notes={notes} duration={duration} />
          <p className="panel__hint">
            Les notes et la trace résumée utilisent des formes distinctes (barres, ronds, croix,
            carrés) pour rester lisibles sans la couleur.
          </p>
        </div>
      </div>

      <div className="summary-actions">
        <Button onClick={() => void controller.replay()} data-testid="summary-replay">
          Rejouer
        </Button>
        <Link
          to="/"
          className={buttonClassName('secondary')}
          data-testid="summary-home"
          onClick={() => {
            void controller.dispose();
          }}
        >
          Retour à l’accueil
        </Link>
      </div>
    </section>
  );
}
