<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import PeoplePicker from '../components/PeoplePicker.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { navigate } from '../lib/router.svelte';
  import { app, can, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Person } from '../lib/types';

  let people = $state<Person[]>([]);
  let group = $state(false);
  let name = $state('');
  let selected = $state<string[]>([]);
  let busy = $state(false);

  $effect(() => {
    api
      .get<Person[]>('/api/people')
      .then((p) => (people = p.filter((x) => x.id !== app.me?.id)))
      .catch((err: unknown) => showToast(errorMessage(err), 'error'));
  });

  async function create(body: Record<string, unknown>) {
    busy = true;
    try {
      const { id } = await api.post<{ id: string }>('/api/chats', body);
      navigate(`/chats/${id}`, { replace: true });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }
</script>

<div class="page">
  <TopBar title={group ? 'Neue Gruppe' : 'Neuer Chat'} back="/chats" />

  {#if can('chats.create')}
    <div class="content">
      <div class="segmented">
        <button class={{ active: !group }} onclick={() => (group = false)}>Einzelchat</button>
        <button class={{ active: group }} onclick={() => (group = true)}>Gruppe</button>
      </div>
    </div>
  {/if}

  {#if group}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        create({ type: 'group', name, userIds: selected });
      }}
    >
      <div class="content">
        <label class="field">
          <span>Name der Gruppe</span>
          <input class="input" required maxlength="60" bind:value={name} />
        </label>
      </div>
      <PeoplePicker {people} bind:selected />
      <div class="content submit">
        <button
          class="btn btn-primary btn-block"
          disabled={busy || !name.trim() || selected.length === 0}
        >
          Gruppe erstellen{selected.length > 0 ? ` (${selected.length + 1} Personen)` : ''}
        </button>
      </div>
    </form>
  {:else}
    <div class="card">
      {#each people as p (p.id)}
        <button
          class="list-item"
          disabled={busy}
          onclick={() => create({ type: 'direct', userId: p.id })}
        >
          <Avatar person={p} size={40} />
          <span class="grow">
            <span class="title">{displayName(p)}</span>
            <span class="sub">{p.rank?.name ?? ''}</span>
          </span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .submit {
    margin-top: 16px;
  }
</style>
