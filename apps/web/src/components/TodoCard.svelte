<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { formatDay } from '../lib/format';
  import { showToast } from '../lib/toast.svelte';
  import type { MyTodo } from '../lib/types';
  import CheckButton from './CheckButton.svelte';

  let { todo, today }: { todo: MyTodo; today: string } = $props();

  // Stays in the list until the next visit, so a wrong tap can be taken back
  let done = $state(false);
  const late = $derived(!done && todo.dueDate !== null && todo.dueDate < today);

  const when = $derived(
    todo.dueDate === null
      ? ''
      : late
        ? `überfällig seit ${formatDay(todo.dueDate, today)}`
        : todo.dueDate === today
          ? 'heute'
          : `bis ${formatDay(todo.dueDate, today)}`,
  );

  async function toggle() {
    const before = done;
    done = !before;
    try {
      await api.put(`/api/todos/${todo.id}/done`, { done });
    } catch (err) {
      done = before;
      showToast(errorMessage(err), 'error');
    }
  }
</script>

<div class={['todo', { done }]}>
  <CheckButton checked={done} label={`«${todo.text}» erledigt`} onclick={toggle} />
  <a class="grow" href="/todos/{todo.id}">
    <span class="text">{todo.text}</span>
    {#if when || todo.eventTitle}
      <span class="sub">
        <span class={{ late }}>{when}</span>
        {when && todo.eventTitle ? '· ' : ''}{todo.eventTitle ?? ''}
      </span>
    {/if}
  </a>
</div>

<style>
  .todo {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 12px 10px;
    padding: 8px 14px 8px 18px;
    border-radius: var(--radius);
    background: var(--surface);
  }

  a {
    min-height: 44px;
    justify-content: center;
    text-decoration: none;
  }

  .text {
    font-weight: 500;
    overflow-wrap: anywhere;
  }

  .done .text {
    color: var(--text-muted);
    text-decoration: line-through;
  }

  .late {
    color: var(--danger);
    font-weight: 600;
  }
</style>
