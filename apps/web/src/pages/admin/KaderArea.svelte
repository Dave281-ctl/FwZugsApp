<script lang="ts">
  import Icon from '../../components/Icon.svelte';
  import StatusDot from '../../components/StatusDot.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { app } from '../../lib/state.svelte';
  import { showToast } from '../../lib/toast.svelte';
  import type { PlanningStatusDef } from '../../lib/types';

  type Mode = 'document' | 'status';

  let mode = $state<Mode | null>(null);
  let statuses = $state<PlanningStatusDef[]>([]);
  let editing = $state<string | null>(null);
  let draft = $state({ name: '', color: '#3b82d6', done: false, active: true });

  const load = async () =>
    (statuses = await api.get<PlanningStatusDef[]>('/api/planning-statuses'));

  $effect(() => {
    Promise.all([
      api
        .get<{ planning: { mode: Mode } }>('/api/admin/settings')
        .then((s) => (mode = s.planning.mode)),
      load(),
    ]).catch((err: unknown) => showToast(errorMessage(err), 'error'));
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

  async function setMode(value: Mode) {
    if (await run(() => api.put('/api/admin/settings/planning', { mode: value }))) mode = value;
  }

  function edit(s: PlanningStatusDef | null) {
    editing = s?.id ?? 'new';
    draft = s
      ? { name: s.name, color: s.color, done: s.done, active: s.active }
      : { name: '', color: '#3b82d6', done: false, active: true };
  }

  async function save(e: Event) {
    e.preventDefault();
    const ok = await run(() =>
      editing === 'new'
        ? api.post('/api/admin/planning-statuses', draft)
        : api.patch(`/api/admin/planning-statuses/${editing}`, draft),
    );
    if (ok) editing = null;
  }

  async function remove(s: PlanningStatusDef) {
    if (!confirm(`Status «${s.name}» löschen?`)) return;
    await run(() => api.del(`/api/admin/planning-statuses/${s.id}`));
  }

  async function move(index: number, delta: number) {
    const next = [...statuses];
    const target = index + delta;
    [next[index], next[target]] = [next[target]!, next[index]!];
    statuses = next;
    await run(() =>
      api.put('/api/admin/planning-statuses/order', { ids: statuses.map((s) => s.id) }),
    );
  }
</script>

{#snippet form()}
  <form class="edit" onsubmit={save}>
    <label class="field">
      <span>Name</span>
      <input class="input" required maxlength="40" bind:value={draft.name} />
    </label>
    <label class="field color">
      <span>Farbe</span>
      <input type="color" bind:value={draft.color} />
    </label>
    <label class="switch-row">
      <span class="grow">
        <span>Abgeschlossen</span>
        <span class="sub">Die Übung ist fertig geplant.</span>
      </span>
      <input type="checkbox" class="switch" bind:checked={draft.done} />
    </label>
    <label class="switch-row">
      <span class="grow">
        <span>Wählbar</span>
        <span class="sub">Aus: bleibt nur bei bisherigen Terminen.</span>
      </span>
      <input type="checkbox" class="switch" bind:checked={draft.active} />
    </label>
    <div class="button-row">
      <button class="btn btn-primary">Speichern</button>
      <button type="button" class="btn btn-text" onclick={() => (editing = null)}>Abbrechen</button>
    </div>
  </form>
{/snippet}

<div class="page">
  <TopBar title="Kader-Bereich" back="/admin" />

  {#if mode}
    <div class="content">
      <div class="segmented">
        <button class={{ active: mode === 'document' }} onclick={() => setMode('document')}>
          Kader-Dokument
        </button>
        <button class={{ active: mode === 'status' }} onclick={() => setMode('status')}>
          Planungsstatus
        </button>
      </div>
      <p class="hint explain">
        {#if mode === 'document'}
          Das Kader lädt das Übungsprogramm als Word oder PDF hoch. Alle Versionen bleiben erhalten.
          {#if !app.config?.modules.documents}
            <strong>
              Das Modul «Dokumente in Terminen» ist ausgeschaltet, darum erscheint zurzeit nichts.
            </strong>
          {/if}
        {:else}
          Das Kader setzt nur, wie weit eine Übung geplant ist.
        {/if}
        Beim Wechseln geht nichts verloren.
      </p>
    </div>

    {#if mode === 'status'}
      <h2 class="section-title">Status</h2>
      <div class="card">
        {#each statuses as s, i (s.id)}
          {#if editing === s.id}
            {@render form()}
          {:else}
            <div class="list-item">
              <button class={['plain', { off: !s.active }]} onclick={() => edit(s)}>
                <StatusDot status={s} />
                <span class="grow">
                  <span class="title">{s.name}</span>
                  {#if !s.active}<span class="sub">Nicht mehr wählbar</span>
                  {:else if s.done}<span class="sub">Abgeschlossen</span>{/if}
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
                disabled={i === statuses.length - 1}
                onclick={() => move(i, 1)}
              >
                <Icon name="down" size={20} />
              </button>
              <button class="icon-btn" aria-label="Löschen" onclick={() => remove(s)}>
                <Icon name="trash" size={20} />
              </button>
            </div>
          {/if}
        {/each}
        {#if editing === 'new'}
          {@render form()}
        {:else}
          <button class="list-item" onclick={() => edit(null)}>
            <span class="leading"><Icon name="plus" /></span>
            <span class="title">Status hinzufügen</span>
          </button>
        {/if}
      </div>
      <p class="hint content">Neue Termine beginnen mit dem obersten wählbaren Status.</p>
    {/if}
  {/if}
</div>

<style>
  .edit {
    padding: 16px;
    border-bottom: 1px solid var(--border);
  }

  .edit .switch-row {
    padding-inline: 0;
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

  .explain {
    margin-top: 12px;
  }

  .off {
    opacity: 0.55;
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
</style>
