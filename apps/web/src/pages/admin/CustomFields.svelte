<script lang="ts">
  import Icon from '../../components/Icon.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { showToast } from '../../lib/toast.svelte';
  import type { CustomFieldDef, FieldType } from '../../lib/types';

  const TYPES: Record<FieldType, string> = {
    text: 'Text',
    number: 'Zahl',
    date: 'Datum',
    boolean: 'Ja/Nein',
    select: 'Auswahl',
  };
  const VISIBILITY: Record<CustomFieldDef['visibility'], string> = {
    all: 'Alle',
    kader: 'Nur Kader',
    admin: 'Nur Admin',
  };
  const empty = () => ({
    name: '',
    type: 'text' as FieldType,
    options: '',
    visibility: 'all' as CustomFieldDef['visibility'],
  });

  let fields = $state<CustomFieldDef[]>([]);
  let loaded = $state(false);
  let editing = $state<string | null>(null);
  let draft = $state(empty());

  async function load() {
    fields = await api.get<CustomFieldDef[]>('/api/admin/custom-fields');
    loaded = true;
  }

  $effect(() => {
    load().catch((err: unknown) => showToast(errorMessage(err), 'error'));
  });

  function edit(f: CustomFieldDef | null) {
    editing = f?.id ?? 'new';
    draft = f ? { ...f, options: f.options.join('\n') } : empty();
  }

  async function save(e: Event) {
    e.preventDefault();
    const options = draft.options
      .split('\n')
      .map((o) => o.trim())
      .filter(Boolean);
    const body = {
      name: draft.name,
      type: draft.type,
      visibility: draft.visibility,
      options: draft.type === 'select' ? options : [],
    };
    try {
      if (editing === 'new') await api.post('/api/admin/custom-fields', body);
      else await api.patch(`/api/admin/custom-fields/${editing}`, body);
      editing = null;
      await load();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function remove(f: CustomFieldDef) {
    if (!confirm(`Feld «${f.name}» mit allen erfassten Werten löschen?`)) return;
    try {
      await api.del(`/api/admin/custom-fields/${f.id}`);
      await load();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }
</script>

{#snippet fieldForm()}
  <form class="edit" onsubmit={save}>
    <label class="field">
      <span>Name</span>
      <input class="input" required maxlength="60" bind:value={draft.name} />
    </label>
    <div class="two">
      <label class="field">
        <span>Feldtyp</span>
        <select class="input" disabled={editing !== 'new'} bind:value={draft.type}>
          {#each Object.entries(TYPES) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>
      <label class="field">
        <span>Sichtbar für</span>
        <select class="input" bind:value={draft.visibility}>
          {#each Object.entries(VISIBILITY) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>
    </div>
    {#if draft.type === 'select'}
      <label class="field">
        <span>Auswahl, eine pro Zeile</span>
        <textarea class="input" rows="4" required bind:value={draft.options}></textarea>
      </label>
    {/if}
    {#if editing === 'new'}
      <p class="hint">Der Feldtyp lässt sich später nicht mehr ändern.</p>
    {/if}
    <div class="button-row">
      <button class="btn btn-primary">Speichern</button>
      <button type="button" class="btn btn-text" onclick={() => (editing = null)}>Abbrechen</button>
    </div>
  </form>
{/snippet}

<div class="page">
  <TopBar title="Zusatzfelder" back="/admin">
    {#snippet actions()}
      <button class="icon-btn" aria-label="Feld hinzufügen" onclick={() => edit(null)}>
        <Icon name="plus" />
      </button>
    {/snippet}
  </TopBar>
  <p class="hint content">
    Eigene Felder für alle Personen, z.B. «Atemschutz-Untersuch bis» oder «Stiefelgrösse».
  </p>

  {#if editing === 'new'}
    <div class="card spaced">{@render fieldForm()}</div>
  {/if}

  {#if fields.length > 0}
    <div class="card">
      {#each fields as f (f.id)}
        {#if editing === f.id}
          {@render fieldForm()}
        {:else}
          <div class="list-item">
            <button class="grow plain" onclick={() => edit(f)}>
              <span class="title">{f.name}</span>
              <span class="sub">{TYPES[f.type]} · {VISIBILITY[f.visibility]}</span>
            </button>
            <button class="icon-btn" aria-label="Löschen" onclick={() => remove(f)}>
              <Icon name="trash" size={20} />
            </button>
          </div>
        {/if}
      {/each}
    </div>
  {:else if loaded && editing !== 'new'}
    <p class="empty">Noch keine Zusatzfelder.</p>
  {/if}
</div>

<style>
  .edit {
    padding: 16px;
    border-bottom: 1px solid var(--border);
  }

  .plain {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
</style>
