export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
  durationMs: number;
}

type ToastListener = (toasts: ToastItem[]) => void;

let currentToasts: ToastItem[] = [];
const listeners = new Set<ToastListener>();
let toastSeq = 0;

function emit() {
  for (const listener of listeners) {
    listener(currentToasts);
  }
}

export function dismissToast(id: string) {
  const next = currentToasts.filter((t) => t.id !== id);
  if (next.length !== currentToasts.length) {
    currentToasts = next;
    emit();
  }
}

export function showToast(
  message: string,
  variant: ToastVariant = 'info',
  durationMs: number = variant === 'error' ? 5500 : 3400
): string {
  toastSeq += 1;
  const id = `toast_${Date.now()}_${toastSeq}`;
  const item: ToastItem = { id, message, variant, durationMs };
  currentToasts = [...currentToasts.slice(-3), item];
  emit();

  if (durationMs > 0 && typeof window !== 'undefined') {
    window.setTimeout(() => {
      dismissToast(id);
    }, durationMs);
  }
  return id;
}

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  listener(currentToasts);
  return () => {
    listeners.delete(listener);
  };
}
