import { dismissToast, toasts } from '../state/store';

export function ToastStack() {
  const list = toasts.value;
  if (list.length === 0) {
    return null;
  }

  return (
    <div class="toasts" aria-label="Уведомления">
      {list.map((toast) => (
        <div
          key={toast.id}
          class={toast.kind === 'error' ? 'toast toast--error' : 'toast'}
          role={toast.kind === 'error' ? 'alert' : 'status'}
        >
          <span class="toast__text">{toast.text}</span>
          <button
            type="button"
            class="toast__close"
            aria-label="Скрыть уведомление"
            onClick={() => dismissToast(toast.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
