<script lang="ts">
  import BirthdayCard from '../components/BirthdayCard.svelte';
  import CreateButton from '../components/CreateButton.svelte';
  import EventCard from '../components/EventCard.svelte';
  import EventsSwitch from '../components/EventsSwitch.svelte';
  import Icon from '../components/Icon.svelte';
  import TodoCard from '../components/TodoCard.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { localToday } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import type { Birthday, EventItem, MyTodo } from '../lib/types';

  let past = $state(false);
  let today = $state(localToday());
  let events = $state<EventItem[]>([]);
  let todos = $state<MyTodo[]>([]);
  let birthdays = $state<Birthday[]>([]);
  let loaded = $state(false);
  let error = $state('');

  const show = $derived(app.me!.settings.list);

  async function load(showPast: boolean) {
    try {
      const res = await api.get<{
        today: string;
        events: EventItem[];
        todos: MyTodo[];
        birthdays: Birthday[];
      }>(`/api/events/mine?past=${showPast ? 1 : 0}`);
      if (showPast !== past) return;
      today = res.today;
      events = res.events;
      todos = show.todos ? res.todos : [];
      birthdays = show.birthdays ? res.birthdays : [];
      error = '';
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loaded = true;
    }
  }

  $effect(() => {
    const showPast = past;
    load(showPast);
    // An installed app often stays open for days
    const refresh = () => document.visibilityState === 'visible' && load(showPast);
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  });

  function toggle() {
    loaded = false;
    events = [];
    todos = [];
    birthdays = [];
    past = !past;
  }

  type Entry =
    | { event: number; date: string | null }
    | { todo: MyTodo; date: string }
    | { birthday: Birthday; date: string };

  const key = (x: Entry) =>
    'todo' in x
      ? x.todo.id
      : 'birthday' in x
        ? `birthday-${x.birthday.id}`
        : (events[x.event]?.id ?? x.event);

  /** Order of plan 5.2. Events are addressed by index, because the cards change them. */
  const parts = $derived.by(() => {
    const entries = events.map((e, i): Entry => ({ event: i, date: e.date }));
    if (past) return [{ title: null, entries }];
    const due = [
      ...todos.map((todo): Entry => ({ todo, date: todo.dueDate! })),
      ...birthdays.map((birthday): Entry => ({ birthday, date: birthday.date })),
    ];
    const current = (x: Entry) => x.date !== null && x.date <= today;
    const later = (x: Entry) => x.date !== null && x.date > today;
    return [
      { title: 'Heute', entries: [...entries.filter(current), ...due.filter(current)] },
      { title: 'Noch ohne Datum', entries: entries.filter((x) => x.date === null) },
      {
        title: 'Demnächst',
        // The sort is stable: on the same day events come first
        entries: [...entries.filter(later), ...due.filter(later)].sort((a, b) =>
          a.date! < b.date! ? -1 : a.date! > b.date! ? 1 : 0,
        ),
      },
    ].filter((p) => p.entries.length > 0);
  });
</script>

<div class="page">
  <TopBar title={past ? 'Frühere Termine' : 'Termine'}>
    {#snippet actions()}
      <a class="icon-btn" href="/suche" aria-label="Suchen"><Icon name="search" /></a>
    {/snippet}
  </TopBar>
  <EventsSwitch />
  <button class="btn btn-text" onclick={toggle}>
    <Icon name={past ? 'down' : 'up'} size={18} />
    {past ? 'Zurück zu heute' : 'Frühere anzeigen'}
  </button>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if loaded && events.length + todos.length + birthdays.length === 0}
    <p class="empty">
      {past
        ? 'Es gibt keine früheren Termine.'
        : 'Du hast keine anstehenden Termine. Hier steht alles, wozu du eingeladen bist, und was du mit «＋» selbst einträgst.'}
    </p>
  {:else}
    {#each parts as part (part.title)}
      {#if part.title}<h2 class="section-title">{part.title}</h2>{/if}
      {#each part.entries as x (key(x))}
        {#if 'todo' in x}
          <TodoCard todo={x.todo} {today} />
        {:else if 'birthday' in x}
          <BirthdayCard birthday={x.birthday} {today} />
        {:else if events[x.event]}
          <EventCard bind:event={events[x.event]!} {today} {show} swipe />
        {/if}
      {/each}
    {/each}
  {/if}
</div>

<CreateButton onsaved={() => load(past)} />
