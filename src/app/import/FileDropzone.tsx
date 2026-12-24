import { useState, type DragEvent } from 'react';
import { formatBytes } from '../../library';

export interface FileDropzoneProps {
  id: string;
  label: string;
  description: string;
  accept: string;
  file: File | null;
  onFile: (file: File | null) => void;
  error?: string | null;
  hint?: string;
  testId?: string;
  disabled?: boolean;
}

/** Zone de dépôt clavier/souris : sélection par clic ou glisser-déposer. */
export function FileDropzone({
  id,
  label,
  description,
  accept,
  file,
  onFile,
  error,
  hint,
  testId,
  disabled = false,
}: FileDropzoneProps) {
  const [dragging, setDragging] = useState(false);
  const descriptionId = `${id}-description`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [descriptionId, error ? errorId : hintId].filter(Boolean).join(' ');

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    setDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (dropped) onFile(dropped);
  };

  return (
    <div className={`import-dropzone${dragging ? ' import-dropzone--dragging' : ''}`}>
      <div
        className="import-dropzone__area"
        data-testid={testId}
        data-dragging={dragging ? 'true' : 'false'}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <label htmlFor={id} className="import-dropzone__label">
          {label}
        </label>
        <p id={descriptionId} className="import-dropzone__description">
          {description}
        </p>
        <input
          id={id}
          type="file"
          accept={accept}
          className="import-dropzone__input"
          disabled={disabled}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            const selected = event.target.files?.[0] ?? null;
            onFile(selected);
            event.target.value = '';
          }}
        />
        {file ? (
          <p className="import-dropzone__file" data-testid={testId ? `${testId}-file` : undefined}>
            Fichier sélectionné : <strong>{file.name}</strong> ({formatBytes(file.size)})
          </p>
        ) : (
          <p className="import-dropzone__empty">Aucun fichier sélectionné.</p>
        )}
      </div>
      {error ? (
        <p id={errorId} className="ui-field__error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="ui-field__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
