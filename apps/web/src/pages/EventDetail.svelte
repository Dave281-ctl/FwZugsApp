<script lang="ts">
  import CategoryIcon from '../components/CategoryIcon.svelte';
  import DocumentRow from '../components/DocumentRow.svelte';
  import Icon from '../components/Icon.svelte';
  import KaderDocument from '../components/KaderDocument.svelte';
  import PlanningStatus from '../components/PlanningStatus.svelte';
  import TodoList from '../components/TodoList.svelte';
  import TopBar from '../components/TopBar.svelte';
  import UploadButton from '../components/UploadButton.svelte';
  import { api, errorMessage } from '../lib/api';
  import { formatDay, formatWhen, localToday } from '../lib/format';
  import { onLive } from '../lib/live';
  import { summary } from '../lib/participants';
  import { goBack, navigate } from '../lib/router.svelte';
  import { app, can, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { EventDetail, EventThread, Status } from '../lib/types';

  /** todo: ToDo to show, e.g. from the event list. */
  let { id, todo }: { id: string; todo?: string } = $props();

  let event = $state<EventDetail | null>(null);
  let error = $state('');
  let busy = $state(false);

  let notes = $state('');
  let editingNotes = $state(false);

  const today = localToday();

  // The Kader area stays folded or open as this person left it
  const FOLDED = 'fwzug:kader-area-folded';
  let kaderOpen = $state(localStorage.getItem(FOLDED) !== '1');

  function foldKader() {
    kaderOpen = !kaderOpen;
    localStorage.setItem(FOLDED, kaderOpen ? '0' : '1');
  }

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

  /** A personal event without guests: nothing to answer, nobody else comes. */
  const alone = $derived(event?.personal === true && event.participants.length <= 1);
  const responsible = $derived(event?.participants.filter((p) => p.responsible) ?? []);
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
    if (!event) return;
    const question = event.personal
      ? `Termin «${event.title}» löschen?`
      : `Termin «${event.title}» für alle löschen?`;
    if (!confirm(`${question} Offene ToDos bleiben ohne Termin erhalten.`)) return;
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
      {#if event.personal}
        <div class="list-item">
          <span class="leading"><Icon name="lock" /></span>
          <span class="grow">
            <span>
              {event.creator?.id === app.me?.id
                ? 'Dein persönlicher Termin'
                : `Einladung von ${event.creator ? displayName(event.creator) : 'jemandem aus dem Zug'}`}
            </span>
            <span class="sub wrap">
              Sichtbar für: {event.participants.length > 1 ? 'nur die Eingeladenen' : 'nur dich'}
            </span>
          </span>
        </div>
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

    {#if event.canRespond && !alone}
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

    {#if event.todos}
      <h2 class="section-title">ToDos</h2>
      <TodoList
        eventId={id}
        todos={event.todos}
        target={todo}
        adds={can('todos.manage') && !event.personal ? 'kader' : 'privat'}
        onchange={load}
      />
    {/if}

    {#if event.participants.length > 0 && !alone}
      <div class="card below">
        <a class="list-item" href="/termine/{id}/praesenz">
          <span class="leading"><Icon name={event.attendance ? 'checklist' : 'people'} /></span>
          <span class="grow">
            <span class="title">{event.attendance ? 'Teilnahme & Präsenz' : 'Wer kommt?'}</span>
            <span class="sub wrap">{summary(event)}</span>
          </span>
          <span class="muted"><Icon name="chevron" size={20} /></span>
        </a>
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

    {#if event.kaderArea}
      <section class="kader-area">
        <h2>
          <button class="fold" aria-expanded={kaderOpen} onclick={foldKader}>
            <Icon name="lock" size={18} /> Nur Kader sichtbar
            <span class="arrow"><Icon name={kaderOpen ? 'up' : 'down'} size={20} /></span>
          </button>
        </h2>
        {#if kaderOpen}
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

  .fold {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 44px;
    margin: -12px 0;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .arrow {
    display: flex;
    margin-left: auto;
  }

  .wrap {
    white-space: normal;
  }

  .pdf-actions {
    margin: 12px 12px 0;
  }

  .delete {
    margin-top: 24px;
  }
</style>
