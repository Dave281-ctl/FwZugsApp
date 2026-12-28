<script lang="ts">
  import { untrack } from 'svelte';
  import { api, errorMessage } from '../lib/api';
  import { formatDay, localToday } from '../lib/format';
  import { app, can, displayName } from '../lib/state.svelte';
  import { audience } from '../lib/todos';
  import { showToast } from '../lib/toast.svelte';
  import type { Todo, TodoOptions, TodoVisibility } from '../lib/types';
  import ContactHint from './ContactHint.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** Create or change a ToDo. The sentence above «Speichern» always says who will see it. */
  let {
    todo,
    initial = {},
    onclose,
    onsaved,
  }: {
    /** Without it a new one is created. */
    todo?: Todo;
    initial?: { text?: string; visibility?: TodoVisibility; eventId?: string };
    onclose: () => void;
    onsaved: () => Promise<unknown>;
  } = $props();

  const today = localToday();
  const me = app.me!;

  let options = $state<TodoOptions | null>(null);
  let busy = $state(false);
  let error = $state('');
  /** A contact without login does not learn about the ToDo in the app. */
  let unreached = $state<{ id: string; text: string } | null>(null);

  let form = $state(
    untrack(() => ({
      text: todo?.text ?? initial.text ?? '',
      visibility: todo?.visibility ?? initial.visibility ?? ('privat' as TodoVisibility),
      assigneeId:
        todo?.assignee?.id ?? ((todo?.visibility ?? initial.visibility) === 'kader' ? '' : me.id),
      dueDate: todo?.dueDate ?? '',
      eventId: todo?.event?.id ?? initial.eventId ?? '',
    })),
  );

  $effect(() => {
    api
      .get<TodoOptions>('/api/todos/options')
      .then((o) => (options = o))
      .catch((err: unknown) => (error = errorMessage(err)));
  });

  const creator = $derived(todo ? todo.creator : me);
  // Only the creator decides who sees it
  const canChoose = $derived(can('todos.manage') && creator?.id === me.id);
  const event = $derived(options?.events.find((e) => e.id === form.eventId));
  /** The current ones stay in the list, even if this person could not choose them. */
  const people = $derived.by(() => {
    const list = options?.people ?? [];
    const current = todo?.assignee;
    return current && !list.some((p) => p.id === current.id) ? [current, ...list] : list;
  });
  const events = $derived.by(() => {
    const list = options?.events ?? [];
    const current = todo?.event;
    return current && !list.some((e) => e.id === current.id)
      ? [{ ...current, personal: false, helpers: todo.helpers, visibleTo: [] }, ...list]
      : // Only private ToDos fit to a personal event
        list.filter((e) => form.visibility === 'privat' || !e.personal);
  });
  const assignee = $derived(people.find((p) => p.id === form.assigneeId) ?? null);
  const helpers = $derived(
    event?.helpers ?? (form.eventId === todo?.event?.id ? todo.helpers : []),
  );
  const seenBy = $derived(audience({ visibility: form.visibility, creator, assignee, helpers }));
  const blind = $derived(
    event && options && assignee && options.people.some((p) => p.id === assignee.id)
      ? !event.visibleTo.includes(assignee.id)
      : false,
  );

  function choose(visibility: TodoVisibility) {
    form.visibility = visibility;
    if (visibility === 'privat' && !form.assigneeId) form.assigneeId = me.id;
    if (visibility === 'kader' && event?.personal) form.eventId = '';
  }

  async function save(e: Event) {
    e.preventDefault();
    busy = true;
    error = '';
    const body = {
      text: form.text,
      visibility: form.visibility,
      assigneeId: form.assigneeId || null,
      dueDate: form.dueDate || null,
      eventId: form.eventId || null,
    };
    try {
      if (todo) await api.put(`/api/todos/${todo.id}`, body);
      else await api.post('/api/todos', body);
      await onsaved();
      if (assignee && !assignee.hasLogin && assignee.id !== todo?.assignee?.id) {
        const due = form.dueDate ? ` (bis ${formatDay(form.dueDate, today)})` : '';
        unreached = { id: assignee.id, text: `Neues ToDo für dich: ${form.text}${due}` };
      } else onclose();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  async function remove() {
    if (!todo || !confirm('ToDo löschen?')) return;
    busy = true;
    try {
      await api.del(`/api/todos/${todo.id}`);
      await onsaved();
      onclose();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }
</script>

{#if unreached}
  <ContactHint ids={[unreached.id]} text={unreached.text} {onclose} />
{:else}
  <Sheet title={todo ? 'ToDo' : 'Neues ToDo'} {onclose}>
    <form class="content" onsubmit={save}>
      <label class="field">
        <span>Was</span>
        <input class="input" required maxlength="300" bind:value={form.text} />
      </label>
      {#if canChoose}
        <div class="field">
          <span>Wer sieht es</span>
          <div class="segmented" role="radiogroup" aria-label="Wer sieht es">
            {#each [['privat', 'Privat'], ['kader', 'Ganzes Kader']] as [value, label] (value)}
              <button
                type="button"
                role="radio"
                aria-checked={form.visibility === value}
                class={{ active: form.visibility === value }}
                onclick={() => choose(value as TodoVisibility)}
              >
                {label}
              </button>
            {/each}
          </div>
        </div>
      {/if}
      {#if can('todos.assign')}
        <label class="field">
          <span>Wer macht es</span>
          <select class="input" bind:value={form.assigneeId}>
            {#if form.visibility === 'kader'}<option value="">Noch offen</option>{/if}
            {#each people as p (p.id)}
              <option value={p.id}>
                {p.id === me.id ? 'Ich' : displayName(p)}{p.hasLogin ? '' : ' (kein Login)'}
              </option>
            {/each}
          </select>
        </label>
      {/if}
      <label class="field">
        <span>Bis wann (optional)</span>
        <input type="date" class="input" bind:value={form.dueDate} />
      </label>
      <label class="field">
        <span>Zu welchem Termin (optional)</span>
        <select class="input" bind:value={form.eventId}>
          <option value="">Kein Termin</option>
          {#each events as e (e.id)}
            <option value={e.id}>
              {e.title}{e.date ? ` · ${formatDay(e.date, today)}` : ' · ohne Datum'}
            </option>
          {/each}
        </select>
      </label>
      <p class="seen" role="status">
        <Icon name={form.visibility === 'kader' ? 'people' : 'lock'} size={18} />
        <span>Sichtbar für: <b>{seenBy}</b></span>
      </p>
      {#if blind && assignee}
        <p class="error-text">{displayName(assignee)} sieht diesen Termin nicht.</p>
      {/if}
      {#if error}<p class="error-text" role="alert">{error}</p>{/if}
      <div class="button-row">
        <button class="btn btn-primary" disabled={busy || blind}>Speichern</button>
        {#if todo}
          <button type="button" class="btn btn-text" disabled={busy} onclick={remove}>
            Löschen
          </button>
        {/if}
      </div>
    </form>
  </Sheet>
{/if}

<style>
  .seen {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 4px 0 16px;
    padding: 12px;
    border-radius: 12px;
    background: var(--surface-2);
    font-size: 0.95rem;
  }
</style>
