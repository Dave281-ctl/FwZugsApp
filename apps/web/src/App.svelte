<script lang="ts">
  interface Health {
    status: 'ok' | 'error';
    version: string;
    db: 'ok' | 'error';
  }

  let health = $state<Health | null>(null);
  let failed = $state(false);

  async function load() {
    try {
      const res = await fetch('/api/health');
      health = (await res.json()) as Health;
    } catch {
      failed = true;
    }
  }

  load();
</script>

<main>
  <div class="card">
    <img src="/favicon.svg" alt="" width="64" height="64" />
    <h1>FwZugsApp</h1>
    <p class="muted">Das Grundgerüst läuft. Die Funktionen folgen in den nächsten Meilensteinen.</p>

    {#if failed}
      <p class="status error">Server nicht erreichbar</p>
    {:else if health}
      <p class="status" class:error={health.status !== 'ok'}>
        Server {health.status === 'ok' ? 'bereit' : 'gestört'} · Datenbank {health.db === 'ok'
          ? 'verbunden'
          : 'nicht erreichbar'}
      </p>
      <p class="muted small">Version {health.version}</p>
    {:else}
      <p class="muted">Verbinde …</p>
    {/if}
  </div>
</main>

<style>
  main {
    display: grid;
    place-items: center;
    min-height: 100dvh;
    padding: 24px;
  }

  .card {
    width: 100%;
    max-width: 420px;
    padding: 32px 24px;
    border-radius: var(--radius);
    background: var(--surface);
    text-align: center;
  }

  h1 {
    margin: 16px 0 8px;
    font-size: 1.75rem;
  }

  .muted {
    color: var(--text-muted);
  }

  .small {
    font-size: 0.875rem;
  }

  .status {
    margin-top: 24px;
    font-weight: 600;
  }

  .status.error {
    color: var(--color-primary);
  }
</style>
