<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { displayName } from '../lib/state.svelte';
  import type { Person } from '../lib/types';

  /** Admin view: also shows deactivated persons and opens the edit page. */
  let { admin = false }: { admin?: boolean } = $props();

  let people = $state<Person[]>([]);
  let query = $state('');
  let error = $state('');
  let loaded = $state(false);

  $effect(() => {
    api
      .get<Person[]>(admin ? '/api/people?all=1' : '/api/people')
      .then((list) => (people = list))
      .catch((err: unknown) => (error = errorMessage(err)))
      .finally(() => (loaded = true));
  });

  const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  const filtered = $derived.by(() => {
    const q = normalize(query.trim());
    if (!q) return people;
    return people.filter((p) =>
      normalize(
        [p.firstName, p.lastName, p.rank?.name, p.rank?.short, p.specialization, p.drivingLicense]
          .filter(Boolean)
          .join(' '),
      ).includes(q),
    );
  });

  const subline = (p: Person) =>
    [p.specialization, p.drivingLicense && `Fahrberechtigung: ${p.drivingLicense}`]
      .filter(Boolean)
      .join(' · ');
</script>

<div class="page">
  <TopBar title={admin ? 'Benutzer' : 'Personen'} back={admin ? '/admin' : undefined} />

  <div class="content">
    <input
      class="input"
      type="search"
      placeholder="Suchen: Name, Dienstgrad, Spezialisierung"
      bind:value={query}
    />
  </div>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if loaded && filtered.length === 0}
    <p class="empty">Niemand gefunden.</p>
  {:else}
    <div class="card">
      {#each filtered as p (p.id)}
        <div class="list-item person" class:inactive={!p.isActive}>
          <a
            class="person-link"
            href={admin ? `/personen/${p.id}/bearbeiten` : `/personen/${p.id}`}
          >
            <Avatar person={p} />
            <span class="grow">
              <span class="title">
                {#if p.rank}<span class="muted">{p.rank.short}</span>{/if}
                {displayName(p)}
              </span>
              <span class="sub">
                {#if admin}
                  {p.group === 'kader' ? 'Kader' : 'Mannschaft'}{p.isAdmin
                    ? ' · Admin'
                    : ''}{p.isActive ? '' : ' · deaktiviert'}
                {:else}
                  {subline(p)}
                {/if}
              </span>
            </span>
          </a>
          {#if p.phone && !admin}
            <a
              class="icon-btn filled"
              href="tel:{p.phone.replace(/[^+0-9]/g, '')}"
              aria-label="{displayName(p)} anrufen"
            >
              <Icon name="phone" size={22} />
            </a>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .person {
    padding-right: 8px;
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

  .inactive {
    opacity: 0.5;
  }
</style>
