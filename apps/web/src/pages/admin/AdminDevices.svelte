<script lang="ts">
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { displayName, formatDateTime } from '../../lib/state.svelte';
  import { showToast } from '../../lib/toast.svelte';
  import type { Device } from '../../lib/types';

  type AdminDevice = Device & {
    user: { id: string; firstName: string | null; lastName: string | null; email: string };
  };

  let devices = $state<AdminDevice[]>([]);

  async function load() {
    devices = await api.get<AdminDevice[]>('/api/admin/devices');
  }

  $effect(() => {
    load();
  });

  async function act(d: AdminDevice, action: 'logout' | 'delete') {
    const text = action === 'logout' ? 'abmelden' : 'löschen';
    if (!confirm(`«${d.label}» von ${displayName(d.user)} ${text}?`)) return;
    try {
      if (action === 'logout') await api.post(`/api/admin/devices/${d.id}/logout`);
      else await api.del(`/api/admin/devices/${d.id}`);
      await load();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }
</script>

<div class="page">
  <TopBar title="Geräte" back="/admin" />
  <p class="hint content">
    Abmelden beendet die Sitzung, das Gerät bleibt sichtbar. Löschen entfernt es ganz.
  </p>
  <div class="card">
    {#each devices as d (d.id)}
      <div class={['list-item', { revoked: d.revoked }]}>
        <span class="grow">
          <span class="title">{displayName(d.user)}</span>
          <span class="sub">
            {d.label} · {d.revoked
              ? 'abgemeldet'
              : `${d.push ? 'Push ein · ' : ''}zuletzt ${formatDateTime(d.lastUsedAt)}`}
          </span>
        </span>
        {#if !d.revoked && !d.current}
          <button class="btn btn-text" onclick={() => act(d, 'logout')}>Abmelden</button>
        {/if}
        {#if !d.current}
          <button class="btn btn-text" onclick={() => act(d, 'delete')}>Löschen</button>
        {/if}
      </div>
    {:else}
      <p class="empty">Keine Geräte.</p>
    {/each}
  </div>
</div>

<style>
  .revoked {
    opacity: 0.55;
  }

  /* Two buttons leave little room: wrap instead of cutting off */
  .sub {
    white-space: normal;
  }
</style>
