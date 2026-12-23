<script lang="ts">
  import EventCard from '../components/EventCard.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { calendar } from '../lib/calendar.svelte';
  import { addDays, formatDay, formatMonth, localToday } from '../lib/format';
  import { app, can } from '../lib/state.svelte';
  import type { EventItem } from '../lib/types';

  let today = $state(localToday());
  let events = $state<EventItem[]>([]);
  let undated = $state<EventItem[]>([]);
  let error = $state('');

  const show = $derived(app.me!.settings.list);

  /** Whole weeks, Monday to Sunday, that contain the month. */
  const days = $derived.by(() => {
    const first = `${calendar.month}-01`;
    const weekday = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
    const start = addDays(first, -weekday);
    const next = addDays(first, 31).slice(0, 7);
    const list: string[] = [];
    for (let d = start; d < `${next}-01` || list.length % 7 !== 0; d = addDays(d, 1)) list.push(d);
    return list;
  });

  $effect(() => {
    let current = true;
    api
      .get<{ today: string; events: EventItem[]; undated: EventItem[] }>(
        `/api/events?from=${days[0]}&to=${days[days.length - 1]}`,
      )
      .then((res) => {
        if (!current) return;
        ({ today, events, undated } = res);
        error = '';
      })
      .catch((err: unknown) => {
        if (current) error = errorMessage(err);
      });
    return () => (current = false);
  });

  const on = (day: string) =>
    events.filter((e) => e.date !== null && e.date <= day && (e.endDate ?? e.date) >= day);
  const selected = $derived(on(calendar.selected));

  function move(delta: number) {
    const day =
      delta > 0 ? addDays(`${calendar.month}-01`, 31) : addDays(`${calendar.month}-01`, -1);
    calendar.month = day.slice(0, 7);
    calendar.selected = calendar.month === today.slice(0, 7) ? today : `${calendar.month}-01`;
  }

  function select(day: string) {
    calendar.selected = day;
    calendar.month = day.slice(0, 7);
  }

  function dayLabel(day: string): string {
    const n = on(day).length;
    return `${formatDay(day, today)}${n ? `, ${n} ${n === 1 ? 'Termin' : 'Termine'}` : ''}`;
  }
</script>

<div class="page">
  <TopBar title={formatMonth(`${calendar.month}-01`)}>
    {#snippet actions()}
      <a class="icon-btn" href="/suche" aria-label="Suchen"><Icon name="search" /></a>
      {#if calendar.month !== today.slice(0, 7) || calendar.selected !== today}
        <button class="btn btn-text" onclick={() => select(today)}>Heute</button>
      {/if}
      <button class="icon-btn" aria-label="Voriger Monat" onclick={() => move(-1)}>
        <Icon name="back" />
      </button>
      <button class="icon-btn" aria-label="Nächster Monat" onclick={() => move(1)}>
        <Icon name="chevron" />
      </button>
    {/snippet}
  </TopBar>

  <div class="grid">
    {#each ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as name (name)}
      <span class="weekday">{name}</span>
    {/each}
    {#each days as day (day)}
      <button
        class={[
          'day',
          {
            other: day.slice(0, 7) !== calendar.month,
            today: day === today,
            selected: day === calendar.selected,
          },
        ]}
        aria-pressed={day === calendar.selected}
        aria-label={dayLabel(day)}
        onclick={() => select(day)}
      >
        <span class="number">{Number(day.slice(8))}</span>
        <span class="dots">
          {#each on(day).slice(0, 4) as e (e.id)}
            <span class="dot" style:background={e.category.color}></span>
          {/each}
        </span>
      </button>
    {/each}
  </div>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else}
    <h2 class="section-title">{formatDay(calendar.selected, today)}</h2>
    {#each selected as e (e.id)}
      <EventCard event={e} {today} {show} />
    {:else}
      <p class="none muted">Keine Termine an diesem Tag.</p>
    {/each}

    {#if undated.length > 0}
      <h2 class="section-title">Noch ohne Datum</h2>
      {#each undated as e (e.id)}
        <EventCard event={e} {today} {show} />
      {/each}
    {/if}
  {/if}
</div>

{#if can('events.create')}
  <a class="fab" href="/termine/neu" aria-label="Termin erstellen">
    <Icon name="plus" size={28} />
  </a>
{/if}

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
    padding: 0 8px;
  }

  .weekday {
    padding: 4px 0;
    text-align: center;
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .day {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    min-height: 50px;
    padding: 4px 0;
    border: 0;
    border-radius: 12px;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .day.other {
    opacity: 0.35;
  }

  .day.selected {
    background: var(--surface-2);
  }

  .number {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
  }

  .today .number {
    background: var(--color-primary);
    color: #fff;
    font-weight: 600;
  }

  .dots {
    display: flex;
    gap: 3px;
    height: 7px;
  }

  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }

  .none {
    margin: 0 16px;
  }

  .fab {
    position: fixed;
    right: max(16px, calc(50vw - 304px));
    bottom: calc(76px + env(safe-area-inset-bottom));
    z-index: 15;
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: var(--color-primary);
    color: #fff;
    box-shadow: 0 4px 14px rgb(0 0 0 / 35%);
  }
</style>
