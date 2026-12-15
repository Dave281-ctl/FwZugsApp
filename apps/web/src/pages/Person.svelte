<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { displayName } from '../lib/state.svelte';
  import type { Person } from '../lib/types';

  let { id }: { id: string } = $props();

  let person = $state<Person | null>(null);
  let error = $state('');

  $effect(() => {
    api
      .get<Person>(`/api/people/${id}`)
      .then((p) => (person = p))
      .catch((err: unknown) => (error = errorMessage(err)));
  });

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

    {#if person.phone}
      <div class="actions">
        <a class="btn btn-primary" href="tel:{tel(person.phone)}">
          <Icon name="phone" size={20} /> Anrufen
        </a>
        <a class="btn btn-outline" href="sms:{tel(person.phone)}">SMS</a>
      </div>
    {/if}

    <div class="card">
      {#if person.phone}
        <div class="list-item">
          <span class="leading"><Icon name="phone" /></span>
          <span class="grow"><span class="sub">Natel</span><span>{person.phone}</span></span>
        </div>
      {/if}
      <a class="list-item" href="mailto:{person.email}">
        <span class="leading"><Icon name="mail" /></span>
        <span class="grow">
          <span class="sub">E-Mail</span><span class="title">{person.email}</span>
        </span>
      </a>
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
    </div>
  {/if}
</div>

<style>
  .head {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 16px 16px;
    text-align: center;
  }

  h2 {
    margin: 12px 0 4px;
  }

  .head p {
    margin: 0;
  }

  .actions {
    display: flex;
    justify-content: center;
    gap: 8px;
    margin: 0 16px 16px;
  }
</style>
