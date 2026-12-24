import { useSyncExternalStore } from 'react';
import type { SessionController } from '../../session/controller';
import {
  JUSTESSE_STATE_META,
  centsToNeedlePercent,
  type JustesseState,
} from '../../session/justesse';
import { formatCents, noteLabel } from './format';

export interface JustesseIndicatorProps {
  controller: SessionController;
}

const STATE_CLASS: Record<JustesseState, string> = {
  attente: 'justesse-state--attente',
  silence: 'justesse-state--silence',
  juste: 'justesse-state--juste',
  'trop-bas': 'justesse-state--trop-bas',
  'trop-haut': 'justesse-state--trop-haut',
  'mauvaise-note': 'justesse-state--mauvaise-note',
};

/**
 * Indicateur de justesse : note cible, note chantée, écart en cents et aiguille.
 * S’abonne au flux live du contrôleur pour l’aiguille et les cents ; les
 * changements majeurs (état, note cible) sont annoncés par la région live de l’écran.
 */
export function JustesseIndicator({ controller }: JustesseIndicatorProps) {
  const live = useSyncExternalStore(
    controller.subscribeLive,
    controller.getLiveSnapshot,
    controller.getLiveSnapshot,
  );
  const reading = live.justesse;
  const meta = JUSTESSE_STATE_META[reading.state];
  const cents = reading.cents;
  const needlePercent = cents === null ? null : centsToNeedlePercent(cents);
  const visualPercent = needlePercent === null ? null : Math.max(-10, Math.min(110, needlePercent));
  const zoneLeft = 50 - reading.toleranceCents;
  const zoneWidth = reading.toleranceCents * 2;

  return (
    <section
      className="session-justesse"
      aria-labelledby="session-justesse-title"
      data-testid="justesse-indicator"
      data-justesse-state={reading.state}
      data-raw-state={reading.rawState}
      data-pending={reading.pending ? 'true' : 'false'}
      data-target-midi={reading.targetMidi ?? ''}
      data-pitch-midi={reading.targetMidi ?? ''}
      data-voice-midi={reading.shiftedVoiceMidi !== null ? reading.shiftedVoiceMidi.toFixed(2) : ''}
      data-raw-voice-midi={reading.voiceMidi !== null ? reading.voiceMidi.toFixed(2) : ''}
      data-cents={cents !== null ? cents.toFixed(1) : ''}
      data-needle-percent={needlePercent !== null ? needlePercent.toFixed(1) : ''}
      data-tolerance-cents={reading.toleranceCents}
    >
      <div className="panel__header">
        <div>
          <p className="eyebrow">Justesse</p>
          <h2 id="session-justesse-title">Votre note</h2>
        </div>
        <span
          className={['justesse-state', STATE_CLASS[reading.state]].join(' ')}
          data-testid="justesse-state"
          data-state={reading.state}
        >
          <span className="justesse-state__icon" aria-hidden="true">
            {meta.icon}
          </span>
          <span className="justesse-state__label">{meta.label}</span>
        </span>
      </div>

      <dl className="justesse-readouts">
        <div>
          <dt>Cible</dt>
          <dd data-testid="justesse-target">{noteLabel(reading.targetLabel)}</dd>
        </div>
        <div>
          <dt>Chanté</dt>
          <dd data-testid="justesse-voice">{noteLabel(reading.voiceLabel)}</dd>
        </div>
        <div>
          <dt>Écart</dt>
          <dd data-testid="justesse-cents">{formatCents(cents)}</dd>
        </div>
      </dl>

      <div
        className="justesse-gauge"
        data-testid="justesse-gauge"
        role="img"
        aria-label={
          cents === null
            ? `Jauge de justesse : ${meta.label}, aucun écart mesuré.`
            : `Jauge de justesse : ${meta.label}, ${formatCents(cents)}.`
        }
      >
        <div className="justesse-gauge__track" aria-hidden="true">
          <span
            className="justesse-gauge__zone"
            data-testid="justesse-zone"
            style={{ left: `${zoneLeft}%`, width: `${zoneWidth}%` }}
          />
          <span className="justesse-gauge__center" />
          {visualPercent !== null ? (
            <span
              className="justesse-gauge__needle"
              data-testid="justesse-needle"
              data-visible="true"
              style={{ left: `${visualPercent}%` }}
            />
          ) : null}
        </div>
        <div className="justesse-gauge__scale" aria-hidden="true">
          <span>−50</span>
          <span>0</span>
          <span>+50</span>
        </div>
      </div>

      <p className="session-justesse__description" data-testid="justesse-description">
        {meta.description}
        {reading.pending ? ' Changement en cours de confirmation.' : ''}
      </p>

      <div className="session-justesse__tolerance">
        <label htmlFor="session-tolerance" className="session-field__label">
          Zone juste (±{reading.toleranceCents} cents)
        </label>
        <input
          id="session-tolerance"
          className="session-range"
          type="range"
          min={10}
          max={50}
          step={5}
          value={reading.toleranceCents}
          aria-valuetext={`±${reading.toleranceCents} cents`}
          data-testid="justesse-tolerance"
          onChange={(event) => controller.setToleranceCents(Number(event.target.value))}
        />
      </div>
    </section>
  );
}
