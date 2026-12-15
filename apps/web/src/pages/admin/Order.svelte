<script lang="ts">
  import Avatar from '../../components/Avatar.svelte';
  import Icon from '../../components/Icon.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { displayName } from '../../lib/state.svelte';
  import { showToast } from '../../lib/toast.svelte';
  import type { Person } from '../../lib/types';

  let people = $state<Person[]>([]);
  let dirty = $state(false);

  $effect(() => {
    api.get<Person[]>('/api/people').then((list) => (people = list));
  });

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= people.length) return;
    const next = [...people];
    [next[index], next[target]] = [next[target]!, next[index]!];
    people = next;
    dirty = true;
  }

  async function save() {
    try {
      await api.put('/api/admin/people/order', { ids: people.map((p) => p.id) });
      dirty = false;
      showToast('Reihenfolge gespeichert');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }
</script>

<div class="page">
  <TopBar title="Reihenfolge" back="/admin" />
  <p class="hint content">
    Diese Reihenfolge gilt überall, z.B. bei den Avataren in der Terminliste.
  </p>
  <div class="card">
    {#each people as p, i (p.id)}
      <div class="list-item">
        <Avatar person={p} size={36} />
        <span class="grow"><span class="title">{p.rank?.short ?? ''} {displayName(p)}</span></span>
        <button
          class="icon-btn"
          aria-label="Nach oben"
          disabled={i === 0}
          onclick={() => move(i, -1)}
        >
          <Icon name="up" />
        </button>
        <button
          class="icon-btn"
          aria-label="Nach unten"
          disabled={i === people.length - 1}
          onclick={() => move(i, 1)}
        >
          <Icon name="down" />
        </button>
      </div>
    {/each}
  </div>
  <div class="content">
    <button class="btn btn-primary btn-block" disabled={!dirty} onclick={save}>Speichern</button>
  </div>
</div>
