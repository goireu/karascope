import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  deleteLibrarySong,
  formatBytes,
  demoLibraryCard,
  loadLibrary,
  sessionUrlForSong,
  type LibraryData,
  type LibraryOptions,
  type LibrarySongCard,
} from '../../library';
import { Button, buttonClassName, Modal } from '../../ui';
import { IconArrowRight, IconMic, IconNote } from '../shell/icons';
import { formatTime } from '../session/format';
import { StorageGauge } from './StorageGauge';

export interface LibrarySectionProps {
  /** Fabrique de stockage remplaçable dans les tests. */
  storageFactory?: LibraryOptions['storageFactory'];
  /** API d'estimation remplaçable dans les tests. */
  storageManager?: LibraryOptions['storageManager'];
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

function SongCard({
  song,
  onDelete,
}: {
  song: LibrarySongCard;
  onDelete?: (song: LibrarySongCard) => void;
}) {
  const titleId = `song-title-${song.id}`;
  const artist = song.artist?.trim().length ? song.artist : 'Artiste inconnu';
  const durationLabel = formatTime(song.duration);
  return (
    <article
      className={`song-card${song.isDemo ? ' song-card--demo' : ''}`}
      data-testid={`library-card-${song.id}`}
      aria-labelledby={titleId}
    >
      <div className="song-card__head">
        <span className={`pill${song.isDemo ? ' pill--demo' : ''}`}>
          {song.isDemo ? 'Démo épinglée' : 'Chanson importée'}
        </span>
        {song.hasLrc ? <span className="pill pill--muted">LRC</span> : null}
        {song.hasVocal ? (
          <span className="pill pill--muted" data-testid={`library-vocal-${song.id}`}>
            Voix isolée
          </span>
        ) : null}
        {song.hasInstrumental ? (
          <span className="pill pill--muted" data-testid={`library-instrumental-${song.id}`}>
            Instrumental
          </span>
        ) : null}
        {song.separation?.status === 'fallback' ? (
          <span className="pill pill--muted" data-testid={`library-fallback-${song.id}`}>
            Repli mix
          </span>
        ) : null}
      </div>
      <div className="song-card__body">
        <h3 id={titleId} className="song-card__title">
          {song.title}
        </h3>
        <p className="song-card__artist">{artist}</p>
        <dl className="song-card__meta">
          <div>
            <dt>Durée</dt>
            <dd aria-label={`Durée : ${durationLabel}`}>{durationLabel}</dd>
          </div>
          {!song.isDemo ? (
            <div>
              <dt>Taille</dt>
              <dd>
                {formatBytes(song.audioSize + (song.vocalSize ?? 0) + (song.instrumentalSize ?? 0))}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
      <div className="song-card__actions">
        <Link
          to={sessionUrlForSong(song.id)}
          className={buttonClassName('primary')}
          aria-label={`Chanter ${song.title}`}
        >
          <IconMic size={18} />
          Chanter
        </Link>
        {song.isDemo ? (
          <span className="song-card__pinned">Toujours disponible, non supprimable</span>
        ) : onDelete ? (
          <Button
            variant="secondary"
            onClick={() => onDelete(song)}
            aria-label={`Supprimer ${song.title}`}
          >
            Supprimer
          </Button>
        ) : null}
      </div>
    </article>
  );
}

/**
 * Bibliothèque locale de l'accueil : démo épinglée, chansons importées,
 * suppression confirmée, jauge d'espace et états chargement / vide / erreur.
 */
export function LibrarySection({ storageFactory, storageManager }: LibrarySectionProps = {}) {
  const [data, setData] = useState<LibraryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LibrarySongCard | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const loadToken = useRef(0);

  const fetchLibrary = useCallback(async () => {
    const token = ++loadToken.current;
    try {
      const loaded = await loadLibrary({ storageFactory, storageManager });
      if (token !== loadToken.current) return;
      setData(loaded);
      setError(null);
    } catch (caught) {
      if (token !== loadToken.current) return;
      setError(
        errorMessage(
          caught,
          'Impossible de charger la bibliothèque locale depuis le stockage du navigateur.',
        ),
      );
    } finally {
      if (token === loadToken.current) setLoading(false);
    }
  }, [storageFactory, storageManager]);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    void fetchLibrary();
  }, [fetchLibrary]);

  useEffect(() => {
    const token = ++loadToken.current;
    let active = true;
    void loadLibrary({ storageFactory, storageManager }).then(
      (loaded) => {
        if (!active || token !== loadToken.current) return;
        setData(loaded);
        setError(null);
        setLoading(false);
      },
      (caught: unknown) => {
        if (!active || token !== loadToken.current) return;
        setError(
          errorMessage(
            caught,
            'Impossible de charger la bibliothèque locale depuis le stockage du navigateur.',
          ),
        );
        setLoading(false);
      },
    );
    return () => {
      active = false;
      loadToken.current += 1;
    };
  }, [storageFactory, storageManager]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteLibrarySong(deleteTarget.id, { storageFactory });
      setDeleteTarget(null);
      await reload();
    } catch (caught) {
      setDeleteError(
        errorMessage(caught, "La chanson n'a pas pu être supprimée du stockage local. Réessayez."),
      );
    } finally {
      setDeleting(false);
    }
  };

  const demo = data?.demo ?? demoLibraryCard();
  const imported = data?.imported ?? [];

  return (
    <section
      className="section library-section"
      aria-labelledby="library-title"
      data-testid="library-section"
      data-library-state={error ? 'error' : loading ? 'loading' : 'ready'}
    >
      <div className="section__head section__head--row">
        <div>
          <p className="eyebrow">
            <IconNote size={16} />
            Bibliothèque locale
          </p>
          <h2 id="library-title">Vos chansons, sur cet appareil</h2>
          <p className="section__lead">
            La démo reste toujours disponible. Importez vos propres audios, paroles LRC et
            partitions : tout reste dans le stockage de votre navigateur.
          </p>
        </div>
        <Link to="/import" className={buttonClassName('primary')}>
          Importer une chanson
          <IconArrowRight size={16} />
        </Link>
      </div>

      <div className="library-toolbar">
        {data ? (
          <StorageGauge usage={data.usage} testId="library-storage-gauge" compact />
        ) : (
          <p className="panel__hint">Estimation de l’espace utilisé en cours…</p>
        )}
        <Link to="/stockage" className={buttonClassName('ghost', 'sm')}>
          Gérer le stockage
        </Link>
      </div>

      {loading ? (
        <p className="library-state" role="status" data-testid="library-loading">
          Chargement de la bibliothèque locale…
        </p>
      ) : null}

      {error ? (
        <div
          className="callout callout--danger library-error"
          role="alert"
          data-testid="library-error"
        >
          <p>
            <strong>Bibliothèque indisponible.</strong> {error}
          </p>
          <Button onClick={() => void reload()} data-testid="library-retry">
            Réessayer
          </Button>
        </div>
      ) : null}

      <div className="library-grid">
        <SongCard song={demo} />
        {imported.map((song) => (
          <SongCard
            key={song.id}
            song={song}
            onDelete={(target) => {
              setDeleteError(null);
              setDeleteTarget(target);
            }}
          />
        ))}
      </div>

      {!loading && !error && imported.length === 0 ? (
        <div className="library-empty" data-testid="library-empty">
          <p>
            Aucune chanson importée pour l’instant. La démo reste disponible ci-dessus ; importez
            votre premier morceau pour chanter avec votre propre audio et votre partition.
          </p>
          <Link to="/import" className={buttonClassName('secondary')}>
            Importer ma première chanson
          </Link>
        </div>
      ) : null}

      <Modal
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title="Supprimer cette chanson ?"
        description={
          deleteTarget
            ? `La chanson « ${deleteTarget.title} » et tous ses fichiers locaux (audio, paroles LRC et partition) seront supprimés de cet appareil.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Annuler
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleConfirmDelete()}
              disabled={deleting}
              data-testid="confirm-delete-song"
            >
              {deleting ? 'Suppression…' : 'Supprimer définitivement'}
            </Button>
          </>
        }
      >
        <p>Cette action est définitive et libère l’espace occupé par le fichier audio.</p>
        {deleteError ? (
          <p className="ui-field__error" role="alert">
            {deleteError}
          </p>
        ) : null}
      </Modal>
    </section>
  );
}
