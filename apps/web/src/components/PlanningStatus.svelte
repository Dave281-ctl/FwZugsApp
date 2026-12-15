<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { formatDateTime } from '../lib/format';
  import { displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { PlanningInfo, PlanningStatusDef } from '../lib/types';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import StatusDot from './StatusDot.svelte';

  let {
    eventId,
    planning,
    canEdit,
    onchange,
  }: {
    eventId: string;
    planning: PlanningInfo;
    canEdit: boolean;
    onchange: () => Promise<unknown>;
  } = $props();

  let options = $state<PlanningStatusDef[] | null>(null);
  let busy = $state(false);

  async function open() {
    try {
      const all = await api.get<PlanningStatusDef[]>('/api/planning-statuses');
      options = all.filter((s) => s.active);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function choose(s: PlanningStatusDef) {
    busy = true;
    try {
      await api.put(`/api/events/${eventId}/planning-status`, { statusId: s.id });
      options = null;
      await onchange();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }
</script>

<h3>Planungsstatus</h3>
<div class="card">
  <svelte:element
    this={canEdit ? 'button' : 'div'}
    class="list-item"
    role={canEdit ? 'button' : undefined}
    onclick={canEdit ? open : undefined}
  >
    {#if planning.status}<StatusDot status={planning.status} />{/if}
    <span class="grow">
      <span class="title">{planning.status?.name ?? 'Kein Status'}</span>
      {#if planning.changedAt}
        <span class="sub">
          {planning.changedBy ? `${displayName(planning.changedBy)} · ` : ''}{formatDateTime(
            planning.changedAt,
          )}
        </span>
      {/if}
    </span>
    {#if canEdit}<span class="muted"><Icon name="edit" size={20} /></span>{/if}
  </svelte:element>
</div>

{#if options}
  <Sheet title="Planungsstatus" onclose={() => (options = null)}>
    {#each options as s (s.id)}
      <button
        class="list-item"
        disabled={busy}
        aria-pressed={s.id === planning.status?.id}
        onclick={() => choose(s)}
      >
        <StatusDot status={s} />
        <span class="grow"><span class="title">{s.name}</span></span>
        {#if s.id === planning.status?.id}<Icon name="check" size={20} />{/if}
      </button>
    {/each}
  </Sheet>
{/if}

<style>
  .card {
    margin: 0;
  }
</style>
