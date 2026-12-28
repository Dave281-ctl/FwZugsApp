<script lang="ts">
  import CreateButton from '../components/CreateButton.svelte';
  import TodoList from '../components/TodoList.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { addDays, localToday } from '../lib/format';
  import { app, can } from '../lib/state.svelte';
  import type { Todo } from '../lib/types';

  /** All ToDos in one place (plan 20.3). target: ToDo to show, e.g. from a notification. */
  let { target }: { target?: string } = $props();

  type View = 'mine' | 'created' | 'kader';

  const today = localToday();
  const kader = can('todos.manage') || can('events.kaderArea');

  let list = $state<Todo[] | null>(null);
  let view = $state<View>('mine');
  let error = $state('');

  const isIn = (t: Todo, v: View) =>
    v === 'mine'
      ? t.assignee?.id === app.me?.id
      : v === 'created'
        ? t.creator?.id === app.me?.id
        : t.visibility === 'kader';

  const VIEWS: [View, string, string][] = [
    ['mine', 'Für mich', 'Alles, was du erledigen sollst. Gerade gibt es nichts zu tun.'],
    ['created', 'Von mir', 'ToDos, die du für dich oder andere erstellst.'],
    ['kader', 'Kader', 'Gemeinsame ToDos, die das ganze Kader sieht.'],
  ];
  const views = $derived(VIEWS.filter(([v]) => v !== 'kader' || kader));

  async function load() {
    try {
      list = await api.get<Todo[]>('/api/todos');
      error = '';
    } catch (err) {
      error = errorMessage(err);
    }
  }

  $effect(() => {
    load().then(() => {
      const t = list?.find((x) => x.id === target);
      const first = t && views.find(([v]) => isIn(t, v));
      if (first) view = first[0];
    });
    const refresh = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  });

  const shown = $derived(list?.filter((t) => isIn(t, view)) ?? []);
  const soon = addDays(today, 7);
  const parts = $derived(
    [
      {
        title: 'Überfällig',
        todos: shown.filter((t) => !t.done && t.dueDate && t.dueDate < today),
      },
      {
        title: 'Bald fällig',
        todos: shown.filter((t) => !t.done && t.dueDate && t.dueDate >= today && t.dueDate <= soon),
      },
      { title: 'Später', todos: shown.filter((t) => !t.done && t.dueDate && t.dueDate > soon) },
      { title: 'Ohne Datum', todos: shown.filter((t) => !t.done && !t.dueDate) },
      { title: 'Kürzlich erledigt', todos: shown.filter((t) => t.done) },
    ].filter((p) => p.todos.length > 0),
  );
  const open = $derived((v: View) => list?.filter((t) => !t.done && isIn(t, v)).length ?? 0);
</script>

<div class="page">
  <TopBar title="ToDos" />

  <div class="content">
    <div class="segmented" role="radiogroup" aria-label="Ansicht">
      {#each views as [value, label] (value)}
        <button
          role="radio"
          aria-checked={view === value}
          class={{ active: view === value }}
          onclick={() => (view = value)}
        >
          {label}{open(value) > 0 ? ` ${open(value)}` : ''}
        </button>
      {/each}
    </div>
  </div>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if list}
    {#if view !== 'kader' || can('todos.manage')}
      <div class="below">
        <TodoList todos={[]} adds={view === 'kader' ? 'kader' : 'privat'} onchange={load} />
      </div>
    {/if}
    {#each parts as part (part.title)}
      <h2 class="section-title">{part.title}</h2>
      <TodoList todos={part.todos} {target} onchange={load} />
    {:else}
      <p class="empty">{views.find(([v]) => v === view)?.[2]}</p>
    {/each}
  {/if}
</div>

<CreateButton onsaved={load} />
