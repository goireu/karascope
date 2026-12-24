import { useEffect, useMemo, useRef, useState } from 'react';
import { parseLrc, type ParsedLrc } from '../../song/lrc';
import {
  LRC_FINE_STEP_SECONDS,
  adjustLineTime,
  exportSyncLrc,
  isSyncComplete,
  parseSyncLines,
  previewSyncIndex,
  remainingSyncLines,
  tapNextLine,
  type LrcSyncLine,
} from '../../song/lrcSync';
import { Button, Modal } from '../../ui';
import { formatTime } from '../session/format';

function formatSyncTime(seconds: number): string {
  const centis = Math.max(0, Math.round(seconds * 100));
  const minutes = Math.floor(centis / 6000);
  const rest = centis % 6000;
  return `${minutes}:${String(Math.floor(rest / 100)).padStart(2, '0')}.${String(rest % 100).padStart(2, '0')}`;
}

export interface LrcSyncApplyPayload {
  lrcText: string;
  parsed: ParsedLrc;
  fileName: string;
  size: number;
}

export interface LrcSyncAssistantProps {
  open: boolean;
  onClose: () => void;
  audioFile: File | null;
  duration: number;
  title: string;
  artist: string;
  onApply: (payload: LrcSyncApplyPayload) => void;
}

/**
 * Assistant local de synchronisation LRC (#62) : coller les paroles, écouter
 * l'audio importé, taper le début de chaque ligne avec l'horloge de lecture,
 * ajuster au pas de 0,05 s, prévisualiser puis exporter/enregistrer.
 */
export function LrcSyncAssistant({
  open,
  onClose,
  audioFile,
  duration,
  title,
  artist,
  onApply,
}: LrcSyncAssistantProps) {
  const [rawText, setRawText] = useState('');
  const [lines, setLines] = useState<LrcSyncLine[]>([]);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioUrl] = useState<string | null>(() => {
    if (!audioFile || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return null;
    }
    return URL.createObjectURL(audioFile);
  });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;

  useEffect(() => {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function' && audioUrl) {
      const url = audioUrl;
      return () => URL.revokeObjectURL(url);
    }
    return undefined;
  }, [audioUrl]);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (!audio) return;
      try {
        audio.pause();
      } catch {
        // Lecture déjà arrêtée.
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.toLowerCase() !== 't') return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setLines((current) => {
        if (current.length === 0) {
          setError('Collez d’abord les paroles à synchroniser.');
          return current;
        }
        const audio = audioRef.current;
        const clock = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : position;
        const result = tapNextLine(current, clock, safeDuration);
        if (result.stampedIndex === -1) {
          setError('Toutes les lignes sont déjà horodatées.');
          return current;
        }
        setError(null);
        return result.lines;
      });
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, position, safeDuration]);

  const activePreviewIndex = useMemo(() => previewSyncIndex(lines, position), [lines, position]);
  const remaining = remainingSyncLines(lines);
  const complete = isSyncComplete(lines);

  const readClock = (): number => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.currentTime)) return audio.currentTime;
    return position;
  };

  const syncPosition = (next: number) => {
    const bounded = Math.min(Math.max(0, Number.isFinite(next) ? next : 0), safeDuration);
    const audio = audioRef.current;
    if (audio && Number.isFinite(bounded)) {
      try {
        audio.currentTime = bounded;
      } catch {
        // Certains navigateurs limitent la recherche avant chargement.
      }
    }
    setPosition(bounded);
  };

  const handleTextChange = (value: string) => {
    setRawText(value);
    setLines(parseSyncLines(value));
    setError(null);
  };

  const handleTap = () => {
    if (lines.length === 0) {
      setError('Collez d’abord les paroles à synchroniser.');
      return;
    }
    const result = tapNextLine(lines, readClock(), safeDuration);
    if (result.stampedIndex === -1) {
      setError('Toutes les lignes sont déjà horodatées.');
      return;
    }
    setLines(result.lines);
    setError(null);
  };

  const handleAdjust = (index: number, delta: number) => {
    setLines((current) => adjustLineTime(current, index, delta, safeDuration));
    setError(null);
  };

  const handleTogglePlay = () => {
    const audio = audioRef.current;
    if (!audio) {
      setError('L’audio de prévisualisation n’est pas disponible dans ce navigateur.');
      return;
    }
    if (playing) {
      try {
        audio.pause();
      } catch {
        // Déjà en pause.
      }
      setPlaying(false);
      setPosition(audio.currentTime);
      return;
    }
    try {
      const result = audio.play();
      if (result && typeof result.then === 'function') {
        void result
          .then(() => setPlaying(true))
          .catch(() => {
            setPlaying(false);
            setError('La lecture audio a été bloquée par le navigateur. Relancez la lecture.');
          });
      } else {
        setPlaying(true);
      }
    } catch {
      setPlaying(false);
      setError('La lecture audio n’est pas disponible dans ce navigateur.');
    }
  };

  const buildExport = (): string => exportSyncLrc(lines, { title, artist });

  const handleDownload = () => {
    try {
      const lrcText = buildExport();
      const blob = new Blob([lrcText], { type: 'text/plain;charset=utf-8' });
      if (typeof URL.createObjectURL !== 'function') {
        setError(
          'Le téléchargement direct n’est pas disponible ici ; utilisez « Utiliser ce LRC ».',
        );
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'paroles-synchronisees.lrc';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      if (typeof URL.revokeObjectURL === 'function') {
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
      }
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Export LRC impossible.');
    }
  };

  const handleApply = () => {
    try {
      const lrcText = buildExport();
      const parsed = parseLrc(lrcText);
      const fileName = 'paroles-synchronisees.lrc';
      onApply({
        lrcText,
        parsed,
        fileName,
        size: new Blob([lrcText]).size,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Impossible d’utiliser ce LRC.');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Assistant de synchronisation LRC (tap-to-sync)"
      description="Collez les paroles, lancez l’audio importé et tapez le début de chaque ligne. Tout reste local sur cet appareil."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} data-testid="lrc-assistant-cancel">
            Annuler
          </Button>
          <Button
            variant="secondary"
            onClick={handleDownload}
            disabled={!complete}
            data-testid="lrc-assistant-download"
          >
            Télécharger le .lrc
          </Button>
          <Button onClick={handleApply} disabled={!complete} data-testid="lrc-assistant-apply">
            Utiliser ce LRC
          </Button>
        </>
      }
    >
      <div className="lrc-assistant" data-testid="lrc-sync-assistant">
        <label className="ui-field" htmlFor="lrc-assistant-text">
          <span className="ui-field__label">Paroles (une ligne par vers)</span>
          <textarea
            id="lrc-assistant-text"
            className="ui-field__input lrc-assistant__textarea"
            value={rawText}
            rows={5}
            placeholder="Collez ici les paroles non synchronisées…"
            aria-describedby="lrc-assistant-filter-hint"
            onChange={(event) => handleTextChange(event.target.value)}
            data-testid="lrc-assistant-text"
          />
          <span id="lrc-assistant-filter-hint" className="ui-field__hint">
            Les emojis, symboles décoratifs et balises de style sont retirés automatiquement : le
            texte et la ponctuation sont conservés.
          </span>
        </label>

        {audioUrl ? (
          <audio
            ref={audioRef}
            src={audioUrl}
            preload="metadata"
            onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
            onEnded={() => {
              setPlaying(false);
              setPosition(safeDuration);
            }}
            data-testid="lrc-assistant-audio"
          />
        ) : (
          <audio ref={audioRef} data-testid="lrc-assistant-audio" />
        )}

        <div className="lrc-assistant__transport" aria-label="Lecture de prévisualisation">
          <Button
            variant="secondary"
            size="sm"
            onClick={handleTogglePlay}
            data-testid="lrc-assistant-play"
            aria-pressed={playing}
          >
            {playing ? 'Pause' : 'Lire'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => syncPosition(readClock() - 5)}
            data-testid="lrc-assistant-back"
          >
            −5 s
          </Button>
          <label className="lrc-assistant__seek">
            <span>
              Position :{' '}
              <strong data-testid="lrc-assistant-position">{formatTime(position)}</strong>
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, safeDuration)}
              step={0.01}
              value={Math.min(position, Math.max(1, safeDuration))}
              onChange={(event) => syncPosition(Number(event.target.value))}
              aria-label="Rechercher dans l’audio"
              data-testid="lrc-assistant-seek"
            />
          </label>
        </div>

        <div className="lrc-assistant__tap-row">
          <Button
            onClick={handleTap}
            disabled={lines.length === 0 || remaining === 0}
            data-testid="lrc-tap"
          >
            Taper la ligne suivante (touche T)
          </Button>
          <span className="panel__hint" data-testid="lrc-assistant-remaining">
            {lines.length === 0
              ? 'Aucune parole pour le moment.'
              : remaining === 0
                ? 'Toutes les lignes sont horodatées.'
                : `${remaining} ligne${remaining > 1 ? 's' : ''} à horodater.`}
          </span>
        </div>

        {error ? (
          <div className="callout callout--danger" role="alert" data-testid="lrc-assistant-error">
            {error}
          </div>
        ) : null}

        {lines.length > 0 ? (
          <div className="lrc-assistant__preview" data-testid="lrc-assistant-preview">
            <h3>Prévisualisation</h3>
            <p className="panel__hint">
              Ligne active à la position de lecture (surlignée et marquée « active ») : réglage fin
              par pas de {LRC_FINE_STEP_SECONDS.toFixed(2)} s, ordre préservé.
            </p>
            <ol className="lrc-assistant__lines">
              {lines.map((line, index) => {
                const active = index === activePreviewIndex;
                return (
                  <li
                    key={`${index}-${line.text}`}
                    className={`lrc-assistant__line${active ? ' lrc-assistant__line--active' : ''}`}
                    data-testid={`lrc-line-${index}`}
                    data-stamped={line.time === null ? 'false' : 'true'}
                    data-active={active ? 'true' : 'false'}
                    aria-current={active ? 'true' : undefined}
                  >
                    <span className="lrc-assistant__time">
                      {line.time === null ? '—' : formatSyncTime(line.time)}
                    </span>
                    <span className="lrc-assistant__line-text">
                      {line.text}
                      {active ? (
                        <span className="lrc-assistant__active-label"> (active)</span>
                      ) : null}
                    </span>
                    <span className="lrc-assistant__adjust">
                      <button
                        type="button"
                        className="ui-button ui-button--ghost ui-button--sm"
                        onClick={() => handleAdjust(index, -LRC_FINE_STEP_SECONDS)}
                        disabled={line.time === null}
                        aria-label={`Avancer de ${LRC_FINE_STEP_SECONDS} s la ligne ${index + 1}`}
                        data-testid={`lrc-line-${index}-earlier`}
                      >
                        −0,05 s
                      </button>
                      <button
                        type="button"
                        className="ui-button ui-button--ghost ui-button--sm"
                        onClick={() => handleAdjust(index, LRC_FINE_STEP_SECONDS)}
                        disabled={line.time === null}
                        aria-label={`Retarder de ${LRC_FINE_STEP_SECONDS} s la ligne ${index + 1}`}
                        data-testid={`lrc-line-${index}-later`}
                      >
                        +0,05 s
                      </button>
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <p className="panel__hint" data-testid="lrc-assistant-empty">
            Collez des paroles ci-dessus pour créer la liste des lignes à horodater. Un audio sans
            parole peut être importé sans LRC.
          </p>
        )}
      </div>
    </Modal>
  );
}
