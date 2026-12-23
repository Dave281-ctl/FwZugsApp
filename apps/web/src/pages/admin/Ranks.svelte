<script lang="ts">
  import Icon from '../../components/Icon.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { showToast } from '../../lib/toast.svelte';
  import type { Group, Rank } from '../../lib/types';

  let ranks = $state<Rank[]>([]);
  let editing = $state<string | null>(null);
  let draft = $state({ name: '', short: '', defaultGroup: 'mannschaft' as Group });

  async function load() {
    ranks = await api.get<Rank[]>('/api/ranks');
  }

  $effect(() => {
    load();
  });

  function edit(r: Rank | null) {
    editing = r?.id ?? 'new';
    draft = r
      ? { name: r.name, short: r.short, defaultGroup: r.defaultGroup }
      : { name: '', short: '', defaultGroup: 'mannschaft' };
  }

  async function save(e: Event) {
    e.preventDefault();
    try {
      if (editing === 'new') await api.post('/api/admin/ranks', draft);
      else await api.patch(`/api/admin/ranks/${editing}`, draft);
      editing = null;
      await load();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function remove(r: Rank) {
    if (!confirm(`Dienstgrad «${r.name}» löschen?`)) return;
    try {
      await api.del(`/api/admin/ranks/${r.id}`);
      await load();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= ranks.length) return;
    const next = [...ranks];
    [next[index], next[target]] = [next[target]!, next[index]!];
    ranks = next;
    await api.put('/api/admin/ranks/order', { ids: ranks.map((r) => r.id) });
  }
</script>

{#snippet rankForm()}
  <form class="edit" onsubmit={save}>
    <div class="two">
      <label class="field">
        <span>Name</span><input class="input" required bind:value={draft.name} />
      </label>
      <label class="field">
        <span>Kürzel</span><input class="input" required bind:value={draft.short} />
      </label>
    </div>
    <div class="segmented">
      <button
        type="button"
        class={{ active: draft.defaultGroup === 'mannschaft' }}
        onclick={() => (draft.defaultGroup = 'mannschaft')}
      >
        Mannschaft
      </button>
      <button
        type="button"
        class={{ active: draft.defaultGroup === 'kader' }}
        onclick={() => (draft.defaultGroup = 'kader')}
      >
        Kader
      </button>
    </div>
    <p class="hint">
      Standard-Gruppe: wird gesetzt, wenn eine Person diesen Dienstgrad erhält. Bestehende Personen
      ändern sich nicht.
    </p>
    <div class="button-row">
      <button class="btn btn-primary">Speichern</button>
      <button type="button" class="btn btn-text" onclick={() => (editing = null)}>Abbrechen</button>
    </div>
  </form>
{/snippet}

<div class="page">
  <TopBar title="Dienstgrade" back="/admin">
    {#snippet actions()}
      <button class="icon-btn" aria-label="Dienstgrad hinzufügen" onclick={() => edit(null)}>
        <Icon name="plus" />
      </button>
    {/snippet}
  </TopBar>

  {#if editing === 'new'}
    <div class="card spaced">{@render rankForm()}</div>
  {/if}

  <div class="card">
    {#each ranks as r, i (r.id)}
      {#if editing === r.id}
        {@render rankForm()}
      {:else}
        <div class="list-item">
          <button class="grow plain" onclick={() => edit(r)}>
            <span class="title">{r.name} <span class="muted">({r.short})</span></span>
            <span class="sub">{r.defaultGroup === 'kader' ? 'Kader' : 'Mannschaft'}</span>
          </button>
          <button
            class="icon-btn"
            aria-label="Nach oben"
            disabled={i === 0}
            onclick={() => move(i, -1)}
          >
            <Icon name="up" size={20} />
          </button>
          <button
            class="icon-btn"
            aria-label="Nach unten"
            disabled={i === ranks.length - 1}
            onclick={() => move(i, 1)}
          >
            <Icon name="down" size={20} />
          </button>
          <button class="icon-btn" aria-label="Löschen" onclick={() => remove(r)}>
            <Icon name="trash" size={20} />
          </button>
        </div>
      {/if}
    {/each}
  </div>
</div>

<style>
  .edit {
    padding: 16px;
    border-bottom: 1px solid var(--border);
  }

  .two {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: 12px;
  }

  .plain {
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    padding: 0;
  }
</style>
