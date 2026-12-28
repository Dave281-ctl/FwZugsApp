<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { showToast } from '../lib/toast.svelte';
  import type { EventItem, Status } from '../lib/types';
  import Icon from './Icon.svelte';

  /** The own answer, the most important button of the app. */
  let {
    event,
    onanswered,
  }: {
    event: Pick<EventItem, 'id' | 'myStatus' | 'category'>;
    onanswered: (status: Status) => void;
  } = $props();

  let busy = $state(false);

  async function respond(status: Status) {
    busy = true;
    // A second tap takes the answer back
    const next = event.myStatus === status ? 'offen' : status;
    try {
      await api.put(`/api/events/${event.id}/status`, { status: next });
      onanswered(next);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }
</script>

<div class="answer">
  <button
    class={['btn btn-outline', { yes: event.myStatus === 'dabei' }]}
    aria-pressed={event.myStatus === 'dabei'}
    disabled={busy}
    onclick={() => respond('dabei')}
  >
    <Icon name="check" size={20} />
    {event.category.official ? 'Dabei' : 'Bin dabei'}
  </button>
  <button
    class={['btn btn-outline', { no: event.myStatus === 'abgemeldet' }]}
    aria-pressed={event.myStatus === 'abgemeldet'}
    disabled={busy}
    onclick={() => respond('abgemeldet')}
  >
    <Icon name="close" size={20} /> Kann nicht
  </button>
</div>

<style>
  .answer {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin: 12px;
  }

  .yes {
    background: var(--ok);
    border-color: var(--ok);
    color: #fff;
  }

  .no {
    background: var(--danger);
    border-color: var(--danger);
    color: #fff;
  }
</style>
