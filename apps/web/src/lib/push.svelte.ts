import { api } from './api';
import { navigate } from './router.svelte';
import { app, isStandalone } from './state.svelte';

/** install: on the iPhone, push only works in the installed app. */
export type PushStatus = 'loading' | 'on' | 'off' | 'denied' | 'install' | 'unsupported';

export const push = $state<{ status: PushStatus }>({ status: 'loading' });

export const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
export const isMobile = () => isIos() || /Android/.test(navigator.userAgent);

// --- Installing. Chrome offers it as an event that has to be kept. ---

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}
let installPrompt: InstallPrompt | null = null;
export const install = $state({ possible: false });

export async function installApp() {
  const prompt = installPrompt;
  installPrompt = null;
  install.possible = false;
  await prompt?.prompt();
}

/** Once, at the start of the app. */
export function startPush() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e as InstallPrompt;
    install.possible = true;
  });
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    const data = e.data as { type?: string; url?: string; back?: string } | null;
    if (data?.type !== 'open' || !data.url?.startsWith('/')) return;
    // «Back» from a thread then leads to its chat (plan 6.2)
    if (data.back?.startsWith('/')) navigate(data.back);
    navigate(data.url);
  });
}

function toBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const serverKey = async () =>
  toBytes((await api.get<{ publicKey: string }>('/api/push/key')).publicKey);

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options.applicationServerKey;
  if (!current) return true; // not told by every browser
  const bytes = new Uint8Array(current);
  return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
}

async function subscribe(registration: ServiceWorkerRegistration, key: Uint8Array<ArrayBuffer>) {
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

async function save(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON();
  await api.put('/api/push/subscription', { endpoint, keys });
  push.status = 'on';
  if (app.me) app.me.hasPush = true;
}

/** After every start: tells the server about this device, e.g. after a new login. */
export async function syncPush() {
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    push.status = isIos() && !isStandalone() ? 'install' : 'unsupported';
    return;
  }
  if (Notification.permission === 'denied') {
    push.status = 'denied';
    return;
  }
  push.status = 'off';
  if (Notification.permission !== 'granted') return;
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const key = await serverKey();
  if (!sameKey(subscription, key)) {
    await subscription.unsubscribe();
    subscription = await subscribe(registration, key);
  }
  await save(subscription);
}

/** Has to be called directly from a tap, otherwise browsers do not ask. */
export async function enablePush() {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    push.status = permission === 'denied' ? 'denied' : 'off';
    return false;
  }
  const registration = await navigator.serviceWorker.ready;
  const key = await serverKey();
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  await save(await subscribe(registration, key));
  return true;
}

export async function disablePush() {
  await api.del('/api/push/subscription');
  const registration = await navigator.serviceWorker.ready;
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  push.status = 'off';
}

/** What has been read in the app does not have to stay on the lock screen. */
export async function clearNotifications(tag: string) {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  for (const n of (await registration?.getNotifications?.({ tag })) ?? []) n.close();
}
