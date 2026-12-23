import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ToastContext,
  type ToastContextValue,
  type ToastOptions,
  type ToastTone,
} from './toast-context';

export interface ToastProps {
  message: string;
  tone?: ToastTone;
  onDismiss: () => void;
}

const TONE_ICON: Record<ToastTone, string> = {
  info: 'i',
  success: '✓',
  warning: '!',
  error: '!',
};

/** Notification non modale, annoncée par les lecteurs d'écran selon sa tonalité. */
export function Toast({ message, tone = 'info', onDismiss }: ToastProps) {
  return (
    <div className={`ui-toast ui-toast--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="ui-toast__icon" aria-hidden="true">
        {TONE_ICON[tone]}
      </span>
      <p className="ui-toast__message">{message}</p>
      <button
        type="button"
        className="ui-icon-button ui-toast__close"
        aria-label="Fermer la notification"
        onClick={onDismiss}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}

interface ActiveToast extends ToastOptions {
  id: number;
  tone: ToastTone;
  durationMs: number;
}

/** Fournit `useToast()` et affiche une notification à la fois, en bas de l'écran. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const nextId = useRef(0);

  const dismissToast = useCallback(() => setToast(null), []);

  const showToast = useCallback((input: ToastOptions | string) => {
    const options: ToastOptions = typeof input === 'string' ? { message: input } : input;
    nextId.current += 1;
    setToast({
      id: nextId.current,
      message: options.message,
      tone: options.tone ?? 'info',
      durationMs: options.durationMs ?? 5000,
    });
  }, []);

  useEffect(() => {
    if (!toast || toast.durationMs <= 0) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current && current.id === toast.id ? null : current));
    }, toast.durationMs);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const value = useMemo<ToastContextValue>(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="ui-toaster">
        {toast ? (
          <Toast
            key={toast.id}
            message={toast.message}
            tone={toast.tone}
            onDismiss={dismissToast}
          />
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}
