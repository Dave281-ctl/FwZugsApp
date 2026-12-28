<script lang="ts">
  import { untrack } from 'svelte';
  import { api, errorMessage } from '../lib/api';
  import { formatDay, localToday } from '../lib/format';
  import { app, displayName } from '../lib/state.svelte';
  import { audience } from '../lib/todos';
  import { showToast } from '../lib/toast.svelte';
  import type { Todo, TodoVisibility } from '../lib/types';
  import CheckButton from './CheckButton.svelte';
  import Icon from './Icon.svelte';
  import TodoForm from './TodoForm.svelte';

  /** ToDos with a quick input line, in an event and in the overview (plan 8.1). */
  let {
    todos,
    target,
    eventId,
    adds,
    onchange,
  }: {
    todos: Todo[];
    /** ToDo to scroll to and highlight briefly. */
    target?: string;
    /** In an event: new ones belong to it. */
    eventId?: string;
    /** Who sees new ones; without it there is no input line. */
    adds?: TodoVisibility;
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
  /** Open form: a ToDo, or «new» with the text typed so far. */
  let edited = $state<Todo | 'new' | null>(null);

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
    const body = { text: value, visibility: adds, eventId: eventId ?? null };
    if (await run(() => api.post('/api/todos', body))) text = '';
  }

  const toggle = (t: Todo) => run(() => api.put(`/api/todos/${t.id}/done`, { done: !t.done }));

  const newAudience = $derived(
    audience({ visibility: adds ?? 'privat', creator: app.me, assignee: null, helpers: [] }),
  );
</script>

<div class="card">
  {#each todos as t (t.id)}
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
        this={t.canEdit ? 'button' : 'span'}
        class="grow main"
        role={t.canEdit ? 'button' : undefined}
        onclick={t.canEdit ? () => (edited = t) : undefined}
      >
        <span class={['text', { done: t.done }]}>{t.text}</span>
        <span class="sub">
          {[
            t.assignee
              ? t.assignee.id === app.me?.id
                ? 'Du'
                : displayName(t.assignee)
              : 'Noch offen, wer es macht',
            !eventId && t.event?.title,
          ]
            .filter(Boolean)
            .join(' · ')}
          {#if t.dueDate}
            ·
            <span class={{ late: !t.done && t.dueDate < today }}>
              {!t.done && t.dueDate < today ? 'überfällig seit' : 'bis'}
              {formatDay(t.dueDate, today)}
            </span>
          {/if}
        </span>
        <span class="sub seen">
          <Icon name={t.visibility === 'kader' ? 'people' : 'lock'} size={14} />
          <span>Sichtbar für: {audience(t)}</span>
        </span>
      </svelte:element>
      {#if t.canEdit}<span class="muted"><Icon name="edit" size={18} /></span>{/if}
    </div>
  {/each}
  {#if adds}
    <form class="list-item" onsubmit={add}>
      <span class="grow">
        <input
          class="quick"
          aria-label="Neues ToDo"
          placeholder="Neues ToDo"
          maxlength="300"
          enterkeyhint="done"
          bind:value={text}
        />
        {#if text.trim()}<span class="sub">Sichtbar für: {newAudience}</span>{/if}
      </span>
      <button type="button" class="btn btn-text" onclick={() => (edited = 'new')}>Details</button>
      <button class="icon-btn" aria-label="ToDo hinzufügen" disabled={!text.trim() || busy}>
        <Icon name="plus" />
      </button>
    </form>
  {/if}
</div>

{#if edited}
  <TodoForm
    todo={edited === 'new' ? undefined : edited}
    initial={{ text, visibility: adds, eventId }}
    onclose={() => (edited = null)}
    onsaved={async () => {
      if (edited === 'new') text = '';
      await onchange();
    }}
  />
{/if}

<style>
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

  .seen {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .seen > :global(svg) {
    flex: none;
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
    width: 100%;
    min-width: 0;
    min-height: 44px;
    border: 0;
    outline: none;
    background: none;
    color: inherit;
    font: inherit;
  }
</style>
