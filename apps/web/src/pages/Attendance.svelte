<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import Registration from '../components/Registration.svelte';
  import Sheet from '../components/Sheet.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { localToday } from '../lib/format';
  import { onLive } from '../lib/live';
  import { displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { AttendanceList, EventDetail, Round } from '../lib/types';

  /**
   * Who comes and, for those who keep the list, who is there at the start and at the end
   * (plan 8.2, 20.2). Large rows, several people tick at the same time.
   */
  let { id }: { id: string } = $props();

  type View = 'registration' | Round;

  let event = $state<EventDetail | null>(null);
  let list = $state<AttendanceList | null>(null);
  let view = $state<View>('registration');
  const round = $derived<Round>(view === 'end' ? 'end' : 'start');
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

  async function loadEvent() {
    event = await api.get<EventDetail>(`/api/events/${id}`);
  }

  /** After setting an answer: the list shows who declined. */
  const answered = () => Promise.all([loadEvent(), event?.attendance ? load() : null]);

  $effect(() => {
    loadEvent()
      .then(async () => {
        if (!event?.attendance) return;
        await load();
        // On the day itself it is about who is there
        if (event.date && event.date <= localToday()) view = 'start';
      })
      .catch((err: unknown) => (error = errorMessage(err)));
    return onLive((e) => {
      if (!event?.attendance) return;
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

  /** Persons who came later and were ticked off again by mistake stay on the screen. */
  let kept = $state<string[]>([]);
  let choosing = $state(false);

  /** At the end only those who were there at the start or came later (plan 20.2). */
  const listed = (row: Row) => round === 'start' || row.start || row.end || kept.includes(row.id);

  const groups = $derived(
    (['mannschaft', 'kader'] as const).map((group) => {
      const people = list?.people.filter((p) => p.group === group && listed(p)) ?? [];
      return {
        title: group === 'kader' ? 'Kader' : 'Mannschaft',
        people,
        present: people.filter((p) => p[round]).length,
        // Whoever declined is not expected, but counts when there after all
        expected: people.filter((p) => round === 'end' || !p.declined || p.start).length,
      };
    }),
  );
  const guests = $derived(list?.visitors.filter(listed) ?? []);
  const visitors = $derived(guests.filter((v) => v[round]).length);
  const total = $derived(groups.reduce((n, g) => n + g.present, visitors));
  const missing = $derived(list?.people.filter((p) => !listed(p)) ?? []);
  const nobody = $derived(guests.length === 0 && groups.every((g) => g.people.length === 0));

  function cameLater(p: AttendanceList['people'][number]) {
    choosing = false;
    kept.push(p.id);
    return toggle('people', p);
  }

  const VIEWS: [View, string][] = [
    ['registration', 'Anmeldung'],
    ['start', 'Start'],
    ['end', 'Ende'],
  ];
</script>

<div class="page">
  <TopBar
    title={event && !event.attendance ? 'Wer kommt?' : 'Teilnahme & Präsenz'}
    back="/termine/{id}"
  />

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if event}
    <div class="top">
      <p class="name">{event.title}</p>
      {#if event.attendance}
        <div class="segmented" role="radiogroup" aria-label="Ansicht">
          {#each VIEWS as [value, label] (value)}
            <button
              role="radio"
              aria-checked={view === value}
              class={{ active: view === value }}
              onclick={() => (view = value)}
            >
              {label}
            </button>
          {/each}
        </div>
      {/if}
      {#if view !== 'registration' && list}
        <p class="count" role="status">
          {#each groups as g (g.title)}
            {#if g.people.length > 0}
              <span>{g.title} <b>{g.present}/{g.expected}</b></span>
            {/if}
          {/each}
          {#if guests.length > 0}<span>Gäste <b>{visitors}</b></span>{/if}
          <span>Total <b>{total}</b></span>
        </p>
      {/if}
    </div>

    {#if view === 'registration'}
      <Registration {event} onchange={answered} />
    {:else if list}
      {@render rounds()}
    {/if}
  {/if}
</div>

{#snippet rounds()}
  {#snippet tick(present: boolean)}
    <span class={['tick', { present }]}>
      {#if present}<Icon name="check" size={24} />{/if}
    </span>
  {/snippet}

  {#if view === 'end' && nobody}
    <div class="content none">
      <p>
        Hier erscheinen alle, die am Start abgehakt wurden. Bisher wurde am Start niemand abgehakt.
      </p>
      <button class="btn btn-outline" onclick={() => (view = 'start')}>Start abhaken</button>
    </div>
  {/if}

  {#each groups as g (g.title)}
    {#if g.people.length > 0}
      <h2 class="section-title">{g.title}</h2>
      <div class="card">
        {#each g.people as p (p.id)}
          <button
            class={['list-item big', { off: round === 'start' && p.declined && !p.start }]}
            role="checkbox"
            aria-checked={p[round]}
            onclick={() => toggle('people', p)}
          >
            <Avatar person={p} size={40} />
            <span class="grow">
              <span class="title">
                {#if p.rankShort}<span class="muted">{p.rankShort}</span>{/if}
                {displayName(p)}
              </span>
              {#if p.declined && round === 'start'}<span class="sub">abgemeldet</span>{/if}
              {#if round === 'end' && !p.start}<span class="sub">später gekommen</span>{/if}
            </span>
            {@render tick(p[round])}
          </button>
        {/each}
      </div>
    {/if}
  {/each}

  {#if view === 'end' && missing.length > 0}
    <div class="content later">
      <button class="btn btn-outline btn-block" onclick={() => (choosing = true)}>
        <Icon name="plus" size={20} /> Später gekommen
      </button>
    </div>
  {/if}

  <h2 class="section-title">Gäste</h2>
  <div class="card">
    {#each guests as v (v.id)}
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
        aria-label="Name des Gastes"
        placeholder="Gast hinzufügen"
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

  {#if choosing}
    <Sheet title="Wer ist später gekommen?" onclose={() => (choosing = false)}>
      {#each missing as p (p.id)}
        <button class="list-item" onclick={() => cameLater(p)}>
          <Avatar person={p} size={36} />
          <span class="grow"><span class="title">{displayName(p)}</span></span>
          <Icon name="plus" size={20} />
        </button>
      {/each}
    </Sheet>
  {/if}
{/snippet}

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

  .none p {
    margin: 16px 0 12px;
    color: var(--text-muted);
  }

  .later {
    margin-top: 12px;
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
