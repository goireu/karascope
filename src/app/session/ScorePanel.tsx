import { useEffect, useRef } from 'react';
import type { SessionController } from '../../session/controller';
import type { ScoreDisplay, ScoringFrameOutcome } from '../../session/scoring';

export interface ScorePanelProps {
  controller: SessionController;
}

const OUTCOME_META: Record<ScoringFrameOutcome, { icon: string; label: string }> = {
  'no-target': { icon: '…', label: 'Hors note' },
  'missed-voice': { icon: '○', label: 'Sans voix' },
  correct: { icon: '✓', label: 'Juste' },
  incorrect: { icon: '✕', label: 'Faux' },
  unscored: { icon: '–', label: 'Non compté' },
};

/**
 * Affichage du score et du combo (#59).
 * Les mises à jour arrivent par le flux live du contrôleur et sont écrites
 * directement dans le DOM : aucun état React n’est modifié par frame.
 */
export function ScorePanel({ controller }: ScorePanelProps) {
  const rootRef = useRef<HTMLElement>(null);
  const scoreRef = useRef<HTMLElement>(null);
  const phraseRef = useRef<HTMLParagraphElement>(null);
  const comboRef = useRef<HTMLElement>(null);
  const bestRef = useRef<HTMLElement>(null);
  const outcomeRef = useRef<HTMLSpanElement>(null);
  const voiceRef = useRef<HTMLParagraphElement>(null);
  const lastRendered = useRef('');

  useEffect(() => {
    const apply = (display: ScoreDisplay): void => {
      const root = rootRef.current;
      if (!root) return;
      const outcome = OUTCOME_META[display.outcome];
      const hasScore = display.targetFrames > 0;
      const signature = [
        display.score,
        display.targetFrames,
        display.percentJustTime,
        display.combo,
        display.bestCombo,
        display.currentPhraseScore,
        display.phraseIndex,
        display.outcome,
        display.hasReliableVoice,
        display.missedNotes,
      ].join('|');
      if (signature === lastRendered.current) return;
      lastRendered.current = signature;

      if (scoreRef.current) {
        scoreRef.current.textContent = hasScore ? `${display.score} %` : '—';
      }
      if (phraseRef.current) {
        phraseRef.current.textContent =
          display.currentPhraseScore !== null && display.phraseIndex >= 0
            ? `Phrase ${display.phraseIndex + 1} : ${display.currentPhraseScore} %`
            : '—';
      }
      if (comboRef.current) {
        comboRef.current.textContent = display.combo > 0 ? `▲ Série ${display.combo}` : '– Série 0';
      }
      if (bestRef.current) {
        bestRef.current.textContent = String(display.bestCombo);
      }
      if (outcomeRef.current) {
        outcomeRef.current.textContent = `${outcome.icon} ${outcome.label}`;
      }
      if (voiceRef.current) {
        voiceRef.current.textContent = display.hasReliableVoice
          ? display.missedNotes > 0
            ? `Voix fiable détectée · ${display.missedNotes} note(s) manquée(s).`
            : 'Voix fiable détectée.'
          : 'Aucune voix fiable pour l’instant : le score reste neutre.';
      }
      root.dataset.score = hasScore ? String(display.score) : '';
      root.dataset.targetFrames = String(display.targetFrames);
      root.dataset.combo = String(display.combo);
      root.dataset.bestCombo = String(display.bestCombo);
      root.dataset.outcome = display.outcome;
      root.dataset.reliableVoice = display.hasReliableVoice ? 'true' : 'false';
      root.dataset.percentJustTime = String(display.percentJustTime);
      root.dataset.missedNotes = String(display.missedNotes);
      root.dataset.phraseIndex = String(display.phraseIndex);
      const justTime = root.querySelector<HTMLElement>('[data-testid="score-just-time"]');
      if (justTime) {
        justTime.textContent = display.targetFrames > 0 ? `${display.percentJustTime} %` : '—';
      }
    };

    apply(controller.getScoreDisplay());
    return controller.subscribeLive(() => {
      apply(controller.getScoreDisplay());
    });
  }, [controller]);

  return (
    <section
      className="session-score"
      aria-labelledby="session-score-title"
      data-testid="score-panel"
      data-outcome="no-target"
      data-reliable-voice="false"
      ref={rootRef}
    >
      <div className="panel__header">
        <div>
          <p className="eyebrow">Score local</p>
          <h2 id="session-score-title">Score &amp; combo</h2>
        </div>
        <span className="pill session-score__outcome" ref={outcomeRef} data-testid="score-outcome">
          … Hors note
        </span>
      </div>
      <dl className="session-score__readouts">
        <div>
          <dt>Score</dt>
          <dd data-testid="score-value" ref={scoreRef}>
            —
          </dd>
        </div>
        <div>
          <dt>Temps juste</dt>
          <dd data-testid="score-just-time">—</dd>
        </div>
        <div>
          <dt>Série en cours</dt>
          <dd data-testid="score-combo" ref={comboRef}>
            – Série 0
          </dd>
        </div>
        <div>
          <dt>Meilleure série</dt>
          <dd data-testid="score-best-combo" ref={bestRef}>
            0
          </dd>
        </div>
      </dl>
      <p className="session-score__phrase" data-testid="score-phrase" ref={phraseRef}>
        —
      </p>
      <p className="session-score__voice" data-testid="score-voice" ref={voiceRef}>
        Aucune voix fiable pour l’instant : le score reste neutre.
      </p>
      <p className="panel__hint">
        Une trame dans la tolérance vaut 100 points ; le score est la part de trames justes. Un
        silence prévu ne casse pas la série ; une erreur ou une note manquée la remet à zéro.
      </p>
    </section>
  );
}
