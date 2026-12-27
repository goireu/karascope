import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  cleanupOrphanFiles,
  formatBytes,
  formatPercent,
  loadStorageOverview,
  removeStoredSong,
  sessionUrlForSong,
  storageErrorMessage,
  type LibrarySongCard,
  type StorageManagementOptions,
  type StorageOverview,
} from '../../library';
import { Button, buttonClassName, Modal } from '../../ui';
import { StorageGauge } from '../library/StorageGauge';
import { IconArrowRight, IconInfo } from '../shell/icons';

export interface StoragePageProps {
  /** Fabrique de stockage remplaçable dans les tests. */
  storageFactory?: StorageManagementOptions['storageFactory'];
  /** API d'estimation remplaçable dans les tests. */
  storageManager?: StorageManagementOptions['storageManager'];
}

function SongRow({
  song,
  onDelete,
}: {
  song: LibrarySongCard;
  onDelete?: (song: LibrarySongCard) => void;
}) {
  const artist = song.artist?.trim().length ? song.artist : 'Artiste inconnu';
  return (
    <tr data-testid={`storage-song-${song.id}`}>
      <td>
        <div className="storage-song-name">
          <strong>{song.title}</strong>
          <span className="storage-song-artist">{artist}</span>
        </div>
      </td>
      <td>
        <div className="storage-badges">
          {song.isDemo ? <span className="pill pill--demo">Démo</span> : null}
          <span className="pill pill--muted">Audio</span>
          {song.hasVocal ? (
            <span className="pill pill--muted" data-testid={`storage-vocal-${song.id}`}>
              Voix isolée
            </span>
          ) : null}
          {song.hasInstrumental ? (
            <span className="pill pill--muted" data-testid={`storage-instrumental-${song.id}`}>
              Instrumental
            </span>
          ) : null}
          {song.hasLrc ? <span className="pill pill--muted">LRC</span> : null}
          <span className="pill pill--muted">Partition</span>
        </div>
      </td>
      <td className="storage-size" data-testid={`storage-size-${song.id}`}>
        {formatBytes(song.audioSize + (song.vocalSize ?? 0) + (song.instrumentalSize ?? 0))}
      </td>
      <td>
        <div className="storage-row-actions">
          <Link
            to={sessionUrlForSong(song.id)}
            className={buttonClassName('ghost', 'sm')}
            aria-label={`Chanter ${song.title}`}
          >
            Chanter
          </Link>
          {song.isDemo ? (
            <span className="storage-fixed" data-testid="storage-demo-fixed">
              Non supprimable — démo épinglée
            </span>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onDelete?.(song)}
              aria-label={`Supprimer ${song.title}`}
              data-testid={`storage-delete-${song.id}`}
            >
              Supprimer
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

/**
 * Gestion détaillée du stockage local : espace estimé (API ou repli sur les blobs),
 * taille par chanson, suppression complète confirmée, contrôle et nettoyage des
 * blobs orphelins, et conseils français pour libérer de l'espace.
 */
export function StoragePage({ storageFactory, storageManager }: StoragePageProps = {}) {
  const [data, setData] = useState<StorageOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LibrarySongCard | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [orphanDialogOpen, setOrphanDialogOpen] = useState(false);
  const [orphanBusy, setOrphanBusy] = useState(false);
  const [orphanError, setOrphanError] = useState<string | null>(null);
  const loadToken = useRef(0);

  const refresh = useCallback(async () => {
    const token = ++loadToken.current;
    setLoading(true);
    try {
      const loaded = await loadStorageOverview({ storageFactory, storageManager });
      if (token !== loadToken.current) return;
      setData(loaded);
      setError(null);
    } catch (caught) {
      if (token !== loadToken.current) return;
      setError(
        storageErrorMessage(
          caught,
          'Impossible de lire l’espace de stockage local depuis le navigateur.',
        ),
      );
    } finally {
      if (token === loadToken.current) setLoading(false);
    }
  }, [storageFactory, storageManager]);

  useEffect(() => {
    const token = ++loadToken.current;
    let active = true;
    void loadStorageOverview({ storageFactory, storageManager }).then(
      (loaded) => {
        if (!active || token !== loadToken.current) return;
        setData(loaded);
        setError(null);
        setLoading(false);
      },
      (caught: unknown) => {
        if (!active || token !== loadToken.current) return;
        setError(
          storageErrorMessage(
            caught,
            'Impossible de lire l’espace de stockage local depuis le navigateur.',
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

  const openDeleteDialog = (song: LibrarySongCard) => {
    setDeleteError(null);
    setStatusMessage(null);
    setDeleteTarget(song);
  };

  const closeDeleteDialog = () => {
    if (deleteBusy) return;
    setDeleteTarget(null);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await removeStoredSong(deleteTarget.id, { storageFactory });
      const deletedTitle = deleteTarget.title;
      setDeleteTarget(null);
      await refresh();
      setStatusMessage(
        `La chanson « ${deletedTitle} » a été supprimée : métadonnées, audio, paroles LRC et partition ont été effacés de cet appareil.`,
      );
    } catch (caught) {
      setDeleteError(
        storageErrorMessage(
          caught,
          'La chanson n’a pas pu être supprimée du stockage local. Réessayez.',
        ),
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  const openOrphanDialog = () => {
    setOrphanError(null);
    setStatusMessage(null);
    setOrphanDialogOpen(true);
  };

  const closeOrphanDialog = () => {
    if (orphanBusy) return;
    setOrphanDialogOpen(false);
    setOrphanError(null);
  };

  const confirmOrphanCleanup = async () => {
    const orphans = data?.orphans ?? [];
    if (orphans.length === 0) {
      setOrphanDialogOpen(false);
      return;
    }
    setOrphanBusy(true);
    setOrphanError(null);
    try {
      const deleted = await cleanupOrphanFiles(
        orphans.map((orphan) => orphan.songId),
        { storageFactory },
      );
      const freedBytes = orphans.reduce((total, orphan) => total + orphan.size, 0);
      setOrphanDialogOpen(false);
      await refresh();
      setStatusMessage(
        `${deleted} fichier${deleted > 1 ? 's' : ''} orphelin${deleted > 1 ? 's' : ''} supprimé${deleted > 1 ? 's' : ''} (${formatBytes(freedBytes)} libérés). Les chansons valides n’ont pas été modifiées.`,
      );
    } catch (caught) {
      setOrphanError(
        storageErrorMessage(
          caught,
          'Les fichiers orphelins n’ont pas pu être supprimés. Réessayez.',
        ),
      );
    } finally {
      setOrphanBusy(false);
    }
  };

  const songs = data ? [data.demo, ...data.imported] : [];
  const songsBytes = songs.reduce(
    (total, song) => total + song.audioSize + (song.vocalSize ?? 0) + (song.instrumentalSize ?? 0),
    0,
  );
  const orphanBytes = (data?.orphans ?? []).reduce((total, orphan) => total + orphan.size, 0);
  const ratio = data?.usage.ratio ?? null;
  const nearFull = ratio !== null && ratio >= 0.9;

  return (
    <div className="page storage-page" data-testid="storage-page">
      <header className="page-head">
        <p className="eyebrow">Données locales</p>
        <h1>Stockage</h1>
        <p className="page-head__lead">
          Consultez l’espace occupé par Karascope dans ce navigateur, la taille de chaque chanson et
          les fichiers audio éventuellement laissés sans chanson. Tout reste sur cet appareil.
        </p>
      </header>

      <div className="callout callout--info" role="note">
        <strong>Estimation indicative.</strong> L’estimation du navigateur inclut aussi son cache et
        varie selon le navigateur ; la somme locale des blobs audio est toujours affichée pour vous
        aider à décider quoi supprimer.
      </div>

      {statusMessage ? (
        <p
          className="callout callout--success storage-status"
          role="status"
          data-testid="storage-status"
        >
          {statusMessage}
        </p>
      ) : null}

      {error ? (
        <div className="callout callout--danger" role="alert" data-testid="storage-error">
          <p>
            <strong>Stockage indisponible.</strong> {error}
          </p>
          <Button variant="secondary" onClick={() => void refresh()} data-testid="storage-retry">
            Réessayer
          </Button>
        </div>
      ) : null}

      {loading && !data ? (
        <p className="library-state" role="status" data-testid="storage-loading">
          Lecture de l’espace de stockage local…
        </p>
      ) : null}

      {data ? (
        <>
          <section className="panel storage-overview" aria-labelledby="storage-overview-title">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Espace utilisé</p>
                <h2 id="storage-overview-title">Vue d’ensemble</h2>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refresh()}
                disabled={loading}
                data-testid="storage-refresh"
              >
                {loading ? 'Actualisation…' : 'Actualiser l’estimation'}
              </Button>
            </div>
            <StorageGauge usage={data.usage} testId="storage-gauge" />
            <p className="panel__hint" data-testid="storage-local-breakdown">
              Fichiers audio de la bibliothèque : {formatBytes(songsBytes)}. Fichiers orphelins :{' '}
              {formatBytes(orphanBytes)}. La démo intégrée n’occupe de l’espace local que si elle
              est enregistrée dans IndexedDB.
            </p>
            {nearFull ? (
              <div
                className="callout callout--warning storage-quota-warning"
                role="status"
                data-testid="storage-quota-warning"
              >
                <strong>Espace presque plein ({formatPercent(ratio)}).</strong> Supprimez une
                chanson importée inutilisée ou nettoyez les fichiers orphelins ci-dessous pour
                libérer de la place avant d’importer un nouvel audio.
              </div>
            ) : null}
          </section>

          <section className="panel" aria-labelledby="storage-songs-title">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Bibliothèque</p>
                <h2 id="storage-songs-title">Chansons et taille sur cet appareil</h2>
              </div>
            </div>
            <div className="storage-table-wrap">
              <table className="storage-table">
                <caption className="ui-visually-hidden">
                  Chansons stockées, contenu et taille du fichier audio
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Chanson</th>
                    <th scope="col">Contenu</th>
                    <th scope="col">Taille</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {songs.map((song) => (
                    <SongRow key={song.id} song={song} onDelete={openDeleteDialog} />
                  ))}
                </tbody>
              </table>
            </div>
            <p className="panel__hint">
              Supprimer une chanson importée efface dans une même transaction ses métadonnées
              (titre, artiste, partition et paroles LRC) et son blob audio. La démo épinglée reste
              toujours disponible et ne peut pas être supprimée ici.
            </p>
          </section>

          <section className="panel" aria-labelledby="storage-orphans-title">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Nettoyage</p>
                <h2 id="storage-orphans-title">Fichiers orphelins</h2>
              </div>
            </div>
            <p className="panel__hint">
              Un fichier orphelin est un blob audio présent sans chanson correspondante, par exemple
              après une interruption. Le contrôle ne supprime rien automatiquement ; vous vérifiez
              la liste puis confirmez le nettoyage.
            </p>
            {data.orphans.length === 0 ? (
              <p className="callout callout--info" role="status" data-testid="orphans-empty">
                Aucun fichier orphelin détecté.
              </p>
            ) : (
              <>
                <p data-testid="storage-orphans-total">
                  {data.orphans.length} fichier{data.orphans.length > 1 ? 's' : ''} orphelin
                  {data.orphans.length > 1 ? 's' : ''} détecté{data.orphans.length > 1 ? 's' : ''} (
                  {formatBytes(orphanBytes)}).
                </p>
                <ul className="orphan-list" data-testid="orphan-list">
                  {data.orphans.map((orphan) => (
                    <li
                      key={orphan.songId}
                      className="orphan-item"
                      data-testid={`orphan-${orphan.songId}`}
                    >
                      <span>
                        Blob orphelin <code>{orphan.songId}</code>
                      </span>
                      <span>{formatBytes(orphan.size)}</span>
                    </li>
                  ))}
                </ul>
                <div className="storage-orphan-actions">
                  <Button
                    variant="danger"
                    onClick={openOrphanDialog}
                    data-testid="open-orphans-cleanup"
                  >
                    Nettoyer les fichiers orphelins
                  </Button>
                </div>
              </>
            )}
          </section>

          <section className="panel" aria-labelledby="storage-help-title">
            <div className="panel__header">
              <div>
                <p className="eyebrow">Quota</p>
                <h2 id="storage-help-title">Libérer de l’espace</h2>
              </div>
            </div>
            <p data-testid="storage-quota-help">
              <IconInfo size={16} /> En cas d’erreur de quota ou d’espace presque plein, supprimez
              une chanson importée inutilisée ou nettoyez les fichiers orphelins après vérification,
              puis réessayez l’import. Vous pouvez aussi effacer les données de ce site dans les
              réglages du navigateur, ou télécharger à nouveau vos fichiers originaux conservés sur
              votre ordinateur. La démo intégrée est épinglée et n’est pas supprimable depuis cette
              page.
            </p>
          </section>
        </>
      ) : null}

      <div className="page-actions">
        <Link to="/reglages" className={buttonClassName('secondary')}>
          Ouvrir les Réglages
          <IconArrowRight size={16} />
        </Link>
        <Link to="/" className={buttonClassName('ghost')}>
          Retour à l’accueil
        </Link>
      </div>

      <Modal
        open={deleteTarget !== null}
        onClose={closeDeleteDialog}
        title="Supprimer cette chanson ?"
        description={
          deleteTarget
            ? `La chanson « ${deleteTarget.title} » et tous ses fichiers locaux (métadonnées, partition, paroles LRC et audio) seront supprimés de cet appareil.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeDeleteDialog} disabled={deleteBusy}>
              Annuler
            </Button>
            <Button
              variant="danger"
              onClick={() => void confirmDelete()}
              disabled={deleteBusy}
              data-testid="confirm-storage-delete"
            >
              {deleteBusy ? 'Suppression…' : 'Supprimer définitivement'}
            </Button>
          </>
        }
      >
        <p>
          Cette action est définitive et met à jour le total utilisé. Les fichiers originaux de
          votre ordinateur ne sont pas touchés.
        </p>
        {deleteError ? (
          <p className="ui-field__error" role="alert" data-testid="storage-delete-error">
            {deleteError}
          </p>
        ) : null}
      </Modal>

      <Modal
        open={orphanDialogOpen}
        onClose={closeOrphanDialog}
        title="Nettoyer les fichiers orphelins ?"
        description={
          data
            ? `${data.orphans.length} blob${data.orphans.length > 1 ? 's' : ''} orphelin${data.orphans.length > 1 ? 's' : ''} (${formatBytes(orphanBytes)}) seront supprimés.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeOrphanDialog} disabled={orphanBusy}>
              Annuler
            </Button>
            <Button
              variant="danger"
              onClick={() => void confirmOrphanCleanup()}
              disabled={orphanBusy}
              data-testid="confirm-orphans-cleanup"
            >
              {orphanBusy ? 'Nettoyage…' : 'Supprimer les fichiers orphelins'}
            </Button>
          </>
        }
      >
        <p>
          Seuls les blobs sans chanson correspondante seront effacés. Les chansons valides, leurs
          partitions et leurs paroles restent intactes.
        </p>
        {orphanError ? (
          <p className="ui-field__error" role="alert" data-testid="storage-orphan-error">
            {orphanError}
          </p>
        ) : null}
      </Modal>
    </div>
  );
}
