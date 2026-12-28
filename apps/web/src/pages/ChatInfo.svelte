<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import ChatAvatar from '../components/ChatAvatar.svelte';
  import Icon from '../components/Icon.svelte';
  import ListLink from '../components/ListLink.svelte';
  import PeoplePicker from '../components/PeoplePicker.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { navigate } from '../lib/router.svelte';
  import { app, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { ChatDetail, Person, PersonRef } from '../lib/types';

  let { id }: { id: string } = $props();

  let chat = $state<ChatDetail | null>(null);
  let error = $state('');
  let name = $state('');
  let adding = $state<Person[] | null>(null);
  let selected = $state<string[]>([]);

  async function load() {
    chat = await api.get<ChatDetail>(`/api/chats/${id}`);
    name = chat.title;
  }

  $effect(() => {
    load().catch((err: unknown) => (error = errorMessage(err)));
  });

  const note = $derived.by(() => {
    switch (chat?.type) {
      case 'zug':
        return 'Alle im Zug lesen hier mit.';
      case 'kader':
        return 'Nur das Kader liest hier mit. Die Mannschaft sieht diesen Chat nicht.';
      case 'thread':
        return chat.thread?.parentType === 'kader'
          ? 'Hier lesen das Kader mit, und wer beim Termin planen hilft.'
          : 'Hier lesen alle mit, die den Termin sehen.';
      case 'group':
        return 'Nur die Mitglieder lesen mit. Wer später dazukommt, sieht auch die alten Nachrichten.';
      default:
        return 'Nur ihr zwei lest hier mit.';
    }
  });

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      await load();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  function rename(e: Event) {
    e.preventDefault();
    run(async () => {
      await api.patch(`/api/chats/${id}`, { name });
      showToast('Gespeichert');
    });
  }

  async function openAdd() {
    const inside = new Set(chat?.members.map((m) => m.id));
    selected = [];
    adding = (await api.get<Person[]>('/api/people')).filter((p) => !inside.has(p.id));
  }

  const add = () =>
    run(async () => {
      await api.post(`/api/chats/${id}/members`, { userIds: selected });
      adding = null;
    });

  function remove(p: PersonRef) {
    if (!confirm(`${displayName(p)} aus der Gruppe entfernen?`)) return;
    run(() => api.del(`/api/chats/${id}/members/${p.id}`));
  }

  async function leave() {
    if (!confirm('Gruppe verlassen? Du siehst ihre Nachrichten danach nicht mehr.')) return;
    try {
      await api.del(`/api/chats/${id}/members/${app.me?.id}`);
      navigate('/chats', { replace: true });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  const withoutLogin = $derived(chat?.members.filter((m) => !m.hasLogin).length ?? 0);
</script>

<div class="page">
  <TopBar title="Info" back="/chats/{id}" />

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if chat}
    <div class="head">
      <ChatAvatar {chat} size={88} />
      <h2>{chat.title}</h2>
      <p class="muted">{note}</p>
    </div>

    <div class="card">
      <ListLink href="/chats/{id}/medien" icon="photo" label="Fotos und Dateien" />
      {#if chat.person}
        <ListLink href="/personen/{chat.person.id}" icon="user" label="Profil ansehen" />
      {/if}
    </div>

    {#if chat.canManage}
      <form class="content" onsubmit={rename}>
        <label class="field">
          <span>Name der Gruppe</span>
          <input class="input" required maxlength="60" bind:value={name} />
        </label>
        {#if name.trim() && name.trim() !== chat.title}
          <button class="btn btn-primary">Speichern</button>
        {/if}
      </form>
    {/if}

    {#if chat.type !== 'direct'}
      <h2 class="section-title">{chat.members.length} Personen</h2>
      {#if withoutLogin > 0}
        <p class="notice">
          {withoutLogin === 1 ? '1 Person hat' : `${withoutLogin} Personen haben`} kein Login und
          {withoutLogin === 1 ? 'bekommt' : 'bekommen'} von diesem Chat nichts mit.
        </p>
      {/if}
      <div class="card">
        {#if chat.canManage && !adding}
          <button class="list-item" onclick={openAdd}>
            <span class="leading"><Icon name="plus" /></span> Personen hinzufügen
          </button>
        {/if}
        {#each chat.members as p (p.id)}
          <div class={['list-item', { contact: !p.hasLogin }]}>
            <Avatar person={p} size={36} />
            <span class="grow">
              <span class="title">{displayName(p)}</span>
              {#if !p.hasLogin}<span class="sub">Kein Login · wird nicht benachrichtigt</span>{/if}
            </span>
            {#if chat.isOwner && p.id !== app.me?.id}
              <button
                class="icon-btn"
                aria-label="{displayName(p)} entfernen"
                onclick={() => remove(p)}
              >
                <Icon name="close" size={20} />
              </button>
            {/if}
          </div>
        {/each}
      </div>
    {/if}

    {#if adding}
      <h2 class="section-title">Hinzufügen</h2>
      <PeoplePicker people={adding} bind:selected />
      <div class="content">
        <button class="btn btn-primary" disabled={selected.length === 0} onclick={add}>
          Hinzufügen
        </button>
        <button class="btn btn-text" onclick={() => (adding = null)}>Abbrechen</button>
      </div>
    {/if}

    {#if chat.canManage}
      <div class="content">
        <button class="btn btn-danger btn-block" onclick={leave}>Gruppe verlassen</button>
      </div>
    {/if}

    <p class="hint content">
      Die Verbindung ist verschlüsselt, die Nachrichten auf dem Server sind es nicht. Wer direkten
      Zugriff auf das NAS hat, kann sie technisch lesen.
    </p>
  {/if}
</div>

<style>
  /* Contacts without login read nothing: they must not look informed */
  .contact {
    background: var(--surface-2);
  }

  .contact :global(.avatar),
  .contact .title {
    opacity: 0.6;
  }

  .head {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 24px 16px;
    text-align: center;
  }

  .head h2 {
    margin: 12px 0 4px;
    overflow-wrap: anywhere;
  }

  .head p {
    margin: 0;
  }
</style>
