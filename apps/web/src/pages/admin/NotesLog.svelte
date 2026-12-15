<script lang="ts">
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { formatDateTime } from '../../lib/format';
  import { displayName } from '../../lib/state.svelte';
  import type { Person } from '../../lib/types';

  interface Entry {
    id: string;
    person: { id: string; name: string };
    by: string;
    oldValue: string;
    newValue: string;
    createdAt: string;
  }

  let people = $state<Person[]>([]);
  let userId = $state('');
  let log = $state<Entry[]>([]);
  let loaded = $state(false);
  let error = $state('');

  $effect(() => {
    api
      .get<Person[]>('/api/people?all=1')
      .then((p) => (people = p))
      .catch((err: unknown) => (error = errorMessage(err)));
  });

  $effect(() => {
    let current = true;
    api
      .get<Entry[]>(`/api/admin/kader-notes-log${userId ? `?userId=${userId}` : ''}`)
      .then((l) => {
        if (current) log = l;
      })
      .catch((err: unknown) => (error = errorMessage(err)))
      .finally(() => (loaded = true));
    return () => (current = false);
  });
</script>

<div class="page">
  <TopBar title="Bemerkungs-Protokoll" back="/admin" />

  <div class="content">
    <label class="field">
      <span>Person</span>
      <select class="input" bind:value={userId}>
        <option value="">Alle</option>
        {#each people as p (p.id)}
          <option value={p.id}>{displayName(p)}</option>
        {/each}
      </select>
    </label>
    {#if userId}
      <a class="btn btn-outline btn-block" href="/api/admin/people/{userId}/extract" download>
        Datenauszug herunterladen
      </a>
      <p class="hint">
        Für ein Auskunftsbegehren nach Datenschutzgesetz: Profil, Zusatzfelder, Bemerkung und alle
        Änderungen.
      </p>
    {/if}
  </div>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if loaded && log.length === 0}
    <p class="empty">Noch keine Änderungen an Bemerkungen.</p>
  {:else}
    {#each log as l (l.id)}
      <div class="card padded spaced">
        <strong>{l.person.name}</strong>
        <p class="sub">{formatDateTime(l.createdAt)}, {l.by}</p>
        <p class="old"><span class="muted">Vorher:</span> {l.oldValue || '–'}</p>
        <p><span class="muted">Nachher:</span> {l.newValue || '–'}</p>
      </div>
    {/each}
  {/if}
</div>

<style>
  .card p {
    margin: 4px 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
