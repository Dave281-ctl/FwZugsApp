<script lang="ts">
  import AnswerButtons from '../components/AnswerButtons.svelte';
  import ChatAvatar from '../components/ChatAvatar.svelte';
  import CreateButton from '../components/CreateButton.svelte';
  import EventCard from '../components/EventCard.svelte';
  import FirstSteps from '../components/FirstSteps.svelte';
  import Icon from '../components/Icon.svelte';
  import TodoCard from '../components/TodoCard.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { chats, preview } from '../lib/chats.svelte';
  import { addDays, formatWhen, localToday } from '../lib/format';
  import { app, can } from '../lib/state.svelte';
  import type { EventItem, Todo } from '../lib/types';

  /** The first page answers: What is next? What do I have to do? What is new? (plan 20.5) */
  const MAX_TODOS = 5;
  const MAX_CHATS = 3;
  const MAX_LATER = 3;
  /** From here on the Kader is asked to finish the planning. */
  const PLAN_DAYS = 14;

  let today = $state(localToday());
  let events = $state<EventItem[]>([]);
  let todos = $state<Todo[]>([]);
  let loaded = $state(false);
  let error = $state('');

  const show = $derived(app.me!.settings.list);

  async function load() {
    try {
      const [mine, all] = await Promise.all([
        api.get<{ today: string; events: EventItem[] }>('/api/events/mine'),
        app.config?.modules.todos ? api.get<Todo[]>('/api/todos') : [],
      ]);
      ({ today, events } = mine);
      todos = all.filter((t) => !t.done && t.assignee?.id === app.me?.id);
      error = '';
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loaded = true;
    }
  }

  $effect(() => {
    load();
    // An installed app often stays open for days
    const refresh = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  });

  const dated = $derived(
    events
      .filter((e) => e.date !== null)
      .sort((a, b) =>
        `${a.date} ${a.startTime ?? ''}`.localeCompare(`${b.date} ${b.startTime ?? ''}`),
      ),
  );
  /** Whoever declined sees the next one they come to; the answer can be changed in the list. */
  let kept = $state<string | null>(null);
  const next = $derived(
    dated.find((e) => e.id === kept) ?? dated.find((e) => e.myStatus !== 'abgemeldet'),
  );
  const alone = $derived(next?.personal === true && next.kader.length === 0);
  const later = $derived(dated.filter((e) => e.id !== next?.id).slice(0, MAX_LATER));

  /** Unofficial events need a yes, at official ones everybody counts as coming. */
  const unanswered = $derived(
    dated.filter(
      (e) => e.id !== next?.id && e.canRespond && !e.category.official && e.myStatus === 'offen',
    ),
  );
  /** Kader: no date yet, or soon and not planned; if somebody is responsible, only for them. */
  const toPlan = $derived(
    events.filter((e) => {
      // The Termin-Kader only reads the planning
      if (!can('events.kaderArea')) return false;
      if (e.responsible.length > 0 && !e.responsible.some((p) => p.id === app.me?.id)) return false;
      if (e.date === null) return e.urgency !== null;
      return e.planning !== null && !e.planning.done && e.date <= addDays(today, PLAN_DAYS);
    }),
  );
  const unread = $derived(chats.list.filter((c) => c.unread > 0));
  const nothing = $derived(todos.length + unanswered.length + toPlan.length === 0);
</script>

<div class="page">
  <TopBar title="Hallo {app.me?.firstName ?? ''}">
    {#snippet actions()}
      <a class="icon-btn" href="/suche" aria-label="Suchen"><Icon name="search" /></a>
    {/snippet}
  </TopBar>

  {#if error && !next}
    <p class="empty error-text">{error}</p>
  {:else if loaded}
    <h2 class="section-title">Als Nächstes</h2>
    {#if next}
      <EventCard event={next} {today} show={{ ...show, location: true, status: false }} />
      {#if next.canRespond && !alone}
        <AnswerButtons
          event={next}
          onanswered={(status) => {
            kept = next.id;
            next.myStatus = status;
          }}
        />
      {/if}
    {:else}
      <p class="quiet">
        Kein Termin in Sicht. Sobald du zu einem Termin eingeladen bist, steht er hier.
      </p>
    {/if}

    <h2 class="section-title">Zu erledigen</h2>
    {#if nothing}
      <p class="quiet">Alles erledigt. Offene Einladungen und ToDos erscheinen hier.</p>
    {/if}
    {#if unanswered.length + toPlan.length > 0}
      <div class="card tasks">
        {#each unanswered as e (e.id)}
          <a class="list-item" href="/termine/{e.id}">
            <span class="leading"><Icon name="help" /></span>
            <span class="grow">
              <span class="title">Kommst du? {e.title}</span>
              <span class="sub">{formatWhen(e, today)}</span>
            </span>
            <span class="muted"><Icon name="chevron" size={20} /></span>
          </a>
        {/each}
        {#each toPlan as e (e.id)}
          <a class="list-item" href="/termine/{e.id}">
            <span class="leading"><Icon name="edit" /></span>
            <span class="grow">
              <span class="title">{e.date ? 'Fertig planen' : 'Datum festlegen'}: {e.title}</span>
              <span class="sub">
                {formatWhen(e, today)}{e.planning ? ` · ${e.planning.name}` : ''}
              </span>
            </span>
            <span class="muted"><Icon name="chevron" size={20} /></span>
          </a>
        {/each}
      </div>
    {/if}
    {#each todos.slice(0, MAX_TODOS) as t (t.id)}
      <TodoCard
        todo={{ id: t.id, text: t.text, dueDate: t.dueDate, eventTitle: t.event?.title ?? null }}
        {today}
      />
    {/each}
    {#if todos.length > MAX_TODOS}
      <a class="btn btn-text" href="/todos">Alle {todos.length} ToDos</a>
    {/if}

    {#if unread.length > 0}
      <h2 class="section-title">Neu</h2>
      <div class="card">
        {#each unread.slice(0, MAX_CHATS) as c (c.id)}
          <a class="list-item" href="/chats/{c.id}">
            <ChatAvatar chat={c} />
            <span class="grow">
              <span class="title">{c.title}</span>
              <span class="sub">{preview(c.last)}</span>
            </span>
            <span class="unread" aria-label="{c.unread} ungelesen">{c.unread}</span>
          </a>
        {/each}
      </div>
      {#if unread.length > MAX_CHATS}<a class="btn btn-text" href="/chats">Alle Chats</a>{/if}
    {/if}

    <FirstSteps />

    {#if later.length > 0}
      <h2 class="section-title">Danach</h2>
      {#each later as e (e.id)}
        <EventCard event={e} {today} {show} />
      {/each}
      <a class="btn btn-text" href="/termine">Alle Termine</a>
    {/if}
  {/if}
</div>

<CreateButton onsaved={load} />

<style>
  .quiet {
    margin: 0 16px 8px;
    color: var(--text-muted);
  }

  .tasks {
    margin-bottom: 10px;
  }

  .tasks .title,
  .tasks .sub {
    white-space: normal;
  }
</style>
