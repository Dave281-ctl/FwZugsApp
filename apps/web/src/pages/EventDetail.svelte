<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import CategoryIcon from '../components/CategoryIcon.svelte';
  import DocumentRow from '../components/DocumentRow.svelte';
  import Icon from '../components/Icon.svelte';
  import KaderDocument from '../components/KaderDocument.svelte';
  import PlanningStatus from '../components/PlanningStatus.svelte';
  import Sheet from '../components/Sheet.svelte';
  import TodoList from '../components/TodoList.svelte';
  import TopBar from '../components/TopBar.svelte';
  import UploadButton from '../components/UploadButton.svelte';
  import { api, errorMessage } from '../lib/api';
  import { formatDay, formatWhen, localToday } from '../lib/format';
  import { onLive } from '../lib/live';
  import { goBack, navigate } from '../lib/router.svelte';
  import { app, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { EventDetail, EventThread, Status } from '../lib/types';

  /** todo: ToDo to show, e.g. from the event list. */
  let { id, todo }: { id: string; todo?: string } = $props();

  let event = $state<EventDetail | null>(null);
  let error = $state('');
  let busy = $state(false);

  // --- Answer for someone else: Kader for the Mannschaft, admin for everyone ---

  let answering = $state<EventDetail['participants'][number] | null>(null);
  const ANSWERS: [Status, string][] = [
    ['dabei', 'Dabei'],
    ['offen', 'Offen'],
    ['abgemeldet', 'Abgemeldet'],
  ];

  async function answerFor(p: EventDetail['participants'][number], status: Status) {
    busy = true;
    try {
      await api.put(`/api/events/${id}/participants/${p.id}/status`, { status });
      answering = null;
      await load();
      showToast(`${displayName(p)}: ${ANSWERS.find(([v]) => v === status)?.[1]}`);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }
  let notes = $state('');
  let editingNotes = $state(false);

  const today = localToday();

  // --- Discussion (plan 5.3). A thread only exists once someone has opened it. ---

  let threads = $state<EventThread[]>([]);

  const loadThreads = async () =>
    (threads = await api.get<EventThread[]>(`/api/events/${id}/threads`));

  $effect(() => {
    if (!app.config?.modules.chat) return;
    loadThreads().catch(() => {});
    return onLive((e) => {
      if (e.type === 'message' || e.type === 'resync') loadThreads().catch(() => {});
    });
  });

  async function openThread(t: EventThread) {
    try {
      const chat = t.id
        ? { id: t.id }
        : await api.post<{ id: string }>(`/api/events/${id}/threads`, { kind: t.kind });
      navigate(`/chats/${chat.id}`);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function load() {
    try {
      event = await api.get<EventDetail>(`/api/events/${id}`);
    } catch (err) {
      error = errorMessage(err);
    }
  }

  $effect(() => {
    load();
  });

  const responsible = $derived(event?.participants.filter((p) => p.responsible) ?? []);
  const groups = $derived(
    [
      { title: 'Kader', people: event?.participants.filter((p) => p.group === 'kader') ?? [] },
      {
        title: 'Mannschaft',
        people: event?.participants.filter((p) => p.group === 'mannschaft') ?? [],
      },
    ].filter((g) => g.people.length > 0),
  );

  /** Everyone who has not declined; at unofficial events only the yes answers. */
  const coming = (people: EventDetail['participants']) =>
    people.filter((p) =>
      event?.category.official ? p.status !== 'abgemeldet' : p.status === 'dabei',
    ).length;

  const totals = $derived([
    ...groups.map((g) => ({ title: g.title, n: coming(g.people) })),
    ...(event?.visitors == null || !event.date ? [] : [{ title: 'Gäste', n: event.visitors }]),
  ]);

  const total = $derived(totals.reduce((sum, t) => sum + t.n, 0));

  function count(people: EventDetail['participants']): string {
    return `${coming(people)} von ${people.length} ${event?.category.official ? 'nicht abgemeldet' : 'dabei'}`;
  }

  async function respond(status: Status) {
    if (!event) return;
    busy = true;
    // A second tap takes the answer back
    const next = event.myStatus === status ? 'offen' : status;
    try {
      await api.put(`/api/events/${id}/status`, { status: next });
      event.myStatus = next;
      const me = event.participants.find((p) => p.id === app.me?.id);
      if (me) me.status = next;
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }

  function editNotes() {
    notes = event?.kaderArea?.notes ?? '';
    editingNotes = true;
  }

  async function saveNotes(e: Event) {
    e.preventDefault();
    if (!event?.kaderArea) return;
    try {
      await api.put(`/api/events/${id}/kader-notes`, { text: notes });
      event.kaderArea.notes = notes.trim() || null;
      editingNotes = false;
      showToast('Gespeichert');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function removePdf() {
    if (!confirm('PDF entfernen?')) return;
    try {
      await api.del(`/api/events/${id}/team-pdf`);
      await load();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function remove() {
    if (!event || !confirm(`Termin «${event.title}» für alle löschen?`)) return;
    try {
      await api.del(`/api/events/${id}`);
      showToast('Termin gelöscht');
      goBack('/kalender');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  const mapUrl = (place: string) =>
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
</script>

<div class="page">
  <TopBar title={event?.category.name ?? 'Termin'} back="/termine">
    {#snippet actions()}
      {#if event?.canEdit}
        <a class="icon-btn" href="/termine/{id}/bearbeiten" aria-label="Termin bearbeiten">
          <Icon name="edit" />
        </a>
      {/if}
    {/snippet}
  </TopBar>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if event}
    <div class="head">
      <CategoryIcon category={event.category} size={36} />
      <div class="grow">
        <h2>{event.title}</h2>
        {#if event.subtitle}<p class="muted">{event.subtitle}</p>{/if}
      </div>
    </div>

    <div class="card">
      <div class="list-item">
        <span class="leading"><Icon name="clock" /></span>
        <span class="grow">
          <span>{formatWhen(event, today)}</span>
          {#if !event.date && event.relevantFrom && event.relevantUntil}
            <span class="sub">
              relevant {formatDay(event.relevantFrom, today)} – {formatDay(
                event.relevantUntil,
                today,
              )}
            </span>
          {/if}
        </span>
        {#if event.urgency === 'dringend'}
          <span class="badge urgent">⚠ Dringend</span>
        {:else if event.urgency === 'wichtig'}
          <span class="badge important">❗ Wichtig</span>
        {/if}
      </div>
      {#if event.location}
        <a
          class="list-item"
          href={mapUrl(event.location)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span class="leading"><Icon name="pin" /></span>
          <span class="grow">
            <span>{event.location}</span><span class="sub">Karte öffnen</span>
          </span>
          <span class="muted"><Icon name="chevron" size={20} /></span>
        </a>
      {/if}
      {#if responsible.length > 0}
        <div class="list-item">
          <span class="leading"><Icon name="user" /></span>
          <span class="grow">
            <span>{responsible.map((p) => displayName(p)).join(', ')}</span>
            <span class="sub">Verantwortlich</span>
          </span>
        </div>
      {/if}
    </div>

    {#if event.canRespond}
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
    {/if}

    {#if app.config?.modules.documents && (event.teamPdf || event.canEditTeamPdf)}
      <h2 class="section-title">{event.category.official ? 'Übungsablauf' : 'Programm'}</h2>
      {#if event.teamPdf}
        <div class="card">
          <DocumentRow doc={event.teamPdf} href="/api/events/{id}/team-pdf" />
        </div>
      {/if}
      {#if event.canEditTeamPdf}
        <div class="button-row pdf-actions">
          <UploadButton
            label={event.teamPdf ? 'PDF ersetzen' : 'PDF für alle hochladen'}
            method="PUT"
            url="/api/events/{id}/team-pdf"
            kinds={['pdf']}
            ondone={load}
          />
          {#if event.teamPdf}
            <button class="btn btn-text" onclick={removePdf}>Entfernen</button>
          {/if}
        </div>
      {/if}
    {/if}

    {#if event.attendance}
      <div class="card below">
        <a class="list-item" href="/termine/{id}/praesenz">
          <span class="leading"><Icon name="checklist" /></span>
          <span class="grow">
            <span class="title">Präsenzliste</span>
            <span class="sub wrap">
              {[{ title: 'Total', n: total }, ...totals]
                .map((t) => `${t.title} ${t.n}`)
                .join(' · ')}
            </span>
          </span>
          <span class="muted"><Icon name="chevron" size={20} /></span>
        </a>
      </div>
    {/if}

    {#if event.todos && !event.kaderArea && (event.todos.canManage || event.todos.list.length > 0)}
      <h2 class="section-title">{event.todos.canManage ? 'ToDos' : 'Deine ToDos'}</h2>
      <div class="content todos">
        <TodoList eventId={id} todos={event.todos} target={todo} onchange={load} />
      </div>
    {/if}

    {#if threads.length > 0}
      <h2 class="section-title">Diskussion</h2>
      <div class="card">
        {#each threads as t (t.kind)}
          <button class="list-item" onclick={() => openThread(t)}>
            <span class="leading"><Icon name={t.kind === 'kader' ? 'lock' : 'chat'} /></span>
            <span class="grow">
              <span class="title">{t.kind === 'kader' ? 'Kader-Thread' : 'Zug-Thread'}</span>
              <span class="sub">
                {t.count > 0
                  ? `${t.count} ${t.count === 1 ? 'Nachricht' : 'Nachrichten'}`
                  : 'Diskussion zum Termin beginnen'}
              </span>
            </span>
            {#if t.unread > 0}<span class="unread">{t.unread}</span>{/if}
            <span class="muted"><Icon name="chevron" size={20} /></span>
          </button>
        {/each}
        {#if threads.some((t) => t.count > 0)}
          <a class="list-item" href="/termine/{id}/medien">
            <span class="leading"><Icon name="photo" /></span>
            <span class="grow"><span class="title">Fotos und Dateien</span></span>
            <span class="muted"><Icon name="chevron" size={20} /></span>
          </a>
        {/if}
      </div>
    {/if}

    {#if groups.length > 0}
      <div class="card below totals">
        {#if groups.length > 1}<span>Total <b>{total}</b></span>{/if}
        {#each totals as t (t.title)}<span>{t.title} <b>{t.n}</b></span>{/each}
      </div>
    {/if}

    {#each groups as g (g.title)}
      <h2 class="section-title">{g.title} · {count(g.people)}</h2>
      <div class="card">
        {#each g.people as p (p.id)}
          <div class={['list-item person', { away: p.status === 'abgemeldet' }]}>
            <a class="person-link" href="/personen/{p.id}">
              <span class={['face', { ring: p.responsible }]}><Avatar person={p} size={36} /></span>
              <span class="grow">
                <span class="title">
                  {#if p.rankShort}<span class="muted">{p.rankShort}</span>{/if}
                  {displayName(p)}
                </span>
                {#if p.responsible || p.eventKader}
                  <span class="sub">
                    {[p.responsible && 'Verantwortlich', p.eventKader && 'Termin-Kader']
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                {/if}
              </span>
            </a>
            <svelte:element
              this={p.canSet ? 'button' : 'span'}
              class={['answer', { settable: p.canSet }]}
              role={p.canSet ? 'button' : undefined}
              aria-label={p.canSet ? `Teilnahme von ${displayName(p)} setzen` : undefined}
              onclick={p.canSet ? () => (answering = p) : undefined}
            >
              {#if p.status === 'dabei'}
                <span class="badge yes"><Icon name="check" size={14} /> Dabei</span>
              {:else if p.status === 'abgemeldet'}
                <span class="badge"><Icon name="close" size={14} /> Abgemeldet</span>
              {:else if p.canSet}
                <span class="badge open">Setzen</span>
              {/if}
            </svelte:element>
          </div>
        {/each}
      </div>
    {:else}
      <p class="empty">Noch niemand eingeladen.</p>
    {/each}

    {#if event.kaderArea}
      <section class="kader-area">
        <h2><Icon name="lock" size={18} /> Nur Kader sichtbar</h2>
        {#if event.kaderArea.documents}
          <KaderDocument
            eventId={id}
            documents={event.kaderArea.documents}
            canEdit={event.kaderArea.canEdit}
            onchange={load}
          />
        {:else if event.kaderArea.planning}
          <PlanningStatus
            eventId={id}
            planning={event.kaderArea.planning}
            canEdit={event.kaderArea.canEdit}
            onchange={load}
          />
        {/if}
        {#if event.todos && (event.todos.canManage || event.todos.list.length > 0)}
          <h3>ToDos</h3>
          <TodoList eventId={id} todos={event.todos} target={todo} onchange={load} />
        {/if}
        <h3>Notizen</h3>
        {#if editingNotes}
          <form onsubmit={saveNotes}>
            <label class="field">
              <textarea
                class="input"
                aria-label="Notizen"
                rows="6"
                maxlength="10000"
                bind:value={notes}></textarea>
            </label>
            <button class="btn btn-primary">Speichern</button>
            <button type="button" class="btn btn-text" onclick={() => (editingNotes = false)}>
              Abbrechen
            </button>
          </form>
        {:else}
          {#if event.kaderArea.notes}
            <p class="text">{event.kaderArea.notes}</p>
          {:else}
            <p class="muted">Noch keine Notizen.</p>
          {/if}
          {#if event.kaderArea.canEdit}
            <div class="button-row">
              <button class="btn btn-outline" onclick={editNotes}>
                <Icon name="note" size={20} /> Notizen bearbeiten
              </button>
            </div>
          {/if}
        {/if}
      </section>
    {/if}

    {#if event.canEdit}
      <div class="content delete">
        <button class="btn btn-danger btn-block" onclick={remove}>Termin löschen</button>
      </div>
    {/if}
  {/if}
</div>

{#if answering}
  {const p = $derived(answering)}
  <Sheet title="Teilnahme von {displayName(p)}" onclose={() => (answering = null)}>
    <div class="content answers">
      {#each ANSWERS as [value, label] (value)}
        <button
          class={[
            'btn btn-block',
            { 'btn-primary': p.status === value, 'btn-outline': p.status !== value },
          ]}
          disabled={busy}
          onclick={() => answerFor(p, value)}
        >
          {label}
        </button>
      {/each}
      <p class="hint">
        {event?.category.official
          ? 'Bei offiziellen Terminen zählt «Offen» als dabei.'
          : 'Bei inoffiziellen Terminen zählt nur «Dabei».'}
        Die Person sieht die Änderung in ihrer Terminliste.
      </p>
    </div>
  </Sheet>
{/if}

<style>
  .head {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 8px 16px 16px;
  }

  .head h2 {
    margin: 0;
    font-size: 1.5rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }

  .head p {
    margin: 4px 0 0;
  }

  .answer {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin: 12px;
  }

  .answer .yes {
    background: var(--ok);
    border-color: var(--ok);
    color: #fff;
  }

  .answer .no {
    background: var(--danger);
    border-color: var(--danger);
    color: #fff;
  }

  .wrap {
    white-space: normal;
  }

  .totals {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 16px;
    padding: 12px 16px;
  }

  .face {
    display: flex;
    border-radius: 50%;
  }

  .face.ring {
    box-shadow: 0 0 0 2px var(--color-primary);
  }

  .person {
    padding-right: 12px;
  }

  .person-link {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    color: inherit;
    text-decoration: none;
  }

  .person.away .person-link {
    opacity: 0.55;
  }

  .answer {
    display: flex;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: inherit;
  }

  button.answer {
    min-height: 44px;
    align-items: center;
    cursor: pointer;
  }

  button.answer .badge {
    border: 1.5px dashed var(--border);
  }

  .badge.open {
    color: var(--text-muted);
  }

  .answers .btn-block + .btn-block {
    margin-top: 8px;
  }

  .pdf-actions {
    margin: 12px 12px 0;
  }

  .todos {
    padding: 0 12px;
  }

  .delete {
    margin-top: 24px;
  }
</style>
