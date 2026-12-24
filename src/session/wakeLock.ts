/**
 * Écran allumé pendant la session (Screen Wake Lock API).
 * La demande peut échouer (navigateur absent, contexte non sécurisé, page masquée,
 * batterie faible) sans jamais bloquer la session : toutes les erreurs sont absorbées.
 */

export interface WakeLockSentinelLike {
  released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: string, listener: () => void): void;
}

export interface WakeLockNavigatorLike {
  wakeLock?: {
    request(type: 'screen'): Promise<WakeLockSentinelLike>;
  };
}

export interface ScreenWakeLockOptions {
  navigator?: WakeLockNavigatorLike | null;
  isVisible?: () => boolean;
}

/** Contrat minimal utilisé par le contrôleur de session (remplaçable en test). */
export interface SessionWakeLock {
  /** Demande le verrou ; retourne true s'il est actif, false en cas d'échec ou d'absence. */
  request(): Promise<boolean>;
  /** Libère le verrou s'il est actif ; ne lève jamais. */
  release(): Promise<void>;
  isActive(): boolean;
}

function defaultNavigator(): WakeLockNavigatorLike | null {
  try {
    if (typeof navigator === 'undefined') return null;
    return navigator as unknown as WakeLockNavigatorLike;
  } catch {
    return null;
  }
}

function defaultIsVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden' && !document.hidden;
}

export class ScreenWakeLock implements SessionWakeLock {
  private readonly navigatorRef: WakeLockNavigatorLike | null;
  private readonly isVisible: () => boolean;
  private sentinel: WakeLockSentinelLike | null = null;
  private active = false;
  private pending: Promise<boolean> | null = null;

  constructor(options: ScreenWakeLockOptions = {}) {
    this.navigatorRef = options.navigator === undefined ? defaultNavigator() : options.navigator;
    this.isVisible = options.isVisible ?? defaultIsVisible;
  }

  isActive(): boolean {
    return this.active;
  }

  async request(): Promise<boolean> {
    if (this.active) return true;
    if (this.pending) return this.pending;
    if (!this.isVisible()) return false;
    const wakeLock = this.navigatorRef?.wakeLock;
    if (!wakeLock || typeof wakeLock.request !== 'function') return false;
    this.pending = (async () => {
      try {
        const sentinel = await wakeLock.request('screen');
        this.sentinel = sentinel;
        this.active = true;
        try {
          sentinel.addEventListener?.('release', () => {
            if (this.sentinel === sentinel) {
              this.sentinel = null;
              this.active = false;
            }
          });
        } catch {
          // Certaines implémentations n'exposent pas l'événement release.
        }
        return true;
      } catch {
        this.sentinel = null;
        this.active = false;
        return false;
      } finally {
        this.pending = null;
      }
    })();
    return this.pending;
  }

  async release(): Promise<void> {
    const sentinel = this.sentinel;
    this.sentinel = null;
    this.active = false;
    if (!sentinel) return;
    try {
      await sentinel.release();
    } catch {
      // Le verrou a déjà pu être libéré par le navigateur.
    }
  }
}

export function createScreenWakeLock(options: ScreenWakeLockOptions = {}): ScreenWakeLock {
  return new ScreenWakeLock(options);
}
