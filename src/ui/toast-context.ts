import { createContext, useContext } from 'react';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastOptions {
  message: string;
  tone?: ToastTone;
  /** Durée d'affichage en millisecondes ; 0 garde la notification jusqu'à fermeture. */
  durationMs?: number;
}

export interface ToastContextValue {
  showToast: (toast: ToastOptions | string) => void;
  dismissToast: () => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast doit être utilisé à l’intérieur d’un ToastProvider.');
  }
  return context;
}
