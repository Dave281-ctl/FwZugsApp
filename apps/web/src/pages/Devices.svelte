<script lang="ts">
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { formatDateTime } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Device } from '../lib/types';

  let devices = $state<Device[]>([]);

  async function load() {
    devices = await api.get<Device[]>('/api/me/devices');
  }

  $effect(() => {
    load().catch((err: unknown) => showToast(errorMessage(err), 'error'));
  });

  async function logout(d: Device) {
    if (!confirm(d.current ? 'Dieses Gerät abmelden?' : `«${d.label}» abmelden?`)) return;
    await api.post(`/api/me/devices/${d.id}/logout`);
    if (d.current) location.href = '/';
    else await load();
  }
</script>

<div class="page">
  <TopBar title="Geräte" back="/ich" />
  <p class="hint content">
    Jedes Gerät bleibt 90 Tage angemeldet; jede Nutzung verlängert die Frist.
  </p>
  <div class="card">
    {#each devices as d (d.id)}
      <div class={['list-item', { revoked: d.revoked }]}>
        <span class="grow">
          <span class="title">{d.label}{d.current ? ' (dieses Gerät)' : ''}</span>
          <span class="sub">
            {d.revoked
              ? 'abgemeldet'
              : `${d.push ? 'Push ein · ' : ''}zuletzt ${formatDateTime(d.lastUsedAt)}`}
          </span>
        </span>
        {#if !d.revoked}
          <button class="btn btn-text" onclick={() => logout(d)}>Abmelden</button>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .revoked {
    opacity: 0.5;
  }
</style>
