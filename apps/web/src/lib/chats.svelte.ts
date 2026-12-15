import { api } from './api';
import { onLive } from './live';
import { app } from './state.svelte';
import type { ChatItem, LastMessage } from './types';

/** The chat list, shared by the list itself and the badge in the tab bar. */
export const chats = $state<{ list: ChatItem[]; loaded: boolean }>({ list: [], loaded: false });

/** Unsent text per chat, kept while the app is open. */
export const drafts: Record<string, string> = {};

/** Chat whose input gets the focus once, after a mention was prepared. */
let focusIn: string | null = null;

/** Puts «@Name» into the input of a chat, behind what is already written there. */
export function startMention(chatId: string, name: string) {
  const text = drafts[chatId]?.trimEnd();
  drafts[chatId] = `${text ? `${text} ` : ''}@${name} `;
  focusIn = chatId;
}

export function takeFocus(chatId: string): boolean {
  const wanted = focusIn === chatId;
  focusIn = null;
  return wanted;
}

let timer: ReturnType<typeof setTimeout> | undefined;

export async function loadChats() {
  if (!app.config?.modules.chat) return;
  chats.list = await api.get<ChatItem[]>('/api/chats');
  chats.loaded = true;
}

/** Many events at once lead to a single request. */
export function watchChats(): () => void {
  loadChats().catch(() => {});
  const stop = onLive((e) => {
    if (e.type === 'attendance' || (e.type === 'read' && e.userId !== app.me?.id)) return;
    clearTimeout(timer);
    timer = setTimeout(() => loadChats().catch(() => {}), 150);
  });
  return () => {
    clearTimeout(timer);
    stop();
    chats.list = [];
    chats.loaded = false;
  };
}

/** «Anna: Foto» for lists. */
export function preview(last: LastMessage | null): string {
  if (!last) return 'Noch keine Nachrichten';
  const who = last.own ? 'Du: ' : last.author ? `${last.author}: ` : '';
  return who + describe(last);
}

export function describe(m: {
  text: string;
  kind: string;
  files: number;
  deleted: boolean;
}): string {
  if (m.deleted) return 'Nachricht gelöscht';
  if (m.kind === 'poll') return `📊 ${m.text}`;
  if (m.kind === 'event') return m.text ? `📅 ${m.text}` : '📅 Termin';
  if (m.text) return m.files > 0 ? `📎 ${m.text}` : m.text;
  return m.files > 1 ? `📎 ${m.files} Dateien` : '📎 Datei';
}
