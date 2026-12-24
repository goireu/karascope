import type { SessionController } from '../../session/controller';

/**
 * Sémantique unique de « Recommencer » (bouton et touche R) :
 * - depuis ended : réinitialise puis relance le compte à rebours (Rejouer) ;
 * - depuis playing/paused : revient au début et reprend la lecture ;
 * - depuis ready : démarre la session depuis le début ;
 * - depuis loading/error/countdown : sans effet.
 */
export function restartSession(controller: SessionController): void {
  const status = controller.getSnapshot().status;
  if (status === 'loading' || status === 'error' || status === 'countdown') return;
  if (status === 'ended') {
    void controller.replay();
    return;
  }
  controller.seek(0);
  if (status === 'paused') void controller.resume();
  else if (status === 'ready') void controller.start();
}
