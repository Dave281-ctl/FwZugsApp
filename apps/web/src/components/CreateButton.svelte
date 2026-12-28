<script lang="ts">
  import { app, can } from '../lib/state.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import TodoForm from './TodoForm.svelte';

  /** «＋» at the bottom right: the same everywhere, for an event or a ToDo (plan 20.5). */
  let { onsaved }: { onsaved?: () => Promise<unknown> } = $props();

  let open = $state<'menu' | 'todo' | null>(null);
</script>

{#if app.config?.modules.todos}
  <button class="fab" aria-label="Termin oder ToDo erstellen" onclick={() => (open = 'menu')}>
    <Icon name="plus" size={28} />
  </button>
{:else}
  <a class="fab" href="/termine/neu" aria-label="Termin erstellen">
    <Icon name="plus" size={28} />
  </a>
{/if}

{#if open === 'menu'}
  <Sheet title="Was möchtest du erstellen?" onclose={() => (open = null)}>
    <a class="list-item" href="/termine/neu">
      <span class="leading"><Icon name="calendar" /></span>
      <span class="grow">
        <span class="title">Termin</span>
        <span class="sub wrap">
          {can('events.create')
            ? 'Für den Zug, nur für dich oder mit Eingeladenen'
            : 'Nur für dich oder mit Eingeladenen'}
        </span>
      </span>
    </a>
    <button class="list-item" onclick={() => (open = 'todo')}>
      <span class="leading"><Icon name="checklist" /></span>
      <span class="grow">
        <span class="title">ToDo</span>
        <span class="sub wrap">Etwas, das erledigt werden muss, mit oder ohne Termin</span>
      </span>
    </button>
  </Sheet>
{:else if open === 'todo'}
  <TodoForm onclose={() => (open = null)} onsaved={async () => onsaved?.()} />
{/if}

<style>
  .fab {
    position: fixed;
    right: max(16px, calc(50vw - 304px));
    bottom: calc(76px + env(safe-area-inset-bottom));
    z-index: 15;
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border: 0;
    border-radius: 50%;
    background: var(--color-primary);
    color: #fff;
    box-shadow: 0 4px 14px rgb(0 0 0 / 35%);
    cursor: pointer;
  }

  .wrap {
    white-space: normal;
  }
</style>
