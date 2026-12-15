export const toast = $state<{ message: string; kind: 'ok' | 'error'; id: number }>({
  message: '',
  kind: 'ok',
  id: 0,
});

let timer: ReturnType<typeof setTimeout> | undefined;

export function showToast(message: string, kind: 'ok' | 'error' = 'ok') {
  toast.message = message;
  toast.kind = kind;
  toast.id += 1;
  clearTimeout(timer);
  timer = setTimeout(() => (toast.message = ''), kind === 'error' ? 5000 : 2500);
}
