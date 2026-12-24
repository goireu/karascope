/**
 * Détection de fonctionnalités navigateur par présence d'API, jamais par agent
 * utilisateur. Sert à afficher un message français et une recommandation de
 * navigateur lorsqu'une capacité nécessaire manque.
 */

export type CapabilityKey =
  'audioContext' | 'microphone' | 'audioWorklet' | 'canvas2d' | 'serviceWorker' | 'wakeLock';

export interface BrowserCapabilities {
  audioContext: boolean;
  microphone: boolean;
  audioWorklet: boolean;
  canvas2d: boolean;
  serviceWorker: boolean;
  wakeLock: boolean;
}

export interface CapabilityIssue {
  key: CapabilityKey;
  message: string;
}

export interface CapabilityEnvironment {
  audioContext?: unknown;
  webkitAudioContext?: unknown;
  audioWorkletNode?: unknown;
  mediaDevices?: { getUserMedia?: unknown };
  canvasGetContext?: unknown;
  serviceWorker?: unknown;
  wakeLock?: unknown;
}

function safeRead<T>(reader: () => T): T | undefined {
  try {
    return reader();
  } catch {
    return undefined;
  }
}

/** Lit l'environnement global sans jamais lever si une API est absente ou bloquée. */
export function readCapabilityEnvironment(): CapabilityEnvironment {
  const scope = globalThis as unknown as {
    AudioContext?: unknown;
    webkitAudioContext?: unknown;
    AudioWorkletNode?: unknown;
    HTMLCanvasElement?: { prototype?: { getContext?: unknown } };
    navigator?: {
      mediaDevices?: { getUserMedia?: unknown };
      serviceWorker?: unknown;
      wakeLock?: unknown;
    };
  };
  return {
    audioContext: safeRead(() => scope.AudioContext),
    webkitAudioContext: safeRead(() => scope.webkitAudioContext),
    audioWorkletNode: safeRead(() => scope.AudioWorkletNode),
    mediaDevices: safeRead(() => scope.navigator?.mediaDevices),
    canvasGetContext: safeRead(() => scope.HTMLCanvasElement?.prototype?.getContext),
    serviceWorker: safeRead(() => scope.navigator?.serviceWorker),
    wakeLock: safeRead(() => scope.navigator?.wakeLock),
  };
}

/** Évalue les capacités à partir d'un environnement (global par défaut). */
export function detectBrowserCapabilities(
  environment: CapabilityEnvironment = readCapabilityEnvironment(),
): BrowserCapabilities {
  const hasAudioContext =
    typeof environment.audioContext === 'function' ||
    typeof environment.webkitAudioContext === 'function';
  return {
    audioContext: hasAudioContext,
    microphone: typeof environment.mediaDevices?.getUserMedia === 'function',
    audioWorklet: hasAudioContext && typeof environment.audioWorkletNode === 'function',
    canvas2d: typeof environment.canvasGetContext === 'function',
    serviceWorker:
      typeof environment.serviceWorker === 'object' && environment.serviceWorker !== null,
    wakeLock: typeof environment.wakeLock === 'object' && environment.wakeLock !== null,
  };
}

const CAPABILITY_MESSAGES: Record<CapabilityKey, string> = {
  audioContext:
    "Web Audio n'est pas pris en charge par ce navigateur : la lecture et l'analyse de votre voix sont indisponibles. Utilisez un navigateur récent (Chrome, Edge, Firefox ou Safari) en HTTPS ou sur localhost.",
  microphone:
    "La capture micro n'est pas prise en charge par ce navigateur. Utilisez un navigateur récent (Chrome, Edge, Firefox ou Safari) en HTTPS ou sur localhost.",
  audioWorklet:
    "La détection de hauteur en temps réel (AudioWorklet) n'est pas prise en charge par ce navigateur. Utilisez un navigateur récent (Chrome, Edge, Firefox ou Safari) en HTTPS ou sur localhost.",
  canvas2d:
    "Le couloir de hauteur (canvas 2D) n'est pas pris en charge par ce navigateur. Les indications de note restent disponibles ; utilisez un navigateur récent (Chrome, Edge, Firefox ou Safari) pour l'affichage graphique.",
  serviceWorker:
    "Le mode hors-ligne (service worker) n'est pas pris en charge par ce navigateur. L'application reste utilisable avec une connexion.",
  wakeLock:
    "Le maintien de l'écran allumé (Wake Lock) n'est pas pris en charge par ce navigateur ; la session reste utilisable, mais l'écran peut se verrouiller.",
};

/** Retourne les messages français des capacités requises manquantes. */
export function describeCapabilityIssues(
  capabilities: BrowserCapabilities,
  required: readonly CapabilityKey[] = [
    'audioContext',
    'microphone',
    'audioWorklet',
    'canvas2d',
    'serviceWorker',
    'wakeLock',
  ],
): CapabilityIssue[] {
  const issues: CapabilityIssue[] = [];
  for (const key of required) {
    if (capabilities[key]) continue;
    // Sans Web Audio, le message audioContext couvre déjà l'absence d'AudioWorklet.
    if (key === 'audioWorklet' && !capabilities.audioContext) continue;
    issues.push({ key, message: CAPABILITY_MESSAGES[key] });
  }
  return issues;
}
