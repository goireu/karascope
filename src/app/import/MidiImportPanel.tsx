import { useState } from 'react';
import { applyMidiNotesToChart, parseMidiFile, type ParsedMidiFile } from '../../import';
import type { Chart } from '../../song/types';
import { Button, Field, Select } from '../../ui';
import { FileDropzone } from './FileDropzone';

export interface MidiImportPanelProps {
  /** Partition courante (obligatoire pour appliquer les notes MIDI). */
  chart: Chart | null;
  /** Appelée avec la partition mise à jour quand les notes MIDI sont appliquées. */
  onApplyChart: (chart: Chart) => void;
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

/**
 * Import MIDI optionnel de la mélodie : choix de la piste non percussive,
 * offset, aperçu en secondes et application des notes cibles à la partition.
 */
export function MidiImportPanel({ chart, onApplyChart }: MidiImportPanelProps) {
  const [midiFile, setMidiFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedMidiFile | null>(null);
  const [trackIndex, setTrackIndex] = useState<number | null>(null);
  const [offsetDraft, setOffsetDraft] = useState('0');
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);

  const offset = Number(offsetDraft);
  const offsetValid = offsetDraft.trim().length > 0 && Number.isFinite(offset);

  let preview: { count: number; firstStart: number; lastEnd: number } | null = null;
  let previewError: string | null = null;
  if (parsed && trackIndex !== null && offsetValid) {
    try {
      const notes = parsed.extractNotes(trackIndex, offset);
      preview = {
        count: notes.length,
        firstStart: notes[0]?.start ?? 0,
        lastEnd: notes[notes.length - 1]?.end ?? 0,
      };
    } catch (caught) {
      previewError = errorText(caught, 'Impossible de convertir cette piste MIDI en notes.');
    }
  }

  const handleFile = async (file: File | null) => {
    setError(null);
    setApplied(null);
    setParsed(null);
    setTrackIndex(null);
    setMidiFile(file);
    if (!file) return;
    try {
      const result = await parseMidiFile(file);
      setParsed(result);
      setTrackIndex(result.defaultTrackIndex);
    } catch (caught) {
      setError(
        errorText(
          caught,
          "Le fichier MIDI n'a pas pu être analysé. Vérifiez qu'il s'agit d'un fichier .mid valide.",
        ),
      );
    }
  };

  const handleApply = () => {
    setError(null);
    setApplied(null);
    if (!chart) {
      setError('Chargez d’abord une partition chart.json valide avant d’appliquer les notes MIDI.');
      return;
    }
    if (!parsed || trackIndex === null) {
      setError('Choisissez un fichier MIDI et une piste de mélodie.');
      return;
    }
    if (!offsetValid) {
      setError('L’offset MIDI doit être un nombre fini en secondes.');
      return;
    }
    try {
      const notes = parsed.extractNotes(trackIndex, offset);
      const nextChart = applyMidiNotesToChart(chart, notes);
      onApplyChart(nextChart);
      setApplied(`${nextChart.notes.length} note(s) MIDI appliquée(s) à la partition.`);
    } catch (caught) {
      setError(errorText(caught, "Les notes MIDI n'ont pas pu être appliquées à la partition."));
    }
  };

  return (
    <section
      className="import-midi"
      aria-labelledby="import-midi-title"
      data-testid="import-midi-panel"
    >
      <div className="panel__header">
        <div>
          <p className="eyebrow">Optionnel</p>
          <h3 id="import-midi-title">Import MIDI de la mélodie</h3>
        </div>
      </div>
      <p className="callout callout--warning" role="note" data-testid="import-midi-rhythm-note">
        <strong>Important :</strong> le fichier MIDI doit suivre le rythme de l’enregistrement audio
        (même tempo et même synchronisation). Karascope convertit les ticks et les changements de
        tempo en secondes, mais n’effectue aucun alignement automatique : ajustez l’offset
        manuellement si nécessaire.
      </p>

      <FileDropzone
        id="import-midi"
        label="Fichier MIDI (.mid, .midi) (optionnel)"
        description="Cliquez ou glissez le fichier MIDI de la mélodie."
        accept=".mid,.midi,audio/midi,audio/x-midi"
        file={midiFile}
        onFile={(file) => void handleFile(file)}
        error={error && !parsed ? error : null}
        testId="import-midi-dropzone"
      />

      {parsed ? (
        <div className="form-stack">
          <Select
            id="import-midi-track"
            label="Piste de mélodie (non percussive)"
            value={trackIndex === null ? '' : String(trackIndex)}
            onChange={(event) => {
              const value = Number(event.target.value);
              setTrackIndex(Number.isFinite(value) ? value : null);
              setApplied(null);
            }}
            options={parsed.tracks.map((track) => ({
              value: String(track.trackIndex),
              label: track.label,
            }))}
            hint="Règle de présélection : piste dont le nom évoque la mélodie (melody, lead, voix…), sinon la piste non percussive avec le plus de notes."
          />
          <Field
            id="import-midi-offset"
            label="Offset MIDI (secondes)"
            type="number"
            inputMode="decimal"
            step={0.01}
            value={offsetDraft}
            onChange={(event) => {
              setOffsetDraft(event.target.value);
              setApplied(null);
            }}
            hint="Un offset positif décale la mélodie plus tard dans l’audio ; un offset négatif l’avance (les temps négatifs sont ramenés à 0 s)."
          />
          <div
            className="import-midi__preview"
            data-testid="import-midi-preview"
            aria-live="polite"
          >
            {preview ? (
              <p>
                Aperçu : <strong>{preview.count} note(s)</strong>, début à{' '}
                <strong>{preview.firstStart.toFixed(2)} s</strong>, fin à{' '}
                <strong>{preview.lastEnd.toFixed(2)} s</strong>
                {chart ? ` (durée de la partition : ${chart.duration.toFixed(2)} s).` : '.'}
              </p>
            ) : previewError ? (
              <p className="ui-field__error" role="alert">
                {previewError}
              </p>
            ) : (
              <p className="panel__hint">Saisissez un offset valide pour afficher l’aperçu.</p>
            )}
          </div>
          <div>
            <Button onClick={handleApply} data-testid="import-midi-apply">
              Appliquer les notes MIDI à la partition
            </Button>
          </div>
        </div>
      ) : null}

      {parsed && error ? (
        <p className="ui-field__error" role="alert" data-testid="import-midi-error">
          {error}
        </p>
      ) : null}
      {applied ? (
        <p className="callout callout--success" role="status" data-testid="import-midi-applied">
          {applied}
        </p>
      ) : null}
    </section>
  );
}
