<script lang="ts">
  import EventCard from '../components/EventCard.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { localToday } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import type { EventItem } from '../lib/types';

  let past = $state(false);
  let today = $state(localToday());
  let events = $state<EventItem[]>([]);
  let loaded = $state(false);
  let error = $state('');

  const show = $derived(app.me!.settings.list);
  const startsToday = (e: EventItem) => e.date !== null && e.date <= today;

  async function load(showPast: boolean) {
    try {
      const res = await api.get<{ today: string; events: EventItem[] }>(
        `/api/events/mine?past=${showPast ? 1 : 0}`,
      );
      if (showPast !== past) return;
      today = res.today;
      events = res.events;
      error = '';
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loaded = true;
    }
  }

  $effect(() => {
    const showPast = past;
    load(showPast);
    // An installed app often stays open for days
    const refresh = () => document.visibilityState === 'visible' && load(showPast);
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  });

  function toggle() {
    loaded = false;
    events = [];
    past = !past;
  }

  /** Heading above the first card of each part of the list. */
  function heading(i: number): string | null {
    if (past) return null;
    const part = (e: EventItem) =>
      startsToday(e) ? 'Heute' : e.date === null ? 'Noch ohne Datum' : 'Demnächst';
    const current = part(events[i]!);
    return i === 0 || part(events[i - 1]!) !== current ? current : null;
  }
</script>

<div class="page">
  <TopBar title={past ? 'Frühere Termine' : 'Termine'}>
    {#snippet actions()}
      <a class="icon-btn" href="/suche" aria-label="Suchen"><Icon name="search" /></a>
      <button class="btn btn-text" onclick={toggle}>
        {past ? 'Zurück zu heute' : 'Frühere anzeigen'}
      </button>
    {/snippet}
  </TopBar>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if loaded && events.length === 0}
    <p class="empty">
      {past
        ? 'Es gibt keine früheren Termine.'
        : 'Du hast keine anstehenden Termine. Alle Termine findest du im Kalender.'}
    </p>
  {:else}
    {#each events as e, i (e.id)}
      {@const title = heading(i)}
      {#if title}<h2 class="section-title">{title}</h2>{/if}
      <EventCard bind:event={events[i]!} {today} {show} swipe />
    {/each}
  {/if}
</div>
