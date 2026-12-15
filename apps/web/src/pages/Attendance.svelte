<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { onLive } from '../lib/live';
  import { displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { AttendanceList, Round } from '../lib/types';

  /** Attendance list (plan 8.2): large rows, several people tick at the same time. */
  let { id }: { id: string } = $props();

  let list = $state<AttendanceList | null>(null);
  let round = $state<Round>('start');
  let error = $state('');
  let visitor = $state('');
  let adding = $state(false);
  /** Taps on their way to the server: an answer from before must not undo them on the screen. */
  let pending = 0;
  let stale = false;

  async function load() {
    if (pending > 0) {
      stale = true;
      return;
    }
    stale = false;
    try {
      const res = await api.get<AttendanceList>(`/api/events/${id}/attendance`);
      if (pending > 0) stale = true;
      else list = res;
      error = '';
    } catch (err) {
      if (!list) error = errorMessage(err);
    }
  }

  $effect(() => {
    load();
    return onLive((e) => {
      if (e.type === 'resync' || (e.type === 'attendance' && e.eventId === id)) load();
    });
  });

  async function change(action: () => Promise<unknown>): Promise<boolean> {
    pending += 1;
    try {
      await action();
      return true;
    } catch (err) {
      stale = true;
      showToast(errorMessage(err), 'error');
      return false;
    } finally {
      pending -= 1;
      if (pending === 0 && stale) load();
    }
  }

  type Row = AttendanceList['people'][number] | AttendanceList['visitors'][number];

  function toggle(kind: 'people' | 'visitors', row: Row) {
    const present = !row[round];
    row[round] = present;
    return change(() =>
      api.put(`/api/events/${id}/attendance/${kind}/${row.id}`, { round, present }),
    );
  }

  async function addVisitor(e: Event) {
    e.preventDefault();
    const name = visitor.trim();
    if (!name || adding) return;
    adding = true;
    stale = true;
    if (await change(() => api.post(`/api/events/${id}/attendance/visitors`, { name, round }))) {
      visitor = '';
    }
    adding = false;
  }

  function removeVisitor(v: AttendanceList['visitors'][number]) {
    if (!confirm(`«${v.name}» entfernen?`)) return;
    stale = true;
    return change(() => api.del(`/api/events/${id}/attendance/visitors/${v.id}`));
  }

  const groups = $derived(
    (['mannschaft', 'kader'] as const).map((group) => {
      const people = list?.people.filter((p) => p.group === group) ?? [];
      return {
        title: group === 'kader' ? 'Kader' : 'Mannschaft',
        people,
        present: people.filter((p) => p[round]).length,
        // Whoever declined is not expected, but counts when there after all
        expected: people.filter((p) => !p.declined || p[round]).length,
      };
    }),
  );
  const visitors = $derived(list?.visitors.filter((v) => v[round]).length ?? 0);
  const total = $derived(groups.reduce((n, g) => n + g.present, visitors));

  const ROUNDS: [Round, string][] = [
    ['start', 'Start'],
    ['end', 'Ende'],
  ];
</script>

<div class="page">
  <TopBar title="Präsenzliste" back="/termine/{id}" />

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if list}
    <div class="top">
      <p class="name">{list.title}</p>
      <div class="segmented" role="radiogroup" aria-label="Runde">
        {#each ROUNDS as [value, label] (value)}
          <button
            role="radio"
            aria-checked={round === value}
            class:active={round === value}
            onclick={() => (round = value)}
          >
            {label}
          </button>
        {/each}
      </div>
      <p class="count" role="status">
        {#each groups as g (g.title)}
          {#if g.people.length > 0}<span>{g.title} <b>{g.present}/{g.expected}</b></span>{/if}
        {/each}
        {#if list.visitors.length > 0}<span>Besucher <b>{visitors}</b></span>{/if}
        <span>Total <b>{total}</b></span>
      </p>
    </div>

    {#snippet tick(present: boolean)}
      <span class="tick" class:present>
        {#if present}<Icon name="check" size={24} />{/if}
      </span>
    {/snippet}

    {#each groups as g (g.title)}
      {#if g.people.length > 0}
        <h2 class="section-title">{g.title}</h2>
        <div class="card">
          {#each g.people as p (p.id)}
            <button
              class="list-item big"
              role="checkbox"
              aria-checked={p[round]}
              class:off={p.declined && !p[round]}
              onclick={() => toggle('people', p)}
            >
              <Avatar person={p} size={40} />
              <span class="grow">
                <span class="title">
                  {#if p.rankShort}<span class="muted">{p.rankShort}</span>{/if}
                  {displayName(p)}
                </span>
                {#if p.declined}<span class="sub">abgemeldet</span>{/if}
                {#if round === 'end' && p.start && !p.end}
                  <span class="sub">war am Start da</span>
                {/if}
              </span>
              {@render tick(p[round])}
            </button>
          {/each}
        </div>
      {/if}
    {/each}

    <h2 class="section-title">Besucher</h2>
    <div class="card">
      {#each list.visitors as v (v.id)}
        <div class="list-item visitor">
          <button
            class="list-item big"
            role="checkbox"
            aria-checked={v[round]}
            onclick={() => toggle('visitors', v)}
          >
            <span class="grow"><span class="title">{v.name}</span></span>
            {@render tick(v[round])}
          </button>
          <button class="icon-btn" aria-label="{v.name} entfernen" onclick={() => removeVisitor(v)}>
            <Icon name="trash" size={20} />
          </button>
        </div>
      {/each}
      <form class="list-item" onsubmit={addVisitor}>
        <input
          class="quick"
          aria-label="Name des Besuchers"
          placeholder="Besucher hinzufügen"
          maxlength="80"
          enterkeyhint="done"
          bind:value={visitor}
        />
        <button class="icon-btn" aria-label="Hinzufügen" disabled={!visitor.trim() || adding}>
          <Icon name="plus" />
        </button>
      </form>
    </div>
    <p class="hint content">Die Liste wird 30 Tage nach dem Termin gelöscht.</p>
  {/if}
</div>

<style>
  .top {
    position: sticky;
    top: calc(56px + env(safe-area-inset-top));
    z-index: 1;
    padding: 4px 12px 12px;
    background: var(--bg);
  }

  .name {
    margin: 0 4px 12px;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }

  .count {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin: 12px 4px 0;
    font-size: 0.9rem;
  }

  .big {
    min-height: 68px;
    cursor: pointer;
    touch-action: manipulation;
  }

  .off {
    opacity: 0.55;
  }

  .tick {
    flex: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border: 2px solid var(--border);
    border-radius: 12px;
    color: #fff;
  }

  .tick.present {
    border-color: var(--ok);
    background: var(--ok);
  }

  .visitor {
    gap: 0;
    padding: 0 8px 0 0;
  }

  .quick {
    flex: 1;
    min-width: 0;
    min-height: 48px;
    border: 0;
    outline: none;
    background: none;
    color: inherit;
    font: inherit;
  }
</style>
