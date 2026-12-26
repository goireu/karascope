import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  buildFinalChart,
  decodeAudioFile,
  parseChartFile,
  parseLyricsFile,
  validateChartDuration,
  validateLyricsDuration,
  type AudioDecoder,
  type AudioFileInfo,
  type ImportedLrcFile,
} from '../../import';
import { formatBytes, sessionUrlForSong } from '../../library';
import { openSongStorage, type SongStorage } from '../../storage';
import type { Chart } from '../../song/types';
import { Button, buttonClassName, Field } from '../../ui';
import { formatTime } from '../session/format';
import { formatAlignmentSummary } from '../../session/alignment';
import { FileDropzone } from '../import/FileDropzone';
import { MidiImportPanel } from '../import/MidiImportPanel';
import { LrcSyncAssistant } from '../import/LrcSyncAssistant';

type ImportStep = 1 | 2 | 3;

type ImportStorage = Pick<SongStorage, 'createSong' | 'close'>;

export interface ImportPageProps {
  /** Décodeur audio remplaçable dans les tests. */
  decodeAudio?: AudioDecoder;
  /** Fabrique de stockage remplaçable dans les tests. */
  storageFactory?: () => Promise<ImportStorage>;
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

const EXAMPLE_CHART_HREF = `${(import.meta.env.BASE_URL ?? '/').replace(/\/$/, '')}/exemple-chart.json`;

/**
 * Assistant d'import local en trois étapes : audio décodé, paroles LRC ou SRT
 * et partition obligatoire, puis résumé et enregistrement transactionnel.
 * Rien n'est écrit dans IndexedDB avant la validation finale.
 */
export function ImportPage({ decodeAudio, storageFactory }: ImportPageProps = {}) {
  const navigate = useNavigate();
  const [step, setStep] = useState<ImportStep>(1);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioInfo, setAudioInfo] = useState<AudioFileInfo | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [decoding, setDecoding] = useState(false);
  const audioToken = useRef(0);

  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [artistTouched, setArtistTouched] = useState(false);

  const [lrcFile, setLrcFile] = useState<File | null>(null);
  const [lrcImported, setLrcImported] = useState<ImportedLrcFile | null>(null);
  const [lrcError, setLrcError] = useState<string | null>(null);
  const lrcToken = useRef(0);

  const [chartFile, setChartFile] = useState<File | null>(null);
  const [chartImported, setChartImported] = useState<{
    chart: Chart;
    fileName: string;
    size: number;
  } | null>(null);
  const [chartError, setChartError] = useState<string | null>(null);
  const chartToken = useRef(0);

  const [lrcAssistantOpen, setLrcAssistantOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleAudio = async (file: File | null) => {
    const token = ++audioToken.current;
    setAudioError(null);
    setAudioInfo(null);
    setAudioFile(file);
    if (!file) return;
    setDecoding(true);
    try {
      const info = await decodeAudioFile(file, { decode: decodeAudio });
      if (token !== audioToken.current) return;
      setAudioInfo(info);
    } catch (caught) {
      if (token !== audioToken.current) return;
      setAudioError(
        errorText(
          caught,
          "Le fichier audio n'a pas pu être décodé. Choisissez un fichier MP3, WAV ou OGG valide.",
        ),
      );
    } finally {
      if (token === audioToken.current) setDecoding(false);
    }
  };

  const handleChart = async (file: File | null) => {
    const token = ++chartToken.current;
    setChartError(null);
    setChartFile(file);
    setChartImported(null);
    if (!file) return;
    if (!audioInfo) {
      setChartError("Importez d'abord un fichier audio valide avant la partition.");
      return;
    }
    try {
      const imported = await parseChartFile(file);
      if (token !== chartToken.current) return;
      validateChartDuration(imported.chart, audioInfo.duration);
      if (token !== chartToken.current) return;
      setChartImported(imported);
      if (!titleTouched) setTitle(imported.chart.title);
      if (!artistTouched) setArtist(imported.chart.artist ?? '');
      if (lrcImported) {
        try {
          validateLyricsDuration(lrcImported.parsed, imported.chart.duration, lrcImported.format);
          setLrcError(null);
        } catch (caught) {
          setLrcError(errorText(caught, 'Le fichier de paroles dépasse la durée de la partition.'));
        }
      }
    } catch (caught) {
      if (token !== chartToken.current) return;
      setChartError(
        errorText(caught, "La partition n'a pas pu être validée. Vérifiez le fichier chart.json."),
      );
    }
  };

  const handleLrc = async (file: File | null) => {
    const token = ++lrcToken.current;
    setLrcError(null);
    setLrcFile(file);
    setLrcImported(null);
    if (!file) return;
    if (!audioInfo) {
      setLrcError("Importez d'abord un fichier audio valide.");
      return;
    }
    try {
      const duration = chartImported?.chart.duration ?? audioInfo.duration;
      const imported = await parseLyricsFile(file, duration);
      if (token !== lrcToken.current) return;
      setLrcImported(imported);
    } catch (caught) {
      if (token !== lrcToken.current) return;
      setLrcError(
        errorText(
          caught,
          "Le fichier de paroles n'a pas pu être validé. Vérifiez son contenu et sa durée.",
        ),
      );
    }
  };

  const canContinueAudio = Boolean(audioInfo) && !decoding && !audioError;
  const canContinueFiles =
    Boolean(audioInfo) &&
    Boolean(chartImported) &&
    title.trim().length > 0 &&
    !chartError &&
    !lrcError;

  const handleSave = async () => {
    if (!audioFile || !audioInfo || !chartImported) return;
    setSaving(true);
    setSaveError(null);
    let storage: ImportStorage | null = null;
    try {
      const finalChart = buildFinalChart(chartImported.chart, { title, artist });
      if (lrcImported) {
        validateLyricsDuration(lrcImported.parsed, finalChart.duration, lrcImported.format);
      }
      const factory = storageFactory ?? (() => openSongStorage());
      storage = await factory();
      await storage.createSong({
        chart: finalChart,
        audio: audioFile,
        audioFileName: audioFile.name,
        ...(lrcImported
          ? {
              lrcText: lrcImported.text,
              ...(lrcImported.format === 'srt' ? { lyricsLines: lrcImported.parsed.lines } : {}),
            }
          : {}),
      });
      navigate(sessionUrlForSong(finalChart.id));
    } catch (caught) {
      setSaveError(
        errorText(
          caught,
          "La chanson n'a pas pu être enregistrée dans le stockage local. Vérifiez l'espace disponible puis réessayez.",
        ),
      );
    } finally {
      try {
        storage?.close();
      } catch {
        // Fermeture idempotente.
      }
      setSaving(false);
    }
  };

  const cancelImport = () => navigate('/');

  const summaryTitle = title.trim() || chartImported?.chart.title || '—';
  const summaryArtist = artist.trim() || 'Non renseigné';

  return (
    <div className="page import-page">
      <header className="page-head">
        <p className="eyebrow">Bibliothèque locale</p>
        <h1>Importer une chanson</h1>
        <p className="page-head__lead">
          Déposez votre audio, vos paroles LRC ou SRT éventuelles et la partition chart.json. Tout
          est vérifié avant d’être enregistré dans votre navigateur : aucune donnée ne quitte cet
          appareil.
        </p>
      </header>

      <ol className="import-steps" aria-label="Étapes de l’import">
        {[
          { number: 1, label: 'Audio' },
          { number: 2, label: 'Paroles et partition' },
          { number: 3, label: 'Résumé' },
        ].map((item) => (
          <li
            key={item.number}
            className={`import-steps__item${step === item.number ? ' import-steps__item--current' : ''}${step > item.number ? ' import-steps__item--done' : ''}`}
            aria-current={step === item.number ? 'step' : undefined}
          >
            <span className="import-steps__number">{step > item.number ? '✓' : item.number}</span>
            <span>{item.label}</span>
          </li>
        ))}
      </ol>

      <section className="panel import-panel" aria-labelledby="import-step-title">
        <h2 id="import-step-title" className="import-panel__title">
          {step === 1
            ? 'Étape 1 sur 3 — Audio'
            : step === 2
              ? 'Étape 2 sur 3 — Paroles et partition'
              : 'Étape 3 sur 3 — Résumé'}
        </h2>

        {step === 1 ? (
          <div className="form-stack" data-testid="import-step-audio">
            <FileDropzone
              id="import-audio"
              label="Fichier audio (MP3, WAV ou OGG)"
              description="Cliquez pour choisir un fichier ou glissez-le ici. Taille maximale : 50 Mo."
              accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
              file={audioFile}
              onFile={(file) => void handleAudio(file)}
              error={audioError}
              testId="import-audio-dropzone"
              hint="Le fichier est décodé localement pour confirmer son format et sa durée réelle."
            />
            {decoding ? (
              <p role="status" data-testid="import-audio-decoding">
                Décodage et vérification de l’audio…
              </p>
            ) : null}
            {audioInfo ? (
              <div className="callout callout--success" role="status" data-testid="import-audio-ok">
                Audio valide : <strong>{audioInfo.name}</strong>, durée réelle{' '}
                <strong>{formatTime(audioInfo.duration)}</strong> ({audioInfo.duration.toFixed(2)}{' '}
                s), {formatBytes(audioInfo.size)}.
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="form-stack" data-testid="import-step-files">
            <div className="import-grid">
              <FileDropzone
                id="import-chart"
                label="Partition chart.json (obligatoire)"
                description="Cliquez ou glissez le fichier JSON de partition."
                accept=".json,application/json"
                file={chartFile}
                onFile={(file) => void handleChart(file)}
                error={chartError}
                testId="import-chart-dropzone"
              />
              <FileDropzone
                id="import-lrc"
                label="Paroles LRC ou SRT (optionnel)"
                description="Cliquez ou glissez un fichier .lrc synchronisé ou .srt (sous-titres)."
                accept=".lrc,.srt,text/plain,application/x-subrip,application/srt"
                file={lrcFile}
                onFile={(file) => void handleLrc(file)}
                error={lrcError}
                hint="Les emojis, symboles décoratifs et balises de style sont retirés automatiquement : seuls le texte et la ponctuation sont conservés."
                testId="import-lrc-dropzone"
              />
            </div>

            <div className="import-lrc-assistant-open">
              <p className="panel__hint">
                Pas encore de paroles synchronisées ? Créez-les localement en tapant le début de
                chaque ligne pendant la lecture de l’audio importé.
              </p>
              <Button
                variant="secondary"
                size="sm"
                disabled={!audioInfo}
                onClick={() => setLrcAssistantOpen(true)}
                data-testid="open-lrc-assistant"
              >
                Ouvrir l’assistant tap-to-sync
              </Button>
            </div>

            {lrcAssistantOpen && audioInfo && audioFile ? (
              <LrcSyncAssistant
                open={lrcAssistantOpen}
                onClose={() => setLrcAssistantOpen(false)}
                audioFile={audioFile}
                duration={chartImported?.chart.duration ?? audioInfo.duration}
                title={title}
                artist={artist}
                onApply={(payload) => {
                  lrcToken.current += 1;
                  try {
                    validateLyricsDuration(
                      payload.parsed,
                      chartImported?.chart.duration ?? audioInfo.duration,
                      'lrc',
                    );
                  } catch (caught) {
                    setLrcError(
                      errorText(caught, 'Le LRC synchronisé dépasse la durée de la chanson.'),
                    );
                    setLrcAssistantOpen(false);
                    return;
                  }
                  setLrcError(null);
                  setLrcFile(new File([payload.lrcText], payload.fileName, { type: 'text/plain' }));
                  setLrcImported({
                    parsed: payload.parsed,
                    text: payload.lrcText,
                    fileName: payload.fileName,
                    size: payload.size,
                    format: 'lrc',
                  });
                  setLrcAssistantOpen(false);
                }}
              />
            ) : null}

            <div className="import-example">
              <p className="panel__hint">
                Besoin d’un modèle ? Téléchargez un exemple de partition valide à adapter :
              </p>
              <a
                href={EXAMPLE_CHART_HREF}
                download="exemple-chart.json"
                className={buttonClassName('secondary', 'sm')}
                data-testid="example-chart-download"
              >
                Télécharger un exemple de chart.json
              </a>
            </div>

            {chartImported ? (
              <>
                <p className="panel__hint" data-testid="import-chart-ok">
                  Partition valide : {chartImported.chart.notes.length} note(s) cible, durée
                  déclarée {formatTime(chartImported.chart.duration)}.
                </p>
                {chartImported.chart.alignment ? (
                  <p className="panel__hint" data-testid="import-alignment-ok">
                    Alignement syllabique : {formatAlignmentSummary(chartImported.chart.alignment)}.
                  </p>
                ) : null}
              </>
            ) : !chartError ? (
              <p className="ui-field__hint" data-testid="chart-required">
                La partition (chart.json) est obligatoire pour passer à l’étape suivante.
              </p>
            ) : null}

            <div className="import-fields">
              <Field
                id="import-title"
                label="Titre de la chanson"
                value={title}
                required
                onChange={(event) => {
                  setTitleTouched(true);
                  setTitle(event.target.value);
                }}
                error={
                  titleTouched && title.trim().length === 0
                    ? 'Le titre de la chanson est obligatoire.'
                    : undefined
                }
                hint="Prérempli depuis la partition ; modifiable avant l’enregistrement."
              />
              <Field
                id="import-artist"
                label="Artiste (optionnel)"
                value={artist}
                onChange={(event) => {
                  setArtistTouched(true);
                  setArtist(event.target.value);
                }}
                hint="Prérempli depuis la partition ou les paroles LRC/SRT si elles sont renseignées."
              />
            </div>

            <MidiImportPanel
              chart={chartImported?.chart ?? null}
              onApplyChart={(nextChart) => {
                if (!chartImported) return;
                setChartImported({ ...chartImported, chart: nextChart });
              }}
            />

            {lrcImported ? (
              <div className="import-lrc-ok">
                <p className="panel__hint" data-testid="import-lrc-ok">
                  {lrcImported.format === 'srt' ? 'SRT' : 'LRC'} valide :{' '}
                  {lrcImported.parsed.lines.length} ligne(s) de paroles,{' '}
                  {formatBytes(lrcImported.size)}.
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    lrcToken.current += 1;
                    setLrcFile(null);
                    setLrcImported(null);
                    setLrcError(null);
                  }}
                >
                  Retirer les paroles
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 3 && audioInfo && chartImported ? (
          <div className="form-stack" data-testid="import-step-summary">
            <dl className="import-summary">
              <div>
                <dt>Titre</dt>
                <dd data-testid="summary-title">{summaryTitle}</dd>
              </div>
              <div>
                <dt>Artiste</dt>
                <dd data-testid="summary-artist">{summaryArtist}</dd>
              </div>
              <div>
                <dt>Durée</dt>
                <dd data-testid="summary-duration">
                  {formatTime(chartImported.chart.duration)} ({chartImported.chart.duration} s)
                </dd>
              </div>
              <div>
                <dt>Notes cibles</dt>
                <dd data-testid="summary-notes">{chartImported.chart.notes.length} note(s)</dd>
              </div>
              <div>
                <dt>Paroles (LRC ou SRT)</dt>
                <dd data-testid="summary-lrc">
                  {lrcImported
                    ? `${lrcImported.format === 'srt' ? 'SRT' : 'LRC'} — ${lrcImported.parsed.lines.length} ligne(s) — ${formatBytes(lrcImported.size)}`
                    : 'Aucune parole'}
                </dd>
              </div>
              <div>
                <dt>Audio</dt>
                <dd data-testid="summary-audio">
                  {audioInfo.name} — {formatBytes(audioInfo.size)}
                </dd>
              </div>
              <div>
                <dt>Partition</dt>
                <dd data-testid="summary-chart">
                  {chartImported.fileName} — {formatBytes(chartImported.size)}
                </dd>
              </div>
              {chartImported.chart.alignment ? (
                <div>
                  <dt>Alignement syllabique</dt>
                  <dd data-testid="summary-alignment">
                    {formatAlignmentSummary(chartImported.chart.alignment)}
                  </dd>
                </div>
              ) : null}
            </dl>

            <div className="import-preview" data-testid="import-preview">
              <h3>Aperçu</h3>
              <p className="panel__hint">
                Première note à{' '}
                {chartImported.chart.notes[0]
                  ? `${chartImported.chart.notes[0].start} s (MIDI ${chartImported.chart.notes[0].midi})`
                  : 'aucune note'}
                {chartImported.chart.notes.length > 0
                  ? `, dernière fin à ${Math.max(...chartImported.chart.notes.map((note) => note.end))} s.`
                  : '.'}
              </p>
              {lrcImported && lrcImported.parsed.lines.length > 0 ? (
                <ul className="import-preview__lyrics">
                  {lrcImported.parsed.lines.slice(0, 3).map((line, index) => (
                    <li key={`${line.start}-${index}`}>
                      <span>{formatTime(line.start)}</span> {line.text}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            {saveError ? (
              <div className="callout callout--danger" role="alert" data-testid="import-save-error">
                <strong>Enregistrement impossible.</strong> {saveError}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="import-actions">
          {step > 1 ? (
            <Button
              variant="secondary"
              onClick={() => setStep((step - 1) as ImportStep)}
              disabled={saving}
            >
              Précédent
            </Button>
          ) : null}
          <span className="import-actions__spacer" />
          <Button variant="ghost" onClick={cancelImport} disabled={saving}>
            Annuler
          </Button>
          {step === 1 ? (
            <Button
              onClick={() => setStep(2)}
              disabled={!canContinueAudio}
              data-testid="import-next-audio"
            >
              Suivant
            </Button>
          ) : null}
          {step === 2 ? (
            <Button
              onClick={() => setStep(3)}
              disabled={!canContinueFiles}
              data-testid="import-next-files"
            >
              Suivant
            </Button>
          ) : null}
          {step === 3 ? (
            <Button
              onClick={() => void handleSave()}
              disabled={saving || !audioFile || !chartImported}
              data-testid="import-save"
            >
              {saving ? 'Enregistrement…' : 'Enregistrer la chanson'}
            </Button>
          ) : null}
        </div>
      </section>

      <div className="page-actions">
        <Link to="/" className={buttonClassName('ghost')}>
          Retour à la bibliothèque
        </Link>
      </div>
    </div>
  );
}
