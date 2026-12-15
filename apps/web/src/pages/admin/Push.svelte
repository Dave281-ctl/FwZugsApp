<script lang="ts">
  import Avatar from '../../components/Avatar.svelte';
  import SwitchRow from '../../components/SwitchRow.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { displayName, formatDateTime } from '../../lib/state.svelte';
  import { showToast } from '../../lib/toast.svelte';
  import type { PersonRef } from '../../lib/types';

  interface Entry {
    type: string;
    channel: 'push' | 'mail';
    device: string | null;
    status: 'sending' | 'sent' | 'delivered' | 'failed';
    error: string | null;
    at: string;
    deliveredAt: string | null;
    firstName: string | null;
    lastName: string | null;
  }
  interface Monitor {
    people: (PersonRef & { devices: { label: string; since: string }[] })[];
    log: Entry[];
  }

  let data = $state<Monitor | null>(null);
  let onlyFailed = $state(false);

  const load = async () => (data = await api.get<Monitor>('/api/admin/push'));

  $effect(() => {
    load().catch((err: unknown) => showToast(errorMessage(err), 'error'));
  });

  const active = $derived(data?.people.filter((p) => p.devices.length > 0).length ?? 0);
  const log = $derived(data?.log.filter((l) => !onlyFailed || l.status === 'failed') ?? []);

  const TYPES: Record<string, string> = {
    invite: 'Neuer Termin',
    changed: 'Termin geändert',
    cancelled: 'Termin abgesagt',
    message: 'Nachricht',
    reminder: 'Erinnerung',
    todo: 'ToDo',
    summary: 'Zusammenfassung',
    test: 'Test',
  };
  const STATUS = {
    sending: 'wird gesendet',
    sent: 'gesendet',
    delivered: 'zugestellt',
    failed: 'fehlgeschlagen',
  };

  async function test(p: PersonRef) {
    try {
      await api.post(`/api/admin/push/test/${p.id}`);
      showToast(`Test an ${displayName(p)} gesendet`);
      // The device needs a moment to confirm
      setTimeout(() => load().catch(() => {}), 2500);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }
</script>

<div class="page">
  <TopBar title="Push-Monitoring" back="/admin" />
  {#if data}
    <h2 class="section-title">Push eingeschaltet · {active} von {data.people.length}</h2>
    <div class="card">
      {#each data.people as p (p.id)}
        <div class="list-item" class:none={p.devices.length === 0}>
          <Avatar person={p} size={36} />
          <span class="grow">
            <span class="title">{displayName(p)}</span>
            {#each p.devices as d, i (i)}
              <span class="sub">{d.label}</span>
            {:else}
              <span class="sub">Kein Gerät</span>
            {/each}
          </span>
          {#if p.devices.length > 0}
            <button class="btn btn-text" onclick={() => test(p)}>Test</button>
          {/if}
        </div>
      {/each}
    </div>

    <h2 class="section-title">Letzte Mitteilungen</h2>
    <div class="card">
      <SwitchRow label="Nur fehlgeschlagene" bind:checked={onlyFailed} />
      {#each log as l, i (i)}
        <div class="list-item">
          <span class="grow">
            <span class="title">{displayName(l)} · {TYPES[l.type] ?? l.type}</span>
            <span class="sub">{formatDateTime(l.at)} · {l.device ?? ''}</span>
            {#if l.error}<span class="error-text small">{l.error}</span>{/if}
          </span>
          <span
            class="badge"
            class:yes={l.status === 'delivered'}
            class:urgent={l.status === 'failed'}
          >
            {STATUS[l.status]}
          </span>
        </div>
      {:else}
        <p class="empty">Noch keine.</p>
      {/each}
    </div>
    <p class="hint content">
      «Gesendet»: Der Push-Dienst oder Mailserver hat die Mitteilung angenommen. «Zugestellt»: Das
      Gerät hat sie angezeigt. Den Inhalt von Mitteilungen siehst du hier nicht.
    </p>
  {/if}
</div>

<style>
  .none {
    opacity: 0.6;
  }

  .small {
    font-size: 0.875rem;
  }

  .card > :global(.switch-row) {
    border-bottom: 1px solid var(--border);
  }
</style>
