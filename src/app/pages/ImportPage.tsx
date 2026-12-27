import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  buildFinalChart,
  createUniqueChartId,
  decodeAudioFile,
  generateChartFromAudio,
  isAutoChartAbortError,
  parseLyricsFile,
  validateLyricsDuration,
  type AudioDecoder,
  type AudioFileInfo,
  type AutoChartProgress,
  type GenerateChartInput,
  type GenerateChartOptions,
  type ImportedLrcFile,
} from '../../import';
import { formatBytes, sessionUrlForSong } from '../../library';
import { openSongStorage, type SongStorage } from '../../storage';
import type { Chart, SongSeparation } from '../../song/types';
import { Button, buttonClassName, Field } from '../../ui';
import { formatTime } from '../session/format';
import { formatAlignmentSummary } from '../../session/alignment';
import { FileDropzone } from '../import/FileDropzone';

type ImportStep = 1 | 2 | 3;

type ImportStorage = Pick<SongStorage, 'createSong' | 'close'>;

export type ChartGenerator = (
  input: GenerateChartInput,
  options?: GenerateChartOptions,
) => Promise<Chart>;

type GenerationState =
  | { status: 'idle' }
  | { status: 'running'; progress: AutoChartProgress }
  | { status: 'error'; message: string }
  | { status: 'cancelled' };

export interface ImportPageProps {
  /** Décodeur audio remplaçable dans les tests. */
  decodeAudio?: AudioDecoder;
  /** Fabrique de stockage remplaçable dans les tests. */
  storageFactory?: () => Promise<ImportStorage>;
  /** Générateur de partition remplaçable dans les tests. */
  generateChart?: ChartGenerator;
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

/**
 * Écran d'import local simplifié : audio et sous-titres LRC/SRT obligatoires,
 * génération automatique de la partition cible dans le navigateur, puis résumé
 * et enregistrement transactionnel. Rien n'est écrit dans IndexedDB avant la
 * validation finale.
 */
export function ImportPage({ decodeAudio, storageFactory, generateChart }: ImportPageProps = {}) {
  const navigate = useNavigate();
  const [step, setStep] = useState<ImportStep>(1);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioInfo, setAudioInfo] = useState<AudioFileInfo | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [decoding, setDecoding] = useState(false);
  const audioToken = useRef(0);

  // Stems optionnels (#81) : voix isolée pour la partition, instrumental distinct pour la lecture.
  const [vocalFile, setVocalFile] = useState<File | null>(null);
  const [vocalInfo, setVocalInfo] = useState<AudioFileInfo | null>(null);
  const [vocalError, setVocalError] = useState<string | null>(null);
  const [vocalDecoding, setVocalDecoding] = useState(false);
  const vocalToken = useRef(0);
  const [instrumentalFile, setInstrumentalFile] = useState<File | null>(null);
  const [instrumentalInfo, setInstrumentalInfo] = useState<AudioFileInfo | null>(null);
  const [instrumentalError, setInstrumentalError] = useState<string | null>(null);
  const [instrumentalDecoding, setInstrumentalDecoding] = useState(false);
  const instrumentalToken = useRef(0);

  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [artistTouched, setArtistTouched] = useState(false);

  const [lrcFile, setLrcFile] = useState<File | null>(null);
  const [lrcImported, setLrcImported] = useState<ImportedLrcFile | null>(null);
  const [lrcError, setLrcError] = useState<string | null>(null);
  const lrcToken = useRef(0);

  const [generation, setGeneration] = useState<GenerationState>({ status: 'idle' });
  const [generatedChart, setGeneratedChart] = useState<Chart | null>(null);
  const generationToken = useRef(0);
  const generationAbort = useRef<AbortController | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(
    () => () => {
      generationToken.current += 1;
      generationAbort.current?.abort();
      generationAbort.current = null;
    },
    [],
  );

  const resetGeneration = () => {
    generationToken.current += 1;
    generationAbort.current?.abort();
    generationAbort.current = null;
    setGeneratedChart(null);
    setGeneration({ status: 'idle' });
  };

  const handleAudio = async (file: File | null) => {
    const token = ++audioToken.current;
    resetGeneration();
    setAudioError(null);
    setAudioInfo(null);
    setAudioFile(file);
    setVocalFile(null);
    setVocalInfo(null);
    setVocalError(null);
    setInstrumentalFile(null);
    setInstrumentalInfo(null);
    setInstrumentalError(null);
    vocalToken.current += 1;
    instrumentalToken.current += 1;
    setLrcFile(null);
    setLrcImported(null);
    setLrcError(null);
    setSaveError(null);
    if (!file) {
      setDecoding(false);
      return;
    }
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

  const handleVocal = async (file: File | null) => {
    const token = ++vocalToken.current;
    resetGeneration();
    setVocalError(null);
    setVocalInfo(null);
    setVocalFile(file);
    setSaveError(null);
    if (!file) {
      setVocalDecoding(false);
      return;
    }
    setVocalDecoding(true);
    try {
      const info = await decodeAudioFile(file, { decode: decodeAudio });
      if (token !== vocalToken.current) return;
      setVocalInfo(info);
    } catch (caught) {
      if (token !== vocalToken.current) return;
      setVocalError(
        errorText(
          caught,
          "Le stem voix n'a pas pu être décodé. Choisissez un fichier MP3, WAV ou OGG valide.",
        ),
      );
    } finally {
      if (token === vocalToken.current) setVocalDecoding(false);
    }
  };

  const handleInstrumental = async (file: File | null) => {
    const token = ++instrumentalToken.current;
    resetGeneration();
    setInstrumentalError(null);
    setInstrumentalInfo(null);
    setInstrumentalFile(file);
    setSaveError(null);
    if (!file) {
      setInstrumentalDecoding(false);
      return;
    }
    setInstrumentalDecoding(true);
    try {
      const info = await decodeAudioFile(file, { decode: decodeAudio });
      if (token !== instrumentalToken.current) return;
      setInstrumentalInfo(info);
    } catch (caught) {
      if (token !== instrumentalToken.current) return;
      setInstrumentalError(
        errorText(
          caught,
          "Le stem instrumental n'a pas pu être décodé. Choisissez un fichier MP3, WAV ou OGG valide.",
        ),
      );
    } finally {
      if (token === instrumentalToken.current) setInstrumentalDecoding(false);
    }
  };

  const handleLrc = async (file: File | null) => {
    const token = ++lrcToken.current;
    resetGeneration();
    setLrcError(null);
    setLrcFile(file);
    setLrcImported(null);
    setSaveError(null);
    if (!file) return;
    if (!audioInfo) {
      setLrcError("Importez d'abord un fichier audio valide.");
      return;
    }
    try {
      const imported = await parseLyricsFile(file, audioInfo.duration);
      if (token !== lrcToken.current) return;
      setLrcImported(imported);
      const metadata = imported.parsed.metadata;
      if (!titleTouched && metadata.title) setTitle(metadata.title);
      if (!artistTouched && metadata.artist) setArtist(metadata.artist);
    } catch (caught) {
      if (token !== lrcToken.current) return;
      setLrcError(
        errorText(
          caught,
          "Le fichier de sous-titres n'a pas pu être validé. Vérifiez son contenu et sa durée.",
        ),
      );
    }
  };

  const handleGenerate = async () => {
    if (!audioInfo || !lrcImported) return;
    if (title.trim().length === 0) {
      setTitleTouched(true);
      return;
    }
    const token = ++generationToken.current;
    generationAbort.current?.abort();
    const controller = new AbortController();
    generationAbort.current = controller;
    setGeneratedChart(null);
    setSaveError(null);
    setGeneration({
      status: 'running',
      progress: {
        phase: 'prepare',
        ratio: 0.01,
        message: 'Préparation de l’audio…',
      },
    });
    const generator: ChartGenerator = generateChart ?? generateChartFromAudio;
    // #81 : la partition est générée depuis le PCM du stem voix isolé quand il est
    // fourni ; sinon le mix est utilisé avec un repli explicite (statut visible).
    const chartSource = vocalInfo ?? audioInfo;
    try {
      const generated = await generator(
        {
          id: createUniqueChartId(title),
          title: title.trim(),
          ...(artist.trim().length > 0 ? { artist: artist.trim() } : {}),
          audio: {
            samples: chartSource.samples ?? new Float32Array(0),
            sampleRate: chartSource.sampleRate ?? 0,
            duration: chartSource.duration,
          },
          lyrics: lrcImported.parsed.lines,
        },
        {
          signal: controller.signal,
          onProgress: (progress) => {
            if (token !== generationToken.current) return;
            setGeneration({ status: 'running', progress });
          },
        },
      );
      if (token !== generationToken.current) return;
      const finalChart = buildFinalChart(generated, { title, artist });
      setGeneratedChart(finalChart);
      setGeneration({ status: 'idle' });
      setStep(3);
    } catch (caught) {
      if (token !== generationToken.current) return;
      if (isAutoChartAbortError(caught)) {
        setGeneration({ status: 'cancelled' });
        return;
      }
      setGeneration({
        status: 'error',
        message: errorText(
          caught,
          "La partition n'a pas pu être générée automatiquement. Vérifiez l'audio et les sous-titres, puis réessayez.",
        ),
      });
    } finally {
      if (token === generationToken.current) generationAbort.current = null;
    }
  };

  const handleCancelGeneration = () => {
    generationToken.current += 1;
    generationAbort.current?.abort();
    generationAbort.current = null;
    setGeneration({ status: 'cancelled' });
  };

  const canContinueAudio = Boolean(audioInfo) && !decoding && !audioError;
  const isGenerating = generation.status === 'running';
  const stemsBusy =
    vocalDecoding || instrumentalDecoding || Boolean(vocalError) || Boolean(instrumentalError);
  const canGenerate =
    Boolean(audioInfo) &&
    Boolean(lrcImported) &&
    title.trim().length > 0 &&
    !lrcError &&
    !audioError &&
    !stemsBusy &&
    !isGenerating;

  /** Statut de séparation honnête : réel si stem voix fourni, sinon repli explicite. */
  const separationStatus: SongSeparation = vocalInfo
    ? {
        status: 'separated',
        engine: 'imported',
        instrumentalSource: instrumentalInfo ? 'imported' : 'source',
      }
    : {
        status: 'fallback',
        engine: 'mix',
        fallbackReason:
          'Aucun stem voix isolé fourni : la partition est générée depuis le mix (aucune séparation neuronale effectuée).',
      };

  const handleSave = async () => {
    if (!audioFile || !audioInfo || !lrcImported || !generatedChart) return;
    setSaving(true);
    setSaveError(null);
    let storage: ImportStorage | null = null;
    try {
      const finalChart = buildFinalChart(generatedChart, { title, artist });
      validateLyricsDuration(lrcImported.parsed, finalChart.duration, lrcImported.format);
      const factory = storageFactory ?? (() => openSongStorage());
      storage = await factory();
      // Un stem instrumental distinct fourni (#81) devient l'audio principal de
      // lecture ; sinon l'audio principal déposé (instrumental ou mix) est joué.
      const playbackAudio = instrumentalFile ?? audioFile;
      await storage.createSong({
        chart: finalChart,
        audio: playbackAudio,
        audioFileName: playbackAudio.name,
        ...(vocalFile ? { vocal: vocalFile, vocalFileName: vocalFile.name } : {}),
        ...(instrumentalFile
          ? { instrumental: instrumentalFile, instrumentalFileName: instrumentalFile.name }
          : {}),
        separation: separationStatus,
        lrcText: lrcImported.text,
        ...(lrcImported.format === 'srt' ? { lyricsLines: lrcImported.parsed.lines } : {}),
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

  const cancelImport = () => {
    resetGeneration();
    navigate('/');
  };

  const goPrevious = () => {
    if (step === 3) {
      resetGeneration();
      setStep(2);
    } else if (step === 2) {
      setStep(1);
    }
  };

  const summaryTitle = title.trim() || generatedChart?.title || '—';
  const summaryArtist = artist.trim() || 'Non renseigné';

  return (
    <div className="page import-page">
      <header className="page-head">
        <p className="eyebrow">Bibliothèque locale</p>
        <h1>Importer une chanson</h1>
        <p className="page-head__lead">
          Déposez votre audio et vos sous-titres LRC ou SRT (tous deux obligatoires) : la partition
          est générée automatiquement dans votre navigateur. Tout est vérifié avant d’être
          enregistré sur cet appareil, sans aucune requête réseau.
        </p>
      </header>

      <ol className="import-steps" aria-label="Étapes de l’import">
        {[
          { number: 1, label: 'Audio' },
          { number: 2, label: 'Sous-titres et génération' },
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
              ? 'Étape 2 sur 3 — Sous-titres et génération'
              : 'Étape 3 sur 3 — Résumé'}
        </h2>

        {step === 1 ? (
          <div className="form-stack" data-testid="import-step-audio">
            <FileDropzone
              id="import-audio"
              label="Fichier audio (MP3, WAV ou OGG) — obligatoire"
              description="Cliquez pour choisir un fichier ou glissez-le ici. Taille maximale : 50 Mo."
              accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
              file={audioFile}
              onFile={(file) => void handleAudio(file)}
              error={audioError}
              testId="import-audio-dropzone"
              hint="Le fichier est décodé localement pour confirmer son format, sa durée réelle et analyser la mélodie. Pour une séparation voix/instrumental, déposez ici l’instrumental (ou le mix) et ajoutez le stem voix à l’étape suivante."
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
            ) : !audioError ? (
              <p className="ui-field__hint" data-testid="audio-required">
                Le fichier audio est obligatoire pour passer à l’étape suivante.
              </p>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="form-stack" data-testid="import-step-files">
            <div className="import-grid">
              <FileDropzone
                id="import-lrc"
                label="Sous-titres LRC ou SRT — obligatoires"
                description="Cliquez ou glissez un fichier .lrc synchronisé ou .srt (sous-titres horodatés)."
                accept=".lrc,.srt,text/plain,application/x-subrip,application/srt"
                file={lrcFile}
                onFile={(file) => void handleLrc(file)}
                error={lrcError}
                hint="Les emojis, symboles décoratifs et balises de style sont retirés automatiquement : seuls le texte et la ponctuation sont conservés. Les lignes servent aussi à aligner les syllabes sur la partition générée."
                testId="import-lrc-dropzone"
                disabled={isGenerating}
              />
            </div>

            <fieldset className="import-stems" data-testid="import-stems">
              <legend>Séparation voix / instrumental (optionnel, local)</legend>
              <p className="panel__hint" data-testid="import-stems-hint">
                Pour une partition fidèle, déposez les deux stems produits sur cet appareil par
                l’outil local <code>tools/chart separate</code> (Demucs avec poids locaux, ou repli
                explicite) : le stem voix sert à générer la partition et à suivre les paroles, le
                fichier audio principal (instrumental) est joué en session. Sans stem voix, la
                partition est générée depuis le mix avec un repli explicite — aucune séparation
                neuronale n’est prétendue. Aucun modèle n’est téléchargé ni embarqué dans le
                navigateur.
              </p>
              <div className="import-grid">
                <FileDropzone
                  id="import-vocal"
                  label="Stem voix isolé (optionnel)"
                  description="Fichier vocal.wav produit par la séparation, ou voix a cappella."
                  accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
                  file={vocalFile}
                  onFile={(file) => void handleVocal(file)}
                  error={vocalError}
                  testId="import-vocal-dropzone"
                  disabled={isGenerating}
                  hint="Décodé localement : ses échantillons PCM alimentent la partition (courbe F0) et l’alignement des paroles."
                />
                <FileDropzone
                  id="import-instrumental"
                  label="Stem instrumental distinct (optionnel)"
                  description="Fichier instrumental.wav à jouer en session s’il diffère de l’audio principal."
                  accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
                  file={instrumentalFile}
                  onFile={(file) => void handleInstrumental(file)}
                  error={instrumentalError}
                  testId="import-instrumental-dropzone"
                  disabled={isGenerating}
                  hint="Stocké séparément pour la lecture en session ; sans lui, l’audio principal est joué."
                />
              </div>
              {vocalDecoding || instrumentalDecoding ? (
                <p role="status" data-testid="import-stems-decoding">
                  Décodage et vérification des stems…
                </p>
              ) : null}
              {vocalInfo ? (
                <div
                  className="callout callout--success"
                  role="status"
                  data-testid="import-vocal-ok"
                >
                  Stem voix valide : <strong>{vocalInfo.name}</strong>, durée{' '}
                  <strong>{formatTime(vocalInfo.duration)}</strong>, {formatBytes(vocalInfo.size)}.
                </div>
              ) : null}
              {instrumentalInfo ? (
                <div
                  className="callout callout--success"
                  role="status"
                  data-testid="import-instrumental-ok"
                >
                  Stem instrumental valide : <strong>{instrumentalInfo.name}</strong>, durée{' '}
                  <strong>{formatTime(instrumentalInfo.duration)}</strong>,{' '}
                  {formatBytes(instrumentalInfo.size)}.
                </div>
              ) : null}
              <div
                className={`callout ${separationStatus.status === 'separated' ? 'callout--success' : 'callout--info'}`}
                role="status"
                data-testid="import-separation-status"
                data-separation-status={separationStatus.status}
              >
                {separationStatus.status === 'separated' ? (
                  <p>
                    <strong>Séparation réelle fournie.</strong> Partition depuis le stem voix,
                    lecture en session depuis{' '}
                    {instrumentalInfo
                      ? 'le stem instrumental fourni'
                      : 'l’audio principal (instrumental ou mix)'}
                    . La voix isolée n’est jamais jouée en lecture normale.
                  </p>
                ) : (
                  <p>
                    <strong>Repli explicite sur le mix.</strong> Aucun stem voix isolé fourni : la
                    partition sera générée depuis l’audio principal et la voix d’origine sera
                    entendue en session (pas de séparation neuronale).
                  </p>
                )}
              </div>
            </fieldset>

            <div className="callout callout--info" role="note" data-testid="import-generation-note">
              <p>
                La partition (notes cibles) est générée automatiquement à partir du{' '}
                {vocalInfo ? 'stem voix isolé' : 'mix'}, dans ce navigateur : aucun serveur, aucun
                envoi de fichier et aucun modèle externe. Le résultat reste approximatif si la voix
                est mixée avec un accompagnement.
              </p>
            </div>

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
                  disabled={isGenerating}
                  onClick={() => {
                    lrcToken.current += 1;
                    resetGeneration();
                    setLrcFile(null);
                    setLrcImported(null);
                    setLrcError(null);
                  }}
                >
                  Retirer les sous-titres
                </Button>
              </div>
            ) : !lrcError ? (
              <p className="ui-field__hint" data-testid="lrc-required">
                Les sous-titres LRC ou SRT sont obligatoires pour générer la partition.
              </p>
            ) : null}

            <div className="import-fields">
              <Field
                id="import-title"
                label="Titre de la chanson"
                value={title}
                required
                disabled={isGenerating}
                onChange={(event) => {
                  setTitleTouched(true);
                  setTitle(event.target.value);
                  setGeneratedChart(null);
                }}
                error={
                  titleTouched && title.trim().length === 0
                    ? 'Le titre de la chanson est obligatoire.'
                    : undefined
                }
                hint="Prérempli depuis les métadonnées LRC si elles sont renseignées ; modifiable avant l’enregistrement."
              />
              <Field
                id="import-artist"
                label="Artiste (optionnel)"
                value={artist}
                disabled={isGenerating}
                onChange={(event) => {
                  setArtistTouched(true);
                  setArtist(event.target.value);
                  setGeneratedChart(null);
                }}
                hint="Prérempli depuis les métadonnées LRC si elles sont renseignées."
              />
            </div>

            {generation.status === 'running' ? (
              <div
                className="import-generation"
                role="status"
                aria-live="polite"
                data-testid="import-generation"
              >
                <p className="import-generation__status" data-testid="import-generation-progress">
                  Génération de la partition… {Math.round(generation.progress.ratio * 100)} %
                </p>
                <progress
                  className="import-generation__bar"
                  max={100}
                  value={Math.round(generation.progress.ratio * 100)}
                  aria-label="Progression de la génération de la partition"
                  data-testid="import-generation-bar"
                />
                <p className="panel__hint" data-testid="import-generation-message">
                  {generation.progress.message}
                </p>
                <div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleCancelGeneration}
                    data-testid="import-generation-cancel"
                  >
                    Annuler la génération
                  </Button>
                </div>
              </div>
            ) : null}

            {generation.status === 'error' ? (
              <div
                className="callout callout--danger"
                role="alert"
                data-testid="import-generation-error"
              >
                <p>
                  <strong>Génération impossible.</strong> {generation.message}
                </p>
                <div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleGenerate()}
                    data-testid="import-generation-retry"
                  >
                    Réessayer la génération
                  </Button>
                </div>
              </div>
            ) : null}

            {generation.status === 'cancelled' ? (
              <div
                className="callout callout--info"
                role="status"
                data-testid="import-generation-cancelled"
              >
                <p>Génération annulée. Vous pouvez réessayer quand vous le souhaitez.</p>
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 3 && audioInfo && lrcImported && generatedChart ? (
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
                  {formatTime(generatedChart.duration)} ({generatedChart.duration} s)
                </dd>
              </div>
              <div>
                <dt>Notes cibles</dt>
                <dd data-testid="summary-notes">{generatedChart.notes.length} note(s)</dd>
              </div>
              <div>
                <dt>Sous-titres (LRC ou SRT)</dt>
                <dd data-testid="summary-lrc">
                  {`${lrcImported.format === 'srt' ? 'SRT' : 'LRC'} — ${lrcImported.parsed.lines.length} ligne(s) — ${formatBytes(lrcImported.size)}`}
                </dd>
              </div>
              <div>
                <dt>Audio (lecture)</dt>
                <dd data-testid="summary-audio">
                  {instrumentalInfo
                    ? `${instrumentalInfo.name} — ${formatBytes(instrumentalInfo.size)}`
                    : `${audioInfo.name} — ${formatBytes(audioInfo.size)}`}
                </dd>
              </div>
              <div>
                <dt>Séparation voix / instrumental</dt>
                <dd
                  data-testid="summary-separation"
                  data-separation-status={separationStatus.status}
                >
                  {separationStatus.status === 'separated'
                    ? `Réelle — voix ${vocalInfo?.name ?? '—'}${instrumentalInfo ? `, instrumental ${instrumentalInfo.name}` : ''}`
                    : 'Repli explicite sur le mix (aucun stem voix fourni)'}
                </dd>
              </div>
              {vocalInfo ? (
                <div>
                  <dt>Source de la partition</dt>
                  <dd data-testid="summary-chart-source">Stem voix isolé {vocalInfo.name}</dd>
                </div>
              ) : null}
              <div>
                <dt>Partition</dt>
                <dd data-testid="summary-chart">Générée automatiquement dans le navigateur</dd>
              </div>
              {generatedChart.alignment ? (
                <div>
                  <dt>Alignement syllabique</dt>
                  <dd data-testid="summary-alignment">
                    {formatAlignmentSummary(generatedChart.alignment)}
                  </dd>
                </div>
              ) : null}
            </dl>

            <div className="import-preview" data-testid="import-preview">
              <h3>Aperçu</h3>
              <p className="panel__hint">
                Première note à{' '}
                {generatedChart.notes[0]
                  ? `${generatedChart.notes[0].start} s (MIDI ${generatedChart.notes[0].midi})`
                  : 'aucune note'}
                {generatedChart.notes.length > 0
                  ? `, dernière fin à ${Math.max(...generatedChart.notes.map((note) => note.end))} s.`
                  : '.'}
              </p>
              {lrcImported.parsed.lines.length > 0 ? (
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
            <Button variant="secondary" onClick={goPrevious} disabled={saving || isGenerating}>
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
              onClick={() => void handleGenerate()}
              disabled={!canGenerate}
              data-testid="import-next-files"
            >
              {isGenerating
                ? 'Génération en cours…'
                : generation.status === 'error' || generation.status === 'cancelled'
                  ? 'Réessayer la génération'
                  : 'Générer la partition'}
            </Button>
          ) : null}
          {step === 3 ? (
            <Button
              onClick={() => void handleSave()}
              disabled={saving || !audioFile || !generatedChart || !lrcImported || stemsBusy}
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
