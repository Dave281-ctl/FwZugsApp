<script lang="ts">
  import CategoryIcon from '../../components/CategoryIcon.svelte';
  import Icon from '../../components/Icon.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { CATEGORY_ICONS } from '../../lib/categoryIcons';
  import { showToast } from '../../lib/toast.svelte';
  import type { Category } from '../../lib/types';

  let categories = $state<Category[]>([]);
  let editing = $state<string | null>(null);
  let draft = $state({ name: '', official: true, color: '#d93a2f', icon: 'star' });

  const current = $derived(categories.find((c) => c.id === editing));

  async function load() {
    categories = await api.get<Category[]>('/api/event-categories');
  }

  $effect(() => {
    load().catch((err: unknown) => showToast(errorMessage(err), 'error'));
  });

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      await load();
      return true;
    } catch (err) {
      showToast(errorMessage(err), 'error');
      return false;
    }
  }

  function edit(c: Category | null) {
    editing = c?.id ?? 'new';
    draft = c
      ? { name: c.name, official: c.official, color: c.color, icon: c.icon }
      : { name: '', official: true, color: '#d93a2f', icon: 'star' };
  }

  async function save(e: Event) {
    e.preventDefault();
    const ok = await run(() =>
      editing === 'new'
        ? api.post('/api/admin/event-categories', draft)
        : api.patch(`/api/admin/event-categories/${editing}`, draft),
    );
    if (ok) editing = null;
  }

  async function remove(c: Category) {
    if (!confirm(`Kategorie «${c.name}» löschen?`)) return;
    await run(() => api.del(`/api/admin/event-categories/${c.id}`));
  }

  async function move(index: number, delta: number) {
    const target = index + delta;
    const next = [...categories];
    [next[index], next[target]] = [next[target]!, next[index]!];
    categories = next;
    await run(() =>
      api.put('/api/admin/event-categories/order', { ids: categories.map((c) => c.id) }),
    );
  }

  async function uploadIcon(e: Event, id: string) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const data = new FormData();
    data.append('file', file);
    await run(() => api.put(`/api/admin/event-categories/${id}/icon`, data));
    input.value = '';
  }
</script>

{#snippet categoryForm()}
  <form class="edit" onsubmit={save}>
    <label class="field">
      <span>Name</span>
      <input class="input" required maxlength="40" bind:value={draft.name} />
    </label>
    <div class="segmented">
      <button
        type="button"
        class={{ active: draft.official }}
        onclick={() => (draft.official = true)}
      >
        Offiziell
      </button>
      <button
        type="button"
        class={{ active: !draft.official }}
        onclick={() => (draft.official = false)}
      >
        Inoffiziell
      </button>
    </div>
    <p class="hint">
      Bei offiziellen Terminen gilt man als dabei, bis man sich abmeldet. Bei inoffiziellen sagt man
      «Bin dabei».
    </p>
    <label class="field color">
      <span>Farbe</span>
      <input type="color" bind:value={draft.color} />
    </label>

    <div class="field">
      <span>Symbol</span>
      {#if current?.iconUrl}
        <div class="own">
          <CategoryIcon category={current} size={40} />
          <button
            type="button"
            class="btn btn-text"
            onclick={() => run(() => api.del(`/api/admin/event-categories/${editing}/icon`))}
          >
            Eigenes Symbol entfernen
          </button>
        </div>
      {:else}
        <div class="icons" role="radiogroup" aria-label="Symbol">
          {#each Object.entries(CATEGORY_ICONS) as [key, { label }] (key)}
            <button
              type="button"
              role="radio"
              aria-checked={draft.icon === key}
              aria-label={label}
              title={label}
              class={{ active: draft.icon === key }}
              onclick={() => (draft.icon = key)}
            >
              <CategoryIcon category={{ icon: key, iconUrl: null, color: draft.color }} size={26} />
            </button>
          {/each}
        </div>
      {/if}
      {#if current}
        {const id = $derived(current.id)}
        <label class="btn btn-outline">
          Eigenes Symbol wählen
          <input type="file" accept="image/*" hidden onchange={(e) => uploadIcon(e, id)} />
        </label>
      {:else}
        <p class="hint">Ein eigenes Symbol kannst du nach dem Speichern hochladen.</p>
      {/if}
    </div>

    <div class="button-row">
      <button class="btn btn-primary">Speichern</button>
      <button type="button" class="btn btn-text" onclick={() => (editing = null)}>Abbrechen</button>
    </div>
  </form>
{/snippet}

<div class="page">
  <TopBar title="Kategorien" back="/admin">
    {#snippet actions()}
      <button class="icon-btn" aria-label="Kategorie hinzufügen" onclick={() => edit(null)}>
        <Icon name="plus" />
      </button>
    {/snippet}
  </TopBar>

  {#if editing === 'new'}
    <div class="card spaced">{@render categoryForm()}</div>
  {/if}

  <div class="card">
    {#each categories as c, i (c.id)}
      {#if editing === c.id}
        {@render categoryForm()}
      {:else}
        <div class="list-item">
          <button class="plain" onclick={() => edit(c)}>
            <CategoryIcon category={c} size={28} />
            <span class="grow">
              <span class="title">{c.name}</span>
              <span class="sub">{c.official ? 'Offiziell' : 'Inoffiziell'}</span>
            </span>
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
            disabled={i === categories.length - 1}
            onclick={() => move(i, 1)}
          >
            <Icon name="down" size={20} />
          </button>
          <button class="icon-btn" aria-label="Löschen" onclick={() => remove(c)}>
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

  .plain {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .color {
    margin-top: 16px;
  }

  .color input {
    width: 72px;
    height: 44px;
    padding: 4px;
    border: 1.5px solid var(--border);
    border-radius: 12px;
    background: none;
  }

  .icons {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(48px, 1fr));
    gap: 6px;
  }

  .icons button {
    display: grid;
    place-items: center;
    height: 48px;
    border: 1.5px solid transparent;
    border-radius: 12px;
    background: none;
    cursor: pointer;
  }

  .icons button.active {
    border-color: var(--text);
    background: var(--surface-2);
  }

  .own {
    display: flex;
    align-items: center;
    gap: 12px;
  }
</style>
