<script lang="ts">
  import EventCard from '../components/EventCard.svelte';
  import ListSettingsCard from '../components/ListSettingsCard.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { localToday } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { EventItem } from '../lib/types';

  const me = $derived(app.me!);
  const today = localToday();

  /** The preview uses the next own event, if there is one. */
  let example = $state<EventItem | null>(null);

  $effect(() => {
    api
      .get<{ events: EventItem[] }>('/api/events/mine')
      .then((r) => (example = r.events[0] ?? null))
      .catch(() => {});
  });

  async function save() {
    try {
      await api.put('/api/me/settings', { list: me.settings.list });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }
</script>

<div class="page">
  <TopBar title="Darstellung Terminliste" back="/ich" />
  <h2 class="section-title">Das zeigt ein Termin</h2>
  <ListSettingsCard bind:list={me.settings.list} onchange={save} />
  {#if example}
    <h2 class="section-title">Vorschau</h2>
    <EventCard event={example} {today} show={me.settings.list} />
  {/if}
</div>
