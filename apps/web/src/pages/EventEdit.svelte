<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import CategoryIcon from '../components/CategoryIcon.svelte';
  import Icon from '../components/Icon.svelte';
  import SwitchRow from '../components/SwitchRow.svelte';
  import TimeField from '../components/TimeField.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { calendar } from '../lib/calendar.svelte';
  import { addDays, localToday } from '../lib/format';
  import { goBack, navigate } from '../lib/router.svelte';
  import { app, can, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Category, EventDetail, Group, Person } from '../lib/types';

  /** Without id: create a new event. */
  let { id }: { id?: string } = $props();

  const today = localToday();

  let categories = $state<Category[]>([]);
  let people = $state<Person[]>([]);
  let times = $state<{ start: string; end: string | null }[]>([]);
  let ready = $state(false);
  let busy = $state(false);
  let error = $state('');
  let more = $state(false);
  let showPeople = $state(false);

  // Empty inputs are '' and are sent as null
  let form = $state({
    categoryId: '',
    title: '',
    subtitle: '',
    location: '',
    date: calendar.selected >= today ? calendar.selected : today,
    endDate: '',
    startTime: '',
    endTime: '',
    relevantFrom: today,
    relevantUntil: addDays(today, 30),
    inviteKader: true,
    inviteMannschaft: false,
  });
  let dated = $state(true);
  /** Everybody may create personal events; for the Zug it takes a permission (plan 20.4). */
  let personal = $state(!can('events.create'));
  let include = $state<string[]>([]);
  let exclude = $state<string[]>([]);
  let eventKader = $state<string[]>([]);
  let responsible = $state<string[]>([]);

  $effect(() => {
    Promise.all([
      api.get<Category[]>('/api/event-categories'),
      api.get<Person[]>('/api/people'),
      id ? api.get<EventDetail>(`/api/events/${id}`) : null,
      api.get<typeof times>('/api/event-times'),
    ])
      .then(([c, p, e, t]) => {
        categories = c;
        people = p;
        times = t;
        if (e) {
          if (!e.invite) throw new Error('Du kannst diesen Termin nicht bearbeiten.');
          fill(e, e.invite);
        } else {
          form.categoryId = c[0]?.id ?? '';
          if (personal) choose('personal');
        }
        ready = true;
      })
      .catch((err: unknown) => (error = errorMessage(err)));
  });

  function fill(e: EventDetail, invite: NonNullable<EventDetail['invite']>) {
    dated = e.date !== null;
    personal = e.personal;
    form = {
      categoryId: e.category.id,
      title: e.title,
      subtitle: e.subtitle ?? '',
      location: e.location ?? '',
      date: e.date ?? '',
      endDate: e.endDate ?? '',
      startTime: e.startTime ?? '',
      endTime: e.endTime ?? '',
      relevantFrom: e.relevantFrom ?? today,
      relevantUntil: e.relevantUntil ?? addDays(today, 30),
      inviteKader: invite.inviteKader,
      inviteMannschaft: invite.inviteMannschaft,
    };
    ({ include, exclude, eventKader, responsible } = invite);
    more = Boolean(e.subtitle || e.endDate || eventKader.length > 0);
  }

  const groupInvited = (g: Group) =>
    g === 'kader' ? form.inviteKader && !personal : form.inviteMannschaft;
  const isInvited = (p: Person) =>
    (personal && p.id === app.me?.id) ||
    (groupInvited(p.group) ? !exclude.includes(p.id) : include.includes(p.id));
  const members = (g: Group) => people.filter((p) => p.group === g);
  const toggled = (list: string[], item: string) =>
    list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

  function togglePerson(p: Person) {
    if (groupInvited(p.group)) exclude = toggled(exclude, p.id);
    else include = toggled(include, p.id);
  }

  /** The group switch is a fresh start for this group. */
  function groupChanged(g: Group) {
    const ids = members(g).map((p) => p.id);
    include = include.filter((x) => !ids.includes(x));
    exclude = exclude.filter((x) => !ids.includes(x));
  }

  const invitedCount = (g: Group) => members(g).filter(isInvited).length;
  const possibleEventKader = $derived(members('mannschaft').filter(isInvited));
  const invitedPeople = $derived(people.filter(isInvited));
  const guests = $derived(invitedPeople.filter((p) => p.id !== app.me?.id));
  const seenBy = $derived(
    guests.length === 0
      ? 'nur dich'
      : guests.length <= 3
        ? `dich und ${guests.map((p) => displayName(p)).join(', ')}`
        : `dich und ${guests.length} Eingeladene`,
  );

  /** Both kinds start with the usual guests. */
  function choose(kind: 'zug' | 'personal') {
    personal = kind === 'personal';
    if (personal) dated = true;
    form.inviteMannschaft = false;
    form.inviteKader = !personal;
    include = [];
    exclude = [];
  }
  // Someone who is no longer invited drops out of the responsible list
  const chosenResponsible = $derived(invitedPeople.filter((p) => responsible.includes(p.id)));
  const responsibleOptions = $derived(invitedPeople.filter((p) => !responsible.includes(p.id)));

  function addResponsible(e: Event) {
    const select = e.currentTarget as HTMLSelectElement;
    if (select.value) responsible = [...responsible, select.value];
    select.value = '';
  }

  async function save(e: Event) {
    e.preventDefault();
    busy = true;
    error = '';
    const text = (s: string) => s.trim() || null;
    const ids = new Set(possibleEventKader.map((p) => p.id));
    const body = {
      categoryId: form.categoryId,
      title: form.title,
      subtitle: text(form.subtitle),
      location: text(form.location),
      date: dated ? text(form.date) : null,
      endDate: dated ? text(form.endDate) : null,
      startTime: dated ? text(form.startTime) : null,
      endTime: dated ? text(form.endTime) : null,
      relevantFrom: dated ? null : text(form.relevantFrom),
      relevantUntil: dated ? null : text(form.relevantUntil),
      inviteKader: form.inviteKader,
      inviteMannschaft: form.inviteMannschaft,
      include,
      exclude,
      eventKader: eventKader.filter((x) => ids.has(x)),
      responsible: chosenResponsible.map((p) => p.id),
    };
    const own = {
      title: body.title,
      location: body.location,
      date: body.date,
      startTime: body.startTime,
      endTime: body.endTime,
      inviteMannschaft: body.inviteMannschaft,
      include,
      exclude,
    };
    try {
      if (id) {
        await api.put(`/api/events/${id}`, personal ? own : body);
        showToast('Gespeichert');
        goBack(`/termine/${id}`);
      } else {
        const res = await api.post<{ id: string }>(
          personal ? '/api/events/personal' : '/api/events',
          personal ? own : body,
        );
        showToast('Termin erstellt');
        if (body.date) {
          calendar.selected = body.date;
          calendar.month = body.date.slice(0, 7);
        }
        navigate(`/termine/${res.id}`, { replace: true });
      }
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="page">
  <TopBar
    title={id ? 'Termin bearbeiten' : 'Neuer Termin'}
    back={id ? `/termine/${id}` : '/kalender'}
  />

  {#if ready}
    <form onsubmit={save}>
      {#if !id && can('events.create')}
        <div class="content kind">
          <div class="segmented" role="radiogroup" aria-label="Art des Termins">
            <button
              type="button"
              role="radio"
              aria-checked={!personal}
              class={{ active: !personal }}
              onclick={() => choose('zug')}
            >
              Für den Zug
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={personal}
              class={{ active: personal }}
              onclick={() => choose('personal')}
            >
              Persönlich
            </button>
          </div>
        </div>
      {/if}

      {#if !personal}
        <h2 class="section-title">Kategorie</h2>
        <div class="categories" role="radiogroup" aria-label="Kategorie">
          {#each categories as c (c.id)}
            <button
              type="button"
              role="radio"
              class={['category', { active: form.categoryId === c.id }]}
              aria-checked={form.categoryId === c.id}
              onclick={() => (form.categoryId = c.id)}
            >
              <CategoryIcon category={c} size={22} />
              {c.name}
            </button>
          {/each}
        </div>
      {/if}

      <div class="content">
        <label class="field">
          <span>Titel</span>
          <input class="input" required maxlength="120" bind:value={form.title} />
        </label>

        {#if !personal}
          <div class="field">
            <div class="segmented">
              <button type="button" class={{ active: dated }} onclick={() => (dated = true)}>
                Mit Datum
              </button>
              <button type="button" class={{ active: !dated }} onclick={() => (dated = false)}>
                Noch kein Datum
              </button>
            </div>
          </div>
        {/if}

        {#if dated}
          <label class="field">
            <span>Datum</span>
            <input class="input" type="date" required bind:value={form.date} />
          </label>
          {#if times.length > 0}
            <div class="presets" role="radiogroup" aria-label="Zeitvorlagen">
              {#each times as t (t.start + t.end)}
                {const active = $derived(
                  form.startTime === t.start && form.endTime === (t.end ?? ''),
                )}
                <button
                  type="button"
                  role="radio"
                  class={['category', { active }]}
                  aria-checked={active}
                  onclick={() => {
                    form.startTime = t.start;
                    form.endTime = t.end ?? '';
                  }}
                >
                  {t.start}{t.end ? `–${t.end}` : ''}
                </button>
              {/each}
            </div>
          {/if}
          <div class="two">
            <TimeField
              label="Beginn"
              clearable
              bind:value={
                () => form.startTime,
                (v) => {
                  form.startTime = v;
                  if (!v) form.endTime = '';
                }
              }
            />
            {#if form.startTime}
              <TimeField label="Ende" from={form.startTime} clearable bind:value={form.endTime} />
            {/if}
          </div>
        {:else}
          <div class="two">
            <label class="field">
              <span>Planen ab</span>
              <input class="input" type="date" required bind:value={form.relevantFrom} />
            </label>
            <label class="field">
              <span>Planen bis</span>
              <input
                class="input"
                type="date"
                required
                min={form.relevantFrom}
                bind:value={form.relevantUntil}
              />
            </label>
          </div>
          <p class="hint">
            Der Termin steht in dieser Zeit in der Terminliste. Gegen Ende wird er fürs Kader als
            «Wichtig» und «Dringend» markiert.
          </p>
        {/if}

        <label class="field">
          <span>Ort</span>
          <input
            class="input"
            maxlength="200"
            placeholder="z.B. Magazin oder Dorfstrasse 1, Musterdorf"
            bind:value={form.location}
          />
        </label>
      </div>

      <h2 class="section-title">
        {personal ? 'Wer kommt mit? (optional)' : 'Wer ist eingeladen?'}
      </h2>
      <div class="card">
        {#if !personal}
          <SwitchRow
            label="Ganzes Kader"
            hint="{invitedCount('kader')} von {members('kader').length} eingeladen"
            bind:checked={form.inviteKader}
            onchange={() => groupChanged('kader')}
          />
        {/if}
        <SwitchRow
          label="Ganze Mannschaft"
          hint={personal
            ? undefined
            : `${invitedCount('mannschaft')} von ${members('mannschaft').length} eingeladen`}
          bind:checked={form.inviteMannschaft}
          onchange={() => groupChanged('mannschaft')}
        />
        <button
          type="button"
          class="list-item"
          aria-expanded={showPeople}
          onclick={() => (showPeople = !showPeople)}
        >
          <span class="grow">
            {personal ? 'Einzelne Personen einladen' : 'Einzelne Personen dazu oder weg'}
          </span>
          <span class="muted"><Icon name={showPeople ? 'up' : 'down'} size={20} /></span>
        </button>
        {#if showPeople}
          {#each people.filter((p) => !personal || p.id !== app.me?.id) as p (p.id)}
            <label class="switch-row">
              <Avatar person={p} size={32} />
              <span class="grow"><span class="title">{displayName(p)}</span></span>
              <input
                type="checkbox"
                class="switch"
                checked={isInvited(p)}
                onchange={() => togglePerson(p)}
              />
            </label>
          {/each}
        {/if}
      </div>

      {#if personal}
        <p class="seen content" role="status">
          <Icon name="lock" size={18} />
          <span>Sichtbar für: <b>{seenBy}</b></span>
        </p>
      {:else}
        <h2 class="section-title">Verantwortlich (optional)</h2>
        <div class="card">
          {#each chosenResponsible as p (p.id)}
            <div class="switch-row">
              <span class="ring"><Avatar person={p} size={32} /></span>
              <span class="grow"><span class="title">{displayName(p)}</span></span>
              <button
                type="button"
                class="icon-btn"
                aria-label="{displayName(p)} entfernen"
                onclick={() => (responsible = responsible.filter((x) => x !== p.id))}
              >
                <Icon name="close" size={20} />
              </button>
            </div>
          {/each}
          {#if responsibleOptions.length > 0}
            <div class="content add-responsible">
              <select
                class="input"
                aria-label="Verantwortliche Person hinzufügen"
                onchange={addResponsible}
              >
                <option value="">Person hinzufügen …</option>
                {#each responsibleOptions as p (p.id)}
                  <option value={p.id}>{displayName(p)}</option>
                {/each}
              </select>
            </div>
          {/if}
        </div>
        <p class="hint content">
          Nur eingeladene Personen. In der Terminliste haben sie einen Ring ums Bild. Die Mannschaft
          sieht nicht, wer verantwortlich ist.
        </p>

        <div class="content">
          <button
            type="button"
            class="btn btn-text"
            aria-expanded={more}
            onclick={() => (more = !more)}
          >
            <Icon name={more ? 'up' : 'down'} size={20} /> Mehr Optionen
          </button>
        </div>

        {#if more}
          <div class="content">
            <label class="field">
              <span>Untertitel</span>
              <input class="input" maxlength="200" bind:value={form.subtitle} />
            </label>
            {#if dated}
              <label class="field">
                <span>Enddatum (nur bei mehreren Tagen)</span>
                <input class="input" type="date" min={form.date} bind:value={form.endDate} />
              </label>
            {/if}
          </div>
          {#if possibleEventKader.length > 0}
            <h2 class="section-title">Hilft beim Planen</h2>
            <div class="card">
              {#each possibleEventKader as p (p.id)}
                <label class="switch-row">
                  <Avatar person={p} size={32} />
                  <span class="grow"><span class="title">{displayName(p)}</span></span>
                  <input
                    type="checkbox"
                    class="switch"
                    checked={eventKader.includes(p.id)}
                    onchange={() => (eventKader = toggled(eventKader, p.id))}
                  />
                </label>
              {/each}
            </div>
            <p class="hint content">
              Diese Personen sehen bei diesem Termin auch den Kader-Bereich.
            </p>
          {/if}
        {/if}
      {/if}

      <div class="content">
        {#if error}<p class="error-text" role="alert">{error}</p>{/if}
        <button
          class="btn btn-primary btn-block"
          disabled={busy || (!personal && !form.categoryId)}
        >
          {id ? 'Speichern' : 'Termin erstellen'}
        </button>
      </div>
    </form>
  {:else if error}
    <p class="empty error-text">{error}</p>
  {/if}
</div>

<style>
  .kind {
    margin-bottom: 8px;
  }

  .seen {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
  }

  .ring {
    display: flex;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--color-primary);
  }

  .add-responsible {
    padding-top: 8px;
    padding-bottom: 8px;
  }

  .categories {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 0 12px 8px;
  }

  .category {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 14px;
    border: 1.5px solid var(--border);
    border-radius: 999px;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .category.active {
    border-color: var(--text);
    background: var(--surface-2);
    font-weight: 600;
  }

  .two :global(.field) {
    min-width: 0;
  }

  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
    font-variant-numeric: tabular-nums;
  }

  .hint {
    margin-bottom: 16px;
  }

  .card .switch-row,
  .card .list-item {
    border-top: 1px solid var(--border);
  }
</style>
