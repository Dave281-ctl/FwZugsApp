<script lang="ts" module>
  // Kept while the app is open: going back shows the same results again
  const last = $state({ query: '' });
</script>

<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import CategoryIcon from '../components/CategoryIcon.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { formatDay, formatWhen, formatWhenShort, localToday } from '../lib/format';
  import { displayName } from '../lib/state.svelte';
  import type { ChatType, EventCardInfo, PersonRef } from '../lib/types';

  interface Result {
    events: EventCardInfo[];
    people: PersonRef[];
    todos: {
      id: string;
      text: string;
      done: boolean;
      dueDate: string | null;
      eventId: string;
      eventTitle: string;
    }[];
    documents: {
      eventId: string;
      eventTitle: string;
      eventDate: string | null;
      kind: 'kader' | 'team';
      name: string;
      version: number | null;
      outdated: boolean;
      excerpt: string;
    }[];
    messages: {
      id: string;
      chatId: string;
      chatType: ChatType;
      chatName: string | null;
      author: string;
      text: string;
      file: string | null;
      createdAt: string;
    }[];
  }

  let result = $state<Result | null>(null);
  let error = $state('');
  const query = $derived(last.query.trim());
  const empty = $derived(
    result !== null &&
      result.events.length +
        result.people.length +
        result.todos.length +
        result.documents.length +
        result.messages.length ===
        0,
  );

  $effect(() => {
    const q = query;
    if (q.length < 2) {
      result = null;
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      api
        .get<Result>(`/api/search?q=${encodeURIComponent(q)}`)
        .then((r) => {
          if (!current) return;
          result = r;
          error = '';
        })
        .catch((err: unknown) => {
          if (current) error = errorMessage(err);
        });
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  });

  const CHAT: Record<ChatType, string> = {
    zug: 'Zug-Chat',
    kader: 'Kader-Chat',
    group: 'Gruppe',
    direct: 'Einzelchat',
    thread: 'Thread',
  };

  /** The part of a long message around the first word found literally. */
  function excerpt(text: string): string {
    const lower = text.toLowerCase();
    const at = Math.min(
      ...query
        .toLowerCase()
        .split(/\s+/)
        .map((w) => lower.indexOf(w))
        .filter((i) => i >= 0),
    );
    return Number.isFinite(at) && at > 60 ? `… ${text.slice(at - 40)}` : text;
  }

  const focus = (node: HTMLInputElement) => {
    if (!last.query) node.focus();
  };
</script>

<div class="page">
  <TopBar title="Suche" back="/termine" />
  <div class="content">
    <input
      class="input"
      type="search"
      placeholder="Termine, Personen, Dokumente, Nachrichten"
      aria-label="Suchen"
      bind:value={last.query}
      {@attach focus}
    />
  </div>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if empty}
    <p class="empty">Nichts gefunden.</p>
  {:else if result}
    {#if result.events.length > 0}
      <h2 class="section-title">Termine</h2>
      <div class="card">
        {#each result.events as e (e.id)}
          <a class="list-item" href="/termine/{e.id}">
            <CategoryIcon category={e.category} size={28} />
            <span class="grow">
              <span class="title">{e.title}</span>
              <span class="sub">{formatWhen(e, localToday())}</span>
            </span>
          </a>
        {/each}
      </div>
    {/if}
    {#if result.people.length > 0}
      <h2 class="section-title">Personen</h2>
      <div class="card">
        {#each result.people as p (p.id)}
          <a class="list-item" href="/personen/{p.id}">
            <Avatar person={p} size={36} />
            <span class="title">{displayName(p)}</span>
          </a>
        {/each}
      </div>
    {/if}
    {#if result.todos.length > 0}
      <h2 class="section-title">ToDos</h2>
      <div class="card">
        {#each result.todos as d (d.id)}
          <a class="list-item" href="/termine/{d.eventId}">
            <span class="leading"><Icon name={d.done ? 'check' : 'checklist'} /></span>
            <span class="grow">
              <span class="found">{d.text}</span>
              <span class="sub">
                {d.eventTitle}{d.done
                  ? ' · erledigt'
                  : d.dueDate
                    ? ` · bis ${formatDay(d.dueDate)}`
                    : ''}
              </span>
            </span>
          </a>
        {/each}
      </div>
    {/if}
    {#if result.documents.length > 0}
      <h2 class="section-title">Dokumente</h2>
      <div class="card">
        {#each result.documents as d (d.eventId + d.kind)}
          <a class="list-item" href="/termine/{d.eventId}">
            <span class="leading"><Icon name={d.kind === 'kader' ? 'lock' : 'file'} /></span>
            <span class="grow">
              <span class="title">{d.name}</span>
              <span class="sub">
                {d.eventTitle}{d.eventDate ? ` · ${formatDay(d.eventDate)}` : ''}
              </span>
              {#if d.version}
                <span class="sub">
                  gefunden in Version {d.version}{d.outdated ? ' (nicht die neuste)' : ''}
                </span>
              {/if}
              {#if d.excerpt}<span class="found">{d.excerpt}</span>{/if}
            </span>
          </a>
        {/each}
      </div>
    {/if}
    {#if result.messages.length > 0}
      <h2 class="section-title">Nachrichten</h2>
      <div class="card">
        {#each result.messages as m (m.id)}
          <a class="list-item" href="/chats/{m.chatId}/nachricht/{m.id}">
            <span class="grow">
              <span class="sub">
                {m.author} · {m.chatName ?? CHAT[m.chatType]} · {formatWhenShort(m.createdAt)}
              </span>
              <span class="found">{m.text ? excerpt(m.text) : `📎 ${m.file ?? 'Datei'}`}</span>
            </span>
          </a>
        {/each}
      </div>
    {/if}
  {:else if query.length < 2}
    <p class="empty">Umlaute und kleine Tippfehler sind kein Problem.</p>
  {/if}
</div>

<style>
  .found {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
</style>
