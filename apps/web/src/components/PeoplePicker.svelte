<script lang="ts">
  import { displayName } from '../lib/state.svelte';
  import type { Person } from '../lib/types';
  import Avatar from './Avatar.svelte';

  let { people, selected = $bindable() }: { people: Person[]; selected: string[] } = $props();

  let query = $state('');
  const shown = $derived(
    people.filter((p) => displayName(p).toLowerCase().includes(query.trim().toLowerCase())),
  );

  const toggle = (id: string) =>
    (selected = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
</script>

<div class="content">
  <input class="input" type="search" placeholder="Name suchen" bind:value={query} />
</div>
<div class="card">
  {#each shown as p (p.id)}
    <label class="switch-row">
      <Avatar person={p} size={36} />
      <span class="grow">
        <span class="title">{displayName(p)}</span>
        <span class="sub">
          {[p.rank?.name, p.hasLogin ? '' : 'Kein Login'].filter(Boolean).join(' · ')}
        </span>
      </span>
      <input
        type="checkbox"
        class="switch"
        checked={selected.includes(p.id)}
        onchange={() => toggle(p.id)}
      />
    </label>
  {:else}
    <p class="empty">Niemand gefunden.</p>
  {/each}
</div>
