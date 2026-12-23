<script lang="ts">
  import { untrack } from 'svelte';
  import { api, errorMessage } from '../lib/api';
  import { formatDay, localToday } from '../lib/format';
  import { app, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { EventDetail, PersonRef, Todo } from '../lib/types';
  import CheckButton from './CheckButton.svelte';
  import ContactHint from './ContactHint.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** ToDos of an event with a quick input line (plan 8.1). */
  let {
    eventId,
    todos,
    target,
    onchange,
  }: {
    eventId: string;
    todos: NonNullable<EventDetail['todos']>;
    /** ToDo to scroll to and highlight briefly. */
    target?: string;
    onchange: () => Promise<unknown>;
  } = $props();

  const today = localToday();

  let highlighted = $state<string | null>(null);
  let shown = false;

  /** Only once, when the list first shows the ToDo, not again after a reload. */
  function show(node: HTMLElement, todoId: string) {
    if (shown || todoId !== untrack(() => target)) return;
    shown = true;
    node.scrollIntoView({ block: 'center' });
    highlighted = todoId;
    setTimeout(() => (highlighted = null), 1800);
  }
  let text = $state('');
  let busy = $state(false);
  let people = $state<PersonRef[]>([]);
  let edited = $state<{ id: string; text: string; assigneeId: string; dueDate: string } | null>(
    null,
  );

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false;
    busy = true;
    try {
      await action();
      await onchange();
      return true;
    } catch (err) {
      showToast(errorMessage(err), 'error');
      return false;
    } finally {
      busy = false;
    }
  }

  async function add(e: Event) {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    if (await run(() => api.post(`/api/events/${eventId}/todos`, { text: value }))) text = '';
  }

  /** The Mannschaft only sees its own ones anyway. */
  const who = (t: Todo) =>
    t.assignee && (todos.canManage || t.assignee.id !== app.me?.id) ? displayName(t.assignee) : '';

  const toggle = (t: Todo) => run(() => api.put(`/api/todos/${t.id}/done`, { done: !t.done }));

  async function open(t: Todo) {
    try {
      people = await api.get<PersonRef[]>(`/api/events/${eventId}/assignable`);
      edited = {
        id: t.id,
        text: t.text,
        assigneeId: t.assignee?.id ?? '',
        dueDate: t.dueDate ?? '',
      };
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  /** A contact without login does not learn about the ToDo in the app. */
  let unreached = $state<{ id: string; text: string } | null>(null);

  async function save(e: Event) {
    e.preventDefault();
    const x = edited;
    if (!x) return;
    const before = todos.list.find((t) => t.id === x.id)?.assignee?.id ?? '';
    const contact = people.find((p) => p.id === x.assigneeId && !p.hasLogin);
    const ok = await run(() =>
      api.put(`/api/todos/${x.id}`, {
        text: x.text,
        assigneeId: x.assigneeId || null,
        dueDate: x.dueDate || null,
      }),
    );
    if (!ok) return;
    edited = null;
    if (contact && contact.id !== before) {
      const due = x.dueDate ? ` (bis ${formatDay(x.dueDate, today)})` : '';
      unreached = { id: contact.id, text: `Neues ToDo für dich: ${x.text}${due}` };
    }
  }

  async function remove() {
    const id = edited?.id;
    if (!id || !confirm('ToDo löschen?')) return;
    if (await run(() => api.del(`/api/todos/${id}`))) edited = null;
  }
</script>

<div class="card">
  {#each todos.list as t (t.id)}
    <div
      class={['list-item', { highlighted: highlighted === t.id }]}
      {@attach (node) => show(node, t.id)}
    >
      <CheckButton
        checked={t.done}
        label={`«${t.text}» erledigt`}
        disabled={!t.canCheck}
        onclick={() => toggle(t)}
      />
      <svelte:element
        this={todos.canManage ? 'button' : 'span'}
        class="grow main"
        role={todos.canManage ? 'button' : undefined}
        onclick={todos.canManage ? () => open(t) : undefined}
      >
        <span class={['text', { done: t.done }]}>{t.text}</span>
        {#if who(t) || t.dueDate}
          <span class="sub">
            {who(t)}{who(t) && t.dueDate ? ' · ' : ''}
            {#if t.dueDate}
              <span class={{ late: !t.done && t.dueDate < today }}>
                {!t.done && t.dueDate < today ? 'überfällig seit' : 'bis'}
                {formatDay(t.dueDate, today)}
              </span>
            {/if}
          </span>
        {/if}
      </svelte:element>
      {#if todos.canManage}<span class="muted"><Icon name="edit" size={18} /></span>{/if}
    </div>
  {/each}
  {#if todos.canManage}
    <form class="list-item" onsubmit={add}>
      <input
        class="quick"
        aria-label="Neues ToDo"
        placeholder="Neues ToDo"
        maxlength="300"
        enterkeyhint="done"
        bind:value={text}
      />
      <button class="icon-btn" aria-label="ToDo hinzufügen" disabled={!text.trim()}>
        <Icon name="plus" />
      </button>
    </form>
  {/if}
</div>

{#if edited}
  <Sheet title="ToDo" onclose={() => (edited = null)}>
    <form class="content" onsubmit={save}>
      <label class="field">
        <span>Was</span>
        <input class="input" required maxlength="300" bind:value={edited.text} />
      </label>
      <label class="field">
        <span>Wer</span>
        <select class="input" bind:value={edited.assigneeId}>
          <option value="">Niemand bestimmt</option>
          {#each people as p (p.id)}
            <option value={p.id}>{displayName(p)}{p.hasLogin ? '' : ' (kein Login)'}</option>
          {/each}
        </select>
      </label>
      <label class="field">
        <span>Bis wann</span>
        <input type="date" class="input" bind:value={edited.dueDate} />
      </label>
      <p class="hint">Mit Datum erscheint das ToDo in der Terminliste der Person.</p>
      <div class="button-row">
        <button class="btn btn-primary" disabled={busy}>Speichern</button>
        <button type="button" class="btn btn-text" disabled={busy} onclick={remove}>Löschen</button>
      </div>
    </form>
  </Sheet>
{/if}

{#if unreached}
  <ContactHint ids={[unreached.id]} text={unreached.text} onclose={() => (unreached = null)} />
{/if}

<style>
  .card {
    margin: 0;
  }

  .list-item {
    transition: background 0.4s;
  }

  .highlighted {
    background: color-mix(in srgb, var(--warning) 35%, var(--surface));
  }

  .main {
    align-self: stretch;
    justify-content: center;
    padding: 4px 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
  }

  .text {
    overflow-wrap: anywhere;
  }

  .sub {
    white-space: normal;
  }

  .done {
    color: var(--text-muted);
    text-decoration: line-through;
  }

  .late {
    color: var(--danger);
    font-weight: 600;
  }

  .quick {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    border: 0;
    outline: none;
    background: none;
    color: inherit;
    font: inherit;
  }
</style>
