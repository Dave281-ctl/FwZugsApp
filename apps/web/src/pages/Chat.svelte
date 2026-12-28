<script lang="ts" module>
  // The hint about quiet hours and holidays does not come with every single message
  const NOTICE_EVERY_MS = 30 * 60 * 1000;
  const noticed: Record<string, number> = {};
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import Avatar from '../components/Avatar.svelte';
  import ChatAvatar from '../components/ChatAvatar.svelte';
  import Composer from '../components/Composer.svelte';
  import HeldNotice from '../components/HeldNotice.svelte';
  import Icon from '../components/Icon.svelte';
  import Lightbox from '../components/Lightbox.svelte';
  import MessageBubble from '../components/MessageBubble.svelte';
  import ReactionSheet from '../components/ReactionSheet.svelte';
  import Sheet from '../components/Sheet.svelte';
  import { api, ApiError, errorMessage } from '../lib/api';
  import { preview } from '../lib/chats.svelte';
  import { dayOf, formatDayShort, formatRelativeDay, formatWhenShort } from '../lib/format';
  import { onLive, type LiveEvent } from '../lib/live';
  import { clearNotifications } from '../lib/push.svelte';
  import { goBack, navigate } from '../lib/router.svelte';
  import { app, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Attachment, ChatDetail, Held, Message, ThreadInfo } from '../lib/types';

  /** target: message to show, e.g. from the search. */
  let { id, target }: { id: string; target?: string } = $props();

  interface Page {
    messages: Message[];
    hasBefore: boolean;
    hasAfter: boolean;
  }

  let chat = $state<ChatDetail | null>(null);
  let messages = $state<Message[]>([]);
  let hasBefore = $state(false);
  let hasAfter = $state(false);
  let error = $state('');
  let loading = false;

  let scroller = $state<HTMLElement>();
  let atBottom = $state(true);
  let unseen = $state(0);
  let firstUnread = $state<string | null>(null);
  let highlighted = $state<string | null>(null);

  let menuFor = $state<Message | null>(null);
  let allEmojis = $state(false);
  let reactionsFor = $state<string | null>(null);
  let readersFor = $state<Message | null>(null);
  let photo = $state<{ list: Attachment[]; index: number } | null>(null);
  let replyTo = $state<Message | null>(null);
  let editing = $state<Message | null>(null);

  const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  const MORE =
    '👏 💪 🔥 🚒 🧯 🚨 👌 🤝 🙌 👋 🫡 🤞 ✅ ❌ ❓ ❗ 💯 🎉 🍻 🍕 ☕ 🌭 😀 😁 😅 🤣 😊 😍 😎 🤔 🙄 😴 😬 😱 😡 🤯 🥳 🤢 🤒 🙈 👀 💤 ⏰ 📸 🏆 ⭐ 💙 💔'.split(
      ' ',
    );

  // --- Loading ---

  const url = (query = '') => `/api/chats/${id}/messages${query}`;
  const lastSeq = () => messages[messages.length - 1]?.seq ?? 0;

  async function loadChat() {
    chat = await api.get<ChatDetail>(`/api/chats/${id}`);
  }

  function setPage(page: Page) {
    ({ messages, hasBefore, hasAfter } = page);
  }

  async function open() {
    try {
      const [, page] = await Promise.all([loadChat(), api.get<Page>(url())]);
      setPage(page);
      markUnread();
      if (target) await jump(target);
      else if (firstUnread) await show(firstUnread, 'start');
      markRead();
    } catch (err) {
      error = errorMessage(err);
    }
  }

  /** The line «Neue Nachrichten» goes above the oldest unread one. */
  function markUnread() {
    let open = chat?.unread ?? 0;
    for (let i = messages.length - 1; i >= 0 && open > 0; i--) {
      const m = messages[i]!;
      if (m.author?.id === app.me?.id || m.deleted) continue;
      firstUnread = m.id;
      open -= 1;
    }
  }

  async function loadOlder() {
    if (loading || !hasBefore || !messages[0]) return;
    loading = true;
    try {
      const page = await api.get<Page>(url(`?before=${messages[0].seq}`));
      messages = [...page.messages, ...messages];
      hasBefore = page.hasBefore;
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      loading = false;
    }
  }

  async function loadNewer() {
    if (loading) return;
    loading = true;
    try {
      const page = await api.get<Page>(url(`?after=${lastSeq()}`));
      await append(page.messages);
      hasAfter = page.hasAfter;
    } finally {
      loading = false;
    }
    if (!hasAfter) markRead();
  }

  /** Keeps the view still while reading older messages. */
  async function append(added: Message[]) {
    const known = new Set(messages.map((m) => m.id));
    const fresh = added.filter((m) => !known.has(m.id));
    if (fresh.length === 0) return;
    const stay = !atBottom && scroller ? scroller.scrollTop + scroller.scrollHeight : null;
    messages = [...messages, ...fresh];
    if (stay === null || !scroller) return;
    unseen += fresh.filter((m) => m.author?.id !== app.me?.id).length;
    await tick();
    scroller.scrollTop = stay - scroller.scrollHeight;
  }

  async function replace(messageId: string) {
    const i = messages.findIndex((m) => m.id === messageId);
    if (i < 0) return;
    try {
      const next = await api.get<Message>(`/api/messages/${messageId}`);
      const at = messages.findIndex((m) => m.id === messageId);
      if (at >= 0) messages[at] = next;
    } catch {
      // Will be right again with the next full load
    }
  }

  async function resync() {
    try {
      await loadChat();
      if (hasAfter) return;
      const page = await api.get<Page>(url());
      const first = page.messages[0];
      if (!first || first.seq > lastSeq()) {
        setPage(page);
      } else {
        // Edits, reactions and deletions in the visible part
        const byId = new Map(page.messages.map((m) => [m.id, m]));
        messages = messages.map((m) => byId.get(m.id) ?? m);
        await append(page.messages);
      }
      markRead();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) error = err.message;
    }
  }

  let chatTimer: ReturnType<typeof setTimeout> | undefined;
  function reloadChatSoon() {
    clearTimeout(chatTimer);
    chatTimer = setTimeout(() => loadChat().catch(() => {}), 200);
  }

  function live(e: LiveEvent) {
    if (!chat || e.type === 'attendance') return;
    if (e.type === 'resync' || e.type === 'chats') resync();
    else if (e.chatId !== id) {
      // Maybe a thread of this chat
      if (e.type !== 'read' && (chat.type === 'zug' || chat.type === 'kader')) reloadChatSoon();
    } else if (e.type === 'read') {
      const member = chat.members.find((m) => m.id === e.userId);
      if (member) member.readSeq = Math.max(member.readSeq, e.seq);
    } else if (e.type === 'message') {
      if (!hasAfter) newer();
    } else replace(e.messageId);
  }

  /** A message may arrive while we are still loading: try again afterwards. */
  function newer() {
    if (loading) setTimeout(newer, 150);
    else loadNewer().catch(() => {});
  }

  let marked = 0;
  function markRead() {
    const seq = lastSeq();
    if (hasAfter || seq <= marked || document.visibilityState !== 'visible') return;
    marked = seq;
    clearNotifications(`chat:${id}`).catch(() => {});
    api.put(`/api/chats/${id}/read`, { seq }).catch(() => (marked = 0));
  }

  $effect(() => {
    open();
    const stop = onLive(live);
    document.addEventListener('visibilitychange', markRead);
    return () => {
      stop();
      clearTimeout(chatTimer);
      document.removeEventListener('visibilitychange', markRead);
    };
  });

  // --- Scrolling. The list grows from the bottom: scrollTop is 0 there and negative above. ---

  function onscroll() {
    if (!scroller) return;
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    atBottom = scrollTop > -60;
    if (atBottom) {
      unseen = 0;
      if (hasAfter) loadNewer().catch(() => {});
    }
    if (scrollHeight + scrollTop - clientHeight < 600) loadOlder();
  }

  async function toBottom() {
    unseen = 0;
    if (hasAfter) setPage(await api.get<Page>(url()));
    await tick();
    scroller?.scrollTo({ top: 0 });
    markRead();
  }

  async function show(messageId: string, block: 'start' | 'center' = 'center') {
    await tick();
    document.getElementById(`m-${messageId}`)?.scrollIntoView({ block });
  }

  async function jump(messageId: string) {
    try {
      if (!messages.some((m) => m.id === messageId)) {
        const m = await api.get<Message>(`/api/messages/${messageId}`);
        setPage(await api.get<Page>(url(`?around=${m.seq}`)));
      }
      await show(messageId);
      highlighted = messageId;
      setTimeout(() => (highlighted = null), 1800);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  /**
   * The keyboard on the iPhone covers the page instead of shrinking it. While it is open
   * the space for the home bar is not needed and the header gets smaller.
   */
  let keyboard = $state(false);

  function fitKeyboard(node: HTMLElement) {
    const view = window.visualViewport;
    if (!view) return;
    const fit = () => {
      node.style.height = `${view.height}px`;
      node.style.transform = view.offsetTop > 0 ? `translateY(${view.offsetTop}px)` : '';
      keyboard = view.height < window.innerHeight - 120;
      window.scrollTo(0, 0);
    };
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
    };
  }

  // --- What the list shows: messages and, in between, the thread cards (plan 6.2) ---

  type Entry =
    | { kind: 'day'; key: string; day: string }
    | { kind: 'unread'; key: string }
    | { kind: 'thread'; key: string; thread: ThreadInfo }
    | { kind: 'message'; key: string; message: Message; first: boolean };

  const entries = $derived.by(() => {
    const from = hasBefore ? (messages[0]?.seq ?? 0) : 0;
    const to = hasAfter ? lastSeq() : Infinity;
    const threads = (chat?.threads ?? []).filter((t) => t.last.seq >= from && t.last.seq <= to);
    const all = [
      ...messages.map((message) => ({ seq: message.seq, at: message.createdAt, message })),
      ...threads.map((thread) => ({ seq: thread.last.seq, at: thread.last.at, thread })),
    ].sort((a, b) => a.seq - b.seq);

    const result: Entry[] = [];
    let day = '';
    let previous: Message | null = null;
    for (const e of all) {
      if (dayOf(e.at) !== day) {
        day = dayOf(e.at);
        result.push({ kind: 'day', key: `d${day}-${e.seq}`, day });
        previous = null;
      }
      if ('thread' in e) {
        result.push({ kind: 'thread', key: e.thread.id, thread: e.thread });
        previous = null;
        continue;
      }
      if (e.message.id === firstUnread) {
        result.push({ kind: 'unread', key: 'unread' });
        previous = null;
      }
      const first: boolean = previous?.author?.id !== e.message.author?.id || previous === null;
      result.push({ kind: 'message', key: e.message.id, message: e.message, first });
      previous = e.message;
    }
    return result;
  });

  const others = $derived(chat?.members.filter((m) => m.id !== app.me?.id) ?? []);
  const readByAll = (m: Message) =>
    others.length > 0 && others.every((p) => p.readSeq >= m.seq || p.id === m.author?.id);
  const reactionMessage = $derived(messages.find((m) => m.id === reactionsFor));

  // --- Actions ---

  async function act(action: () => Promise<unknown>) {
    menuFor = null;
    reactionsFor = null;
    allEmojis = false;
    try {
      await action();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  const react = (m: Message, emoji: string | null) =>
    act(async () => {
      await api.put(`/api/messages/${m.id}/reaction`, { emoji });
      await replace(m.id);
    });

  const mine = (m: Message) => m.reactions.find((r) => r.person.id === app.me?.id)?.emoji;

  const vote = (m: Message, options: number[]) =>
    act(async () => {
      await api.put(`/api/messages/${m.id}/vote`, { options });
      await replace(m.id);
    });

  const closePoll = (m: Message) =>
    confirm('Umfrage beenden? Danach kann niemand mehr abstimmen.') &&
    act(async () => {
      await api.post(`/api/messages/${m.id}/close-poll`);
      await replace(m.id);
    });

  const copy = (m: Message) =>
    act(async () => {
      await navigator.clipboard.writeText(m.text);
      showToast('Kopiert');
    });

  function remove(m: Message) {
    const own = m.author?.id === app.me?.id;
    if (!confirm(own ? 'Nachricht für alle löschen?' : 'Nachricht dieser Person für alle löschen?'))
      return;
    act(async () => {
      await api.del(`/api/messages/${m.id}`);
      await replace(m.id);
    });
  }

  let held = $state<Held | null>(null);

  async function sent(message: Message) {
    const { quiet = [], absent = [] } = message.held ?? {};
    if (quiet.length + absent.length > 0 && Date.now() - (noticed[id] ?? 0) > NOTICE_EVERY_MS) {
      noticed[id] = Date.now();
      held = { quiet, absent };
    }
    if (hasAfter) return toBottom();
    firstUnread = null;
    atBottom = true;
    await append([message]);
    await toBottom();
  }

  function openPhoto(m: Message, p: Attachment) {
    const list = m.attachments.filter((a) => a.isImage);
    photo = { list, index: list.findIndex((a) => a.id === p.id) };
  }

  const back = $derived(chat?.thread?.parentId ? `/chats/${chat.thread.parentId}` : '/chats');
  const subtitle = $derived.by(() => {
    if (!chat || chat.type === 'direct') return '';
    if (chat.thread) {
      const day = chat.thread.event.date;
      return `Diskussion zum Termin${day ? ` vom ${formatDayShort(day)}` : ''}`;
    }
    return `${chat.members.length} Personen`;
  });
</script>

<div class={['chat', { keyboard }]} {@attach fitKeyboard}>
  <header>
    <button class="icon-btn" aria-label="Zurück" onclick={() => goBack(back)}>
      <Icon name="back" />
    </button>
    {#if chat}
      <a class="head" href="/chats/{id}/info">
        <ChatAvatar {chat} size={38} />
        <span class="grow">
          <span class="title">{chat.title}</span>
          {#if subtitle}<span class="sub">{subtitle}</span>{/if}
        </span>
      </a>
      <a class="icon-btn" href="/chats/{id}/medien" aria-label="Fotos und Dateien">
        <Icon name="photo" />
      </a>
    {/if}
  </header>
  {#if chat?.thread}
    <div class="chips">
      <button onclick={() => navigate(`/termine/${chat?.thread?.event.id}`)}>📅 Zum Termin</button>
      {#if chat.thread.parentId}
        <button onclick={() => navigate(`/chats/${chat?.thread?.parentId}`)}>
          💬 {chat.thread.parentType === 'kader' ? 'Kader-Chat' : 'Zug-Chat'}
        </button>
      {/if}
    </div>
  {/if}

  {#if error}
    <p class="empty error-text grow">{error}</p>
  {:else}
    <div class="scroller" bind:this={scroller} {onscroll}>
      <div class="messages">
        {#if chat && entries.length === 0}
          <p class="empty">Noch keine Nachrichten. Schreib die erste!</p>
        {/if}
        {#each entries as e (e.key)}
          {#if e.kind === 'day'}
            <p class="day"><span>{formatRelativeDay(e.day)}</span></p>
          {:else if e.kind === 'unread'}
            <p class="day new"><span>Neue Nachrichten</span></p>
          {:else if e.kind === 'thread'}
            <a class="thread" href="/chats/{e.thread.id}">
              <span class="row">
                <span class="title">💬 {e.thread.event.title}</span>
                {#if e.thread.event.date}
                  <span class="muted">{formatDayShort(e.thread.event.date)}</span>
                {/if}
                {#if e.thread.unread > 0}<span class="unread">{e.thread.unread}</span>{/if}
              </span>
              <span class="sub">{preview(e.thread.last)}</span>
              <span class="more">
                {e.thread.count}
                {e.thread.count === 1 ? 'Nachricht' : 'Nachrichten'} zum Termin · {formatWhenShort(
                  e.thread.last.at,
                )}
                <Icon name="chevron" size={16} />
              </span>
            </a>
          {:else}
            {const m = $derived(e.message)}
            <MessageBubble
              message={m}
              first={e.first}
              named={chat?.type !== 'direct'}
              highlighted={highlighted === m.id}
              readByAll={readByAll(m)}
              onmenu={() => (menuFor = m)}
              onreactions={() => (reactionsFor = m.id)}
              onquote={() => m.replyTo && jump(m.replyTo.id)}
              onphoto={(p) => openPhoto(m, p)}
              onvote={(options) => vote(m, options)}
              onclosepoll={() => closePoll(m)}
            />
          {/if}
        {/each}
      </div>
    </div>
    {#if !atBottom || hasAfter}
      <div class="down">
        <button class="icon-btn" aria-label="Zu den neusten Nachrichten" onclick={toBottom}>
          <Icon name="down" />
        </button>
        {#if unseen > 0}<span class="unread">{unseen}</span>{/if}
      </div>
    {/if}
    {#if held}<HeldNotice {held} onclose={() => (held = null)} />{/if}
    {#if chat?.canWrite}
      <Composer {chat} bind:replyTo bind:editing onsent={sent} />
    {:else if chat}
      <p class="closed muted">Diese Person ist nicht mehr dabei.</p>
    {/if}
  {/if}
</div>

{#if menuFor}
  {const m = $derived(menuFor)}
  <Sheet
    onclose={() => {
      menuFor = null;
      allEmojis = false;
    }}
  >
    <div class={['emojis', { all: allEmojis }]}>
      {#each allEmojis ? [...QUICK, ...MORE] : QUICK as emoji (emoji)}
        <button
          class={{ mine: mine(m) === emoji }}
          aria-label="Mit {emoji} reagieren"
          onclick={() => react(m, mine(m) === emoji ? null : emoji)}
        >
          {emoji}
        </button>
      {/each}
      {#if !allEmojis}
        <button aria-label="Weitere Emojis" onclick={() => (allEmojis = true)}>
          <Icon name="plus" />
        </button>
      {/if}
    </div>
    {#if !allEmojis}
      {#if chat?.canWrite}
        <button
          class="list-item"
          onclick={() => {
            editing = null;
            replyTo = m;
            menuFor = null;
          }}
        >
          <span class="leading"><Icon name="reply" /></span> Antworten
        </button>
      {/if}
      {#if m.text}
        <button class="list-item" onclick={() => copy(m)}>
          <span class="leading"><Icon name="copy" /></span> Text kopieren
        </button>
      {/if}
      {#if m.author?.id === app.me?.id}
        <button
          class="list-item"
          onclick={() => {
            readersFor = m;
            menuFor = null;
          }}
        >
          <span class="leading"><Icon name="info" /></span> Gelesen von
        </button>
        {#if m.kind !== 'poll'}
          <button
            class="list-item"
            onclick={() => {
              replyTo = null;
              editing = m;
              menuFor = null;
            }}
          >
            <span class="leading"><Icon name="edit" /></span> Bearbeiten
          </button>
        {/if}
      {/if}
      {#if m.canDelete}
        <button class="list-item error-text" onclick={() => remove(m)}>
          <span class="leading"><Icon name="trash" /></span> Löschen
        </button>
      {/if}
    {/if}
  </Sheet>
{/if}

{#if reactionMessage && reactionMessage.reactions.length > 0}
  <ReactionSheet
    message={reactionMessage}
    onreact={(emoji) => reactionMessage && react(reactionMessage, emoji)}
    onclose={() => (reactionsFor = null)}
  />
{/if}

{#if readersFor}
  {const seq = $derived(readersFor.seq)}
  {const read = $derived(others.filter((p) => p.readSeq >= seq))}
  {const open = $derived(others.filter((p) => p.readSeq < seq))}
  <Sheet onclose={() => (readersFor = null)}>
    {#each [{ title: 'Gelesen von', people: read }, { title: 'Noch nicht gelesen', people: open }] as g (g.title)}
      {#if g.people.length > 0}
        <h3 class="section-title">{g.title} · {g.people.length}</h3>
        {#each g.people as p (p.id)}
          <div class="list-item">
            <Avatar person={p} size={32} /><span class="title">{displayName(p)}</span>
          </div>
        {/each}
      {/if}
    {/each}
  </Sheet>
{/if}

{#if photo}
  <Lightbox photos={photo.list} bind:index={photo.index} onclose={() => (photo = null)} />
{/if}

<style>
  .chat {
    position: fixed;
    inset: 0 0 auto;
    display: flex;
    flex-direction: column;
    height: 100dvh;
    max-width: 800px;
    margin: 0 auto;
  }

  header {
    flex: none;
    display: flex;
    align-items: center;
    gap: 2px;
    min-height: 56px;
    padding: env(safe-area-inset-top) 4px 0;
    border-bottom: 1px solid var(--border);
  }

  .head {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    color: inherit;
    text-decoration: none;
  }

  .head .title {
    font-weight: 600;
  }

  /* While typing every line counts */
  .keyboard .head .sub,
  .keyboard .chips {
    display: none;
  }

  .chips {
    flex: none;
    display: flex;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
  }

  .chips button {
    min-height: 44px;
    padding: 0 14px;
    border: 1.5px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: inherit;
    font: inherit;
    font-size: 0.9rem;
    cursor: pointer;
  }

  .scroller {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column-reverse;
    overflow: hidden auto;
    overscroll-behavior: contain;
  }

  .messages {
    padding: 8px 0;
  }

  .day {
    position: relative;
    margin: 12px 0 6px;
    text-align: center;
  }

  .day span {
    padding: 3px 12px;
    border-radius: 999px;
    background: var(--surface-2);
    font-size: 0.75rem;
    color: var(--text-muted);
  }

  .day.new span {
    background: var(--text);
    color: var(--bg);
    font-weight: 600;
  }

  .thread {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin: 8px 12px;
    padding: 10px 14px;
    border: 1.5px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: inherit;
    text-decoration: none;
  }

  .thread .row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .thread .row .title {
    flex: 1;
    font-weight: 600;
  }

  .more {
    display: flex;
    align-items: center;
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .down {
    position: relative;
    height: 0;
  }

  .down .icon-btn {
    position: absolute;
    right: 12px;
    bottom: 12px;
    border: 1px solid var(--border);
    background: var(--surface);
    box-shadow: 0 2px 10px rgb(0 0 0 / 30%);
  }

  .down .unread {
    position: absolute;
    right: 8px;
    bottom: 46px;
  }

  .closed {
    margin: 0;
    padding: 16px 16px calc(16px + env(safe-area-inset-bottom));
    text-align: center;
    border-top: 1px solid var(--border);
  }

  .emojis {
    display: flex;
    justify-content: space-between;
    padding: 4px 12px 12px;
  }

  .emojis.all {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(46px, 1fr));
  }

  .emojis button {
    display: grid;
    place-items: center;
    height: 46px;
    min-width: 44px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: inherit;
    font-size: 1.6rem;
    cursor: pointer;
  }

  .emojis .mine {
    background: var(--surface-2);
  }
</style>
