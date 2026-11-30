import React, { useEffect, useState } from 'react';
import { dismissToast, subscribeToasts, ToastItem } from '../utils/toast';

const VARIANT_ICON: Record<ToastItem['variant'], string> = {
  success: '✓',
  info: 'ℹ',
  warning: '⚠',
  error: '✕',
};

export const ToastContainer: React.FC = () => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => subscribeToasts(setToasts), []);

  if (toasts.length === 0) return null;

  return (
    <div className="ws-toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`ws-toast ws-toast-${t.variant}`}>
          <span className="ws-toast-icon" aria-hidden="true">
            {VARIANT_ICON[t.variant]}
          </span>
          <span className="ws-toast-msg">{t.message}</span>
          <button
            type="button"
            className="ws-toast-close"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
};
