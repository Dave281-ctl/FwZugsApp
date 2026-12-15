/**
 * Live connection (plan 2). The server only says what changed; pages then load it
 * through the normal API. Without a connection the app asks regularly instead.
 */
export type LiveEvent =
  | { type: 'message' | 'update'; chatId: string; messageId: string }
  | { type: 'read'; chatId: string; userId: string; seq: number }
  | { type: 'chats' }
  | { type: 'attendance'; eventId: string }
  /** We may have missed something: load everything again. */
  | { type: 'resync' };

type Listener = (event: LiveEvent) => void;

const listeners = new Set<Listener>();
const POLL_MS = 20_000;

let socket: WebSocket | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let poll: ReturnType<typeof setInterval> | undefined;
let attempts = 0;
let running = false;

const emit = (event: LiveEvent) => listeners.forEach((l) => l(event));

/** For use in $effect: returns the function that ends the subscription. */
export function onLive(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function connect() {
  clearTimeout(retry);
  if (!running || document.visibilityState === 'hidden') return;
  if (socket && socket.readyState <= WebSocket.OPEN) return;
  const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/live`);
  socket = ws;
  ws.onopen = () => {
    attempts = 0;
    emit({ type: 'resync' });
  };
  ws.onmessage = (e) => emit(JSON.parse(String(e.data)) as LiveEvent);
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = undefined;
    attempts += 1;
    retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** attempts));
  };
}

function visibility() {
  if (document.visibilityState !== 'visible') return;
  // Phones freeze connections in the background, often without telling us
  if (socket?.readyState === WebSocket.OPEN) emit({ type: 'resync' });
  attempts = 0;
  connect();
}

export function startLive(): () => void {
  running = true;
  connect();
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('online', visibility);
  poll = setInterval(() => {
    const connected = socket?.readyState === WebSocket.OPEN;
    if (!connected && document.visibilityState === 'visible') emit({ type: 'resync' });
  }, POLL_MS);
  return () => {
    running = false;
    clearTimeout(retry);
    clearInterval(poll);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('online', visibility);
    const ws = socket;
    socket = undefined;
    ws?.close();
  };
}
