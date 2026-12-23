<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { app, can, displayName } from '../lib/state.svelte';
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

  const subline = (p: Person) => [p.specialization, p.drivingLicense].filter(Boolean).join(' · ');
  const sameName = (a: Person, b: Person) =>
    `${a.firstName} ${a.lastName}`.trim().toLowerCase() ===
    `${b.firstName} ${b.lastName}`.trim().toLowerCase();
  /** A contact and an account with the same name: probably to be merged. */
  const twin = (p: Person) =>
    !p.hasLogin && people.some((x) => x.hasLogin && x.id !== p.id && sameName(x, p));

  const adminLine = (p: Person) => [
    p.group === 'kader' ? 'Kader' : 'Mannschaft',
    p.isAdmin ? 'Admin' : '',
    p.isActive ? '' : 'deaktiviert',
    twin(p) ? 'gleicher Name wie ein Konto: zusammenführen?' : '',
  ];
</script>

<div class="page">
  <TopBar title={admin ? 'Benutzer' : 'Personen'} back={admin ? '/admin' : undefined}>
    {#snippet actions()}
      {#if can('users.invite')}
        <a class="icon-btn" href="/personen/neu" aria-label="Kontakt erfassen">
          <Icon name="plus" />
        </a>
      {/if}
    {/snippet}
  </TopBar>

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
        {const rest = $derived((admin ? adminLine(p) : [subline(p)]).filter(Boolean).join(' · '))}
        <div class={['list-item person', { inactive: !p.isActive }]}>
          <a
            class="person-link"
            href={admin ? `/personen/${p.id}/bearbeiten` : `/personen/${p.id}`}
          >
            <span class={['ring', { kader: p.group === 'kader' }]}><Avatar person={p} /></span>
            <span class="grow">
              <span class="title">
                {#if p.rank}<span class="muted">{p.rank.short}</span>{/if}
                {displayName(p)}
              </span>
              <span class="sub">
                {[rest, p.hasLogin ? '' : 'kein Login'].filter(Boolean).join(' · ')}
              </span>
            </span>
          </a>
          {#if p.phone && !admin && app.config?.contact.call}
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
    {#if people.some((p) => p.group === 'kader')}
      <p class="hint content legend"><span class="ring kader dot"></span> Kader</p>
    {/if}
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

  /* Kader: only a fine ring around the picture. One list for everyone, one team. */
  .ring {
    display: flex;
    flex: none;
    padding: 2px;
    border-radius: 50%;
  }

  .ring.kader {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 70%, transparent);
  }

  .legend {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .dot {
    width: 12px;
    height: 12px;
    padding: 0;
  }
</style>
