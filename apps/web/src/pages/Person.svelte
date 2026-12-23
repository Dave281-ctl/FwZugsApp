<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import ContactHint from '../components/ContactHint.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { chats, startMention } from '../lib/chats.svelte';
  import { navigate } from '../lib/router.svelte';
  import { formatDateTime, formatFieldDate, localToday } from '../lib/format';
  import { app, can, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { CustomField, Person } from '../lib/types';

  let { id }: { id: string } = $props();

  let person = $state<Person | null>(null);
  let error = $state('');
  let fields = $state<CustomField[]>([]);

  interface Note {
    text: string;
    updatedAt: string | null;
    updatedBy: string | null;
  }
  /** Kader only (plan 3.3). Others get no hint that notes exist. */
  let note = $state<Note | null>(null);
  let draft = $state<string | null>(null);

  /** Contacts without login: the hint with mail and invitation instead of the chat. */
  let hint = $state(false);

  async function writeTo() {
    if (!person?.hasLogin) {
      hint = true;
      return;
    }
    try {
      const chat = await api.post<{ id: string }>('/api/chats', { type: 'direct', userId: id });
      navigate(`/chats/${chat.id}`);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  const buttons = $derived(app.config?.contact);
  /** Chats are for others who are still there. */
  const reachable = $derived(
    Boolean(app.config?.modules.chat && person?.isActive && id !== app.me?.id),
  );
  const zugChat = $derived(chats.list.find((c) => c.type === 'zug'));

  function mention() {
    if (!person || !zugChat) return;
    if (!person.hasLogin) {
      hint = true;
      return;
    }
    startMention(zugChat.id, displayName(person));
    navigate(`/chats/${zugChat.id}`);
  }

  const loadNote = async () => (note = await api.get<Note>(`/api/people/${id}/kader-note`));

  async function saveNote(e: Event) {
    e.preventDefault();
    try {
      await api.put(`/api/people/${id}/kader-note`, { text: draft });
      draft = null;
      await loadNote();
      showToast('Gespeichert');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  function fieldText({ type, value }: CustomField): string {
    if (value === null) return '–';
    if (typeof value === 'boolean') return value ? 'Ja' : 'Nein';
    return type === 'date' ? formatFieldDate(String(value)) : String(value);
  }

  $effect(() => {
    api
      .get<Person>(`/api/people/${id}`)
      .then((p) => (person = p))
      .catch((err: unknown) => (error = errorMessage(err)));
    api
      .get<CustomField[]>(`/api/people/${id}/custom-fields`)
      .then((f) => (fields = f))
      .catch(() => {});
    if (can('people.kaderNotes')) loadNote().catch(() => {});
  });

  /** Full years until today. */
  function age(birthDate: string) {
    const today = localToday();
    const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
    return today.slice(5) < birthDate.slice(5) ? years - 1 : years;
  }

  const tel = (phone: string) => phone.replace(/[^+0-9]/g, '');
</script>

<div class="page">
  <TopBar title={person ? displayName(person) : 'Person'} back="/personen">
    {#snippet actions()}
      {#if person && person.editable.length > 0}
        <a class="icon-btn" href="/personen/{id}/bearbeiten" aria-label="Bearbeiten">
          <Icon name="edit" />
        </a>
      {/if}
    {/snippet}
  </TopBar>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if person}
    <div class="head">
      <Avatar {person} size={112} />
      <h2>{displayName(person)}</h2>
      <p class="muted">
        {person.rank?.name ?? 'Kein Dienstgrad'} · {person.group === 'kader'
          ? 'Kader'
          : 'Mannschaft'}
      </p>
    </div>

    {#if !person.hasLogin}
      <div class="notice">
        <strong>Kein Login.</strong>
        {displayName(person)} wird in der App nicht benachrichtigt.
        <button class="link" onclick={() => (hint = true)}>Benachrichtigen oder einladen</button>
      </div>
    {/if}

    <div class="actions">
      {#if person.phone}
        {#if buttons?.call}
          <a class="btn btn-primary" href="tel:{tel(person.phone)}">
            <Icon name="phone" size={20} /> Anrufen
          </a>
        {/if}
        {#if buttons?.sms}
          <a class="btn btn-outline" href="sms:{tel(person.phone)}">
            <Icon name="sms" size={20} /> SMS
          </a>
        {/if}
      {/if}
      {#if reachable && buttons?.direct}
        <button class="btn btn-outline" onclick={writeTo}>
          <Icon name="chat" size={20} /> Direktnachricht
        </button>
      {/if}
      {#if reachable && buttons?.mention && zugChat}
        <button class="btn btn-outline" onclick={mention}>
          <Icon name="mention" size={20} /> Im Zug-Chat
        </button>
      {/if}
    </div>

    <div class="card">
      {#if person.phone}
        <div class="list-item">
          <span class="leading"><Icon name="phone" /></span>
          <span class="grow"><span class="sub">Natel</span><span>{person.phone}</span></span>
        </div>
      {/if}
      {#if person.email}
        <a class="list-item" href="mailto:{person.email}">
          <span class="leading"><Icon name="mail" /></span>
          <span class="grow">
            <span class="sub">E-Mail</span><span class="title">{person.email}</span>
          </span>
        </a>
      {/if}
      <div class="list-item">
        <span class="leading"><Icon name="key" /></span>
        <span class="grow">
          <span class="sub">Fahrberechtigung</span><span>{person.drivingLicense ?? '–'}</span>
        </span>
      </div>
      <div class="list-item">
        <span class="leading"><Icon name="shield" /></span>
        <span class="grow">
          <span class="sub">Spezialisierung</span><span>{person.specialization ?? '–'}</span>
        </span>
      </div>
      {#if person.birthDate}
        <div class="list-item">
          <span class="leading"><Icon name="calendar" /></span>
          <span class="grow">
            <span class="sub">Geburtstag</span>
            <span>{formatFieldDate(person.birthDate)} · {age(person.birthDate)} Jahre</span>
          </span>
        </div>
      {/if}
      {#each fields as f (f.id)}
        <div class="list-item">
          <span class="leading"><Icon name="fields" /></span>
          <span class="grow"><span class="sub">{f.name}</span><span>{fieldText(f)}</span></span>
        </div>
      {/each}
    </div>

    {#if note}
      <section class="kader-area">
        <h2><Icon name="lock" size={18} /> Bemerkung · nur Kader sichtbar</h2>
        {#if draft !== null}
          <form onsubmit={saveNote}>
            <label class="field">
              <span>Bemerkung</span>
              <textarea class="input" rows="5" maxlength="5000" bind:value={draft}></textarea>
            </label>
            <p class="hint">
              Nur sachliche Angaben. Die Person kann Einsicht verlangen, und jede Änderung wird
              protokolliert.
            </p>
            <div class="button-row">
              <button class="btn btn-primary">Speichern</button>
              <button type="button" class="btn btn-text" onclick={() => (draft = null)}>
                Abbrechen
              </button>
            </div>
          </form>
        {:else}
          {#if note.text}
            <p class="text">{note.text}</p>
          {:else}
            <p class="muted">Keine Bemerkung.</p>
          {/if}
          {#if note.updatedAt}
            <p class="hint">Zuletzt geändert: {formatDateTime(note.updatedAt)}, {note.updatedBy}</p>
          {/if}
          <div class="button-row">
            <button class="btn btn-outline" onclick={() => (draft = note?.text ?? '')}>
              Bemerkung bearbeiten
            </button>
          </div>
        {/if}
      </section>
    {/if}
  {/if}
</div>

{#if hint && person}
  <ContactHint ids={[person.id]} onclose={() => (hint = false)} />
{/if}

<style>
  .link {
    display: block;
    margin-top: 4px;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    cursor: pointer;
  }

  .head {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 16px 16px;
    text-align: center;
  }

  .head h2 {
    margin: 12px 0 4px;
  }

  .head p {
    margin: 0;
  }

  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin: 0 16px 16px;
  }

  .actions .btn {
    padding-inline: 8px;
  }

  /* An odd last one fills the row */
  .actions .btn:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }
</style>
