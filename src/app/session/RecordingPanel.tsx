import { useState } from 'react';
import { formatBytes } from '../../library';
import type { SessionController, SessionSnapshot } from '../../session/controller';
import { Button, buttonClassName, Modal } from '../../ui';
import { formatTime } from './format';

export interface RecordingPanelProps {
  controller: SessionController;
  snapshot: SessionSnapshot;
}

/**
 * Enregistrement local de la performance (#64) : voix seule depuis le micro,
 * écoute et téléchargement via URL Blob locale, effacement avec confirmation.
 */
export function RecordingPanel({ controller, snapshot }: RecordingPanelProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const supported = snapshot.recordingSupported;
  const status = snapshot.recordingStatus;
  const result = snapshot.recordingResult;
  const isRecording = status === 'recording';
  const processing = status === 'processing';
  const canStart =
    supported && snapshot.status === 'playing' && !isRecording && !processing && result === null;
  const startBlockedReason = !supported
    ? 'MediaRecorder est indisponible dans ce navigateur ; la session reste jouable sans enregistrement.'
    : snapshot.status !== 'playing'
      ? 'Lancez la lecture pour pouvoir enregistrer votre performance.'
      : result !== null
        ? 'Effacez l’enregistrement actuel avant d’en démarrer un nouveau.'
        : null;

  const handleToggle = () => {
    if (isRecording) {
      void controller.stopRecording();
    } else {
      setConfirmClear(false);
      void controller.startRecording();
    }
  };

  return (
    <section
      className="recording-panel"
      aria-labelledby="recording-title"
      data-testid="recording-panel"
      data-recording-status={status}
      data-recording-supported={supported ? 'true' : 'false'}
    >
      <div className="recording-panel__head">
        <div>
          <p className="eyebrow">Performance locale</p>
          <h2 id="recording-title">Enregistrer ma voix</h2>
        </div>
        <span className="pill" data-testid="recording-status-pill">
          {isRecording
            ? 'Enregistrement en cours'
            : processing
              ? 'Finalisation…'
              : result
                ? 'Prêt à écouter'
                : 'Aucun enregistrement'}
        </span>
      </div>

      {isRecording ? (
        <div className="recording-indicator" role="status" data-testid="recording-indicator">
          <span className="recording-indicator__badge" aria-hidden="true">
            ● REC
          </span>
          <span>Enregistrement en cours (voix seule) — reste sur cet appareil.</span>
        </div>
      ) : null}

      {processing ? (
        <p className="recording-panel__processing" role="status" data-testid="recording-processing">
          Finalisation de l’enregistrement local…
        </p>
      ) : null}

      {!supported ? (
        <div className="callout callout--info" role="status" data-testid="recording-unsupported">
          <p>
            <strong>Enregistrement local indisponible.</strong> Ce navigateur n’expose pas
            MediaRecorder. Vous pouvez continuer la session normalement ; aucun repli réseau n’est
            utilisé.
          </p>
        </div>
      ) : null}

      <div className="recording-panel__actions">
        <Button
          variant={isRecording ? 'danger' : 'secondary'}
          onClick={handleToggle}
          disabled={processing || (!isRecording && !canStart)}
          data-testid="recording-toggle"
          aria-pressed={isRecording}
        >
          {isRecording
            ? 'Arrêter l’enregistrement'
            : processing
              ? 'Finalisation…'
              : 'Enregistrer ma performance'}
        </Button>
        {startBlockedReason && !isRecording ? (
          <p className="panel__hint" data-testid="recording-blocked-reason">
            {startBlockedReason}
          </p>
        ) : (
          <p className="panel__hint" data-testid="recording-mode-note">
            Voix seule, sans la musique. L’arrêt de la lecture ou la fin de la chanson arrête
            automatiquement l’enregistrement.
          </p>
        )}
      </div>

      {snapshot.recordingError ? (
        <div className="callout callout--danger" role="alert" data-testid="recording-error">
          {snapshot.recordingError}
        </div>
      ) : null}

      <div className="callout recording-privacy" data-testid="recording-privacy">
        <p>
          <strong>Confidentialité :</strong> l’enregistrement reste uniquement sur cet appareil,
          n’est jamais envoyé sur le réseau et n’est pas conservé après la fermeture de la session.
          Il n’est pas ajouté à votre bibliothèque.
        </p>
      </div>

      {result ? (
        <div className="recording-result" data-testid="recording-result">
          <div className="recording-result__meta">
            <strong>{result.fileName}</strong>
            <span>
              {formatBytes(result.size)} · {result.mimeType || 'audio'} ·{' '}
              {formatTime(result.durationSeconds)} · conservé jusqu’à la fin de la session
            </span>
          </div>
          {result.url ? (
            <audio
              className="recording-result__audio"
              controls
              src={result.url}
              aria-label="Écouter l’enregistrement local de ma performance"
              data-testid="recording-audio"
            />
          ) : (
            <p className="panel__hint" data-testid="recording-audio-unavailable">
              Lecture locale indisponible dans ce navigateur ; le fichier reste téléchargeable si
              l’URL locale est prise en charge.
            </p>
          )}
          <div className="recording-result__actions">
            {result.url ? (
              <a
                href={result.url}
                download={result.fileName}
                className={buttonClassName('secondary', 'sm')}
                data-testid="recording-download"
              >
                Télécharger le fichier
              </a>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setConfirmClear(true)}
              data-testid="recording-clear"
            >
              Effacer l’enregistrement
            </Button>
          </div>
        </div>
      ) : null}

      <Modal
        open={confirmClear && result !== null}
        onClose={() => setConfirmClear(false)}
        title="Effacer l’enregistrement local ?"
        description="Cette action libère l’URL locale et supprime définitivement l’enregistrement de cette session. Il n’est pas conservé après la fermeture ni stocké dans la bibliothèque."
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setConfirmClear(false)}
              data-testid="recording-clear-cancel"
            >
              Annuler
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                controller.clearRecording();
                setConfirmClear(false);
              }}
              data-testid="recording-clear-confirm"
            >
              Effacer définitivement
            </Button>
          </>
        }
      >
        <p className="panel__hint">
          L’enregistrement restera ignoré et son URL Blob sera révoquée immédiatement.
        </p>
      </Modal>
    </section>
  );
}
