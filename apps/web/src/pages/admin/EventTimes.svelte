<script lang="ts">
  import Icon from '../../components/Icon.svelte';
  import TimeField from '../../components/TimeField.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { showToast } from '../../lib/toast.svelte';

  type Time = { start: string; end: string | null };

  let times = $state<Time[] | null>(null);
  let start = $state('');
  let end = $state('');

  $effect(() => {
    api
      .get<Time[]>('/api/event-times')
      .then((t) => (times = t))
      .catch((err: unknown) => showToast(errorMessage(err), 'error'));
  });

  async function save(list: Time[]) {
    try {
      times = await api.put<Time[]>('/api/admin/event-times', { list });
      return true;
    } catch (err) {
      showToast(errorMessage(err), 'error');
      return false;
    }
  }

  async function add() {
    if (!start || !times) return;
    if (await save([...times, { start, end: end || null }])) start = end = '';
  }
</script>

<div class="page">
  <TopBar title="Zeitvorlagen" back="/admin" />

  <p class="hint content">
    Diese Zeiten stehen beim Erfassen eines Termins zur Auswahl und lassen sich mit einem Tippen
    übernehmen.
  </p>

  {#if times}
    <div class="card">
      {#each times as t, i (t.start + t.end)}
        <div class="list-item">
          <span class="leading"><Icon name="clock" /></span>
          <span class="grow title">{t.start}{t.end ? ` – ${t.end}` : ''}</span>
          <button
            class="icon-btn"
            aria-label="Löschen"
            onclick={() => save(times!.filter((_, j) => j !== i))}
          >
            <Icon name="trash" size={20} />
          </button>
        </div>
      {:else}
        <p class="empty">Noch keine Vorlagen.</p>
      {/each}
    </div>

    <h2 class="section-title">Neue Vorlage</h2>
    <div class="content">
      <div class="two">
        <TimeField
          label="Beginn"
          bind:value={
            () => start,
            (v) => {
              start = v;
              if (!v) end = '';
            }
          }
        />
        {#if start}<TimeField label="Ende" from={start} clearable bind:value={end} />{/if}
      </div>
      <button class="btn btn-primary" disabled={!start || times.length >= 12} onclick={add}>
        Hinzufügen
      </button>
    </div>
  {/if}
</div>

<style>
  .two :global(.field) {
    min-width: 0;
  }

  .empty {
    padding: 24px;
  }
</style>
