<script lang="ts">
  import Icon from '../../components/Icon.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { formatSize } from '../../lib/files';
  import { formatDateTime } from '../../lib/format';
  import { showToast } from '../../lib/toast.svelte';
  import type { StorageInfo, SystemInfo, UpdateRule } from '../../lib/types';

  let info = $state<SystemInfo | null>(null);
  let storage = $state<StorageInfo | null>(null);
  let error = $state('');
  let busy = $state(false);
  let allBackups = $state(false);
  let keepDays = $state(30);
  /** Wanted version, from the tap until the app has restarted. */
  let installing = $state<string | null>(null);

  const RULES: [UpdateRule, string, string][] = [
    ['off', 'Keine', 'Du installierst jede Version selbst.'],
    ['patch', 'Nur kleine', 'Korrekturen, z.B. 0.1.2 → 0.1.3'],
    ['minor', 'Auch neue Funktionen', 'z.B. 0.1.3 → 0.2.0'],
    ['all', 'Alle', 'Auch grosse Umstellungen, z.B. 0.9.0 → 1.0.0'],
  ];

  async function load() {
    const next = await api.get<SystemInfo>('/api/admin/system');
    // The new version brings a new web app
    if (info && info.version !== next.version) location.reload();
    if (!info || info.backups.keepDays !== next.backups.keepDays) keepDays = next.backups.keepDays;
    info = next;
    installing = next.updates.installing;
  }

  const loadStorage = async () => (storage = await api.get<StorageInfo>('/api/admin/storage'));

  $effect(() => {
    load().catch((err: unknown) => (error = errorMessage(err)));
    loadStorage().catch(() => {});
    // While the app restarts the requests fail: that is expected
    const timer = setInterval(() => load().catch(() => {}), 10_000);
    return () => clearInterval(timer);
  });

  async function run(action: () => Promise<unknown>, done?: string) {
    busy = true;
    try {
      await action();
      await load();
      if (done) showToast(done);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }

  function install(version: string) {
    const question = `Version ${version} jetzt installieren?\n\nDie App ist dabei etwa eine Minute nicht erreichbar. Vorher wird ein Backup erstellt.`;
    if (confirm(question)) run(() => api.post('/api/admin/updates/install', { version }));
  }

  const backup = () =>
    run(async () => {
      await api.post('/api/admin/backups', {});
      await loadStorage();
    }, 'Backup erstellt');

  function saveKeepDays(e: Event) {
    e.preventDefault();
    run(() => api.put('/api/admin/settings/backup', { keepDays }), 'Gespeichert');
  }

  const sizes = $derived<[string, number][]>(
    storage
      ? [
          ['Datenbank', storage.database],
          ['Fotos und Dateien im Chat', storage.chat],
          ['Dokumente der Termine', storage.documents],
          ['Profilbilder und Logo', storage.other],
          ['Backups', storage.backups],
        ]
      : [],
  );
</script>

<div class="page">
  <TopBar title="System" back="/admin" />

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if info}
    {const u = $derived(info.updates)}
    <h2 class="section-title">Version</h2>
    <div class="card">
      <div class="list-item">
        <span class="grow">
          <span class="title">{info.version}</span>
          <span class="sub">
            {#if installing}
              Version {installing} wird installiert …
            {:else if u.newest}
              Neu verfügbar: {u.newest}
            {:else if u.checkedAt && !u.error}
              Aktuell · geprüft {formatDateTime(u.checkedAt)}
            {:else}
              Installierte Version
            {/if}
          </span>
        </span>
      </div>
    </div>
    {#if u.error}
      <p class="hint content error-text">Neue Versionen lassen sich nicht abfragen: {u.error}</p>
    {/if}
    {#if !installing}
      <div class="button-row content">
        {#if u.installable && u.newest}
          <button class="btn btn-primary" disabled={busy} onclick={() => install(u.newest!)}>
            {u.newest} installieren
          </button>
        {/if}
        <button
          class="btn btn-outline"
          disabled={busy}
          onclick={() =>
            run(
              () => api.post('/api/admin/updates/check', {}),
              u.active ? 'Geprüft, der Updater sucht noch eine halbe Minute weiter' : 'Geprüft',
            )}
        >
          Nach Updates suchen
        </button>
      </div>
      {#if u.notes}
        <p class="hint content">
          <a href={u.notes} target="_blank" rel="noopener noreferrer">Was ist neu in {u.newest}?</a>
        </p>
      {/if}
      {#if u.newest && !u.installable && u.active}
        <p class="hint content">
          Das Paket von {u.newest} wird gerade gebaut. Der Updater findet es in wenigen Minuten.
        </p>
      {:else if !u.active}
        <p class="hint content">
          {#if u.newest}
            Von Hand installieren: in der <code>.env</code> <code>APP_VERSION={u.newest}</code> setzen
            und das Projekt im Container Manager neu erstellen.
          {/if}
          {#if u.configured}
            Der Updater meldet sich nicht. Kurz nach dem Start ist das normal, sonst hilft das
            Protokoll des Containers «fwzugsapp-updater».
          {:else}
            Automatisch und mit einem Tippen geht es mit dem Updater. Wie du ihn einschaltest, steht
            in der
            <a
              href="https://github.com/Dave281-ctl/FwZugsApp/blob/main/docs/BETRIEB.md#updates"
              target="_blank"
              rel="noopener noreferrer"
            >
              Betriebsanleitung
            </a>.
          {/if}
        </p>
      {/if}
    {/if}

    {#if u.configured}
      <h2 class="section-title">Nachts automatisch installieren</h2>
      <div class="card">
        {#each RULES as [value, label, hint] (value)}
          <label class="list-item">
            <span class="grow">
              <span class="title">{label}</span><span class="sub">{hint}</span>
            </span>
            <input
              type="radio"
              name="rule"
              {value}
              checked={u.rule === value}
              onchange={() =>
                run(() => api.put('/api/admin/settings/updates', { rule: value }), 'Gespeichert')}
            />
          </label>
        {/each}
      </div>
      <p class="hint content">
        {#if u.next}Nächste Nacht: Version {u.next}.{/if}
        Vor jedem Update wird ein Backup erstellt. Startet die neue Version nicht, kommt die alte samt
        Daten zurück, und du erhältst eine Mail.
      </p>
    {/if}

    {#if u.history.length > 0}
      <h2 class="section-title">Verlauf</h2>
      <div class="card">
        {#each u.history as h (h.id)}
          <div class="list-item">
            <span class={['leading', { failed: !h.ok }]}>
              <Icon name={h.ok ? 'check' : 'close'} />
            </span>
            <span class="grow">
              <span class="title">{h.from} → {h.to}{h.ok ? '' : ' misslungen'}</span>
              <span class="sub">{formatDateTime(h.at)}</span>
              {#if h.error}<span class="sub wrap">{h.error}</span>{/if}
            </span>
          </div>
        {/each}
      </div>
    {/if}

    <h2 class="section-title">Backups der Datenbank</h2>
    {#if info.backups.enabled}
      <div class="card">
        {#each allBackups ? info.backups.list : info.backups.list.slice(0, 5) as b (b.file)}
          <div class="list-item">
            <span class="grow">
              <span class="title">{formatDateTime(b.at)}</span>
              <span class="sub">{b.kind} · {formatSize(b.size)}</span>
            </span>
          </div>
        {:else}
          <p class="empty">Noch kein Backup.</p>
        {/each}
        {#if !allBackups && info.backups.list.length > 5}
          <button class="list-item" onclick={() => (allBackups = true)}>
            <span class="title">Alle {info.backups.list.length} anzeigen</span>
          </button>
        {/if}
      </div>
      <div class="button-row content">
        <button class="btn btn-outline" disabled={busy} onclick={backup}>
          Jetzt ein Backup erstellen
        </button>
      </div>
      <form class="content keep" onsubmit={saveKeepDays}>
        <label class="field">
          <span>Aufbewahren (Tage)</span>
          <input
            class="input"
            type="number"
            inputmode="numeric"
            min="1"
            max="3650"
            required
            bind:value={keepDays}
          />
        </label>
        <button class="btn btn-outline" disabled={busy || keepDays === info.backups.keepDays}>
          Speichern
        </button>
      </form>
      <p class="hint content">
        Täglich um 02:30, im Ordner «backups». Fotos und Dateien sind nicht dabei: Sichere darum den
        ganzen Ordner der App, z.B. mit Hyper Backup. Die Backups enthalten auch private Chats und
        lassen sich deshalb hier nicht herunterladen.
      </p>
    {:else}
      <p class="hint content">Es ist kein Ordner für Backups eingerichtet (BACKUP_DIR).</p>
    {/if}

    <h2 class="section-title">Speicher</h2>
    <div class="card">
      {#each sizes as [label, size] (label)}
        <div class="list-item size"><span class="grow">{label}</span><b>{formatSize(size)}</b></div>
      {:else}
        <p class="empty">Wird gezählt …</p>
      {/each}
      {#if storage && storage.free !== null}
        <div class="list-item size">
          <span class="grow muted">Frei auf dem NAS</span><b>{formatSize(storage.free)}</b>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  input[type='radio'] {
    flex: none;
    width: 22px;
    height: 22px;
    accent-color: var(--ok);
  }

  .failed {
    color: var(--danger);
  }

  .wrap {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .size {
    min-height: 44px;
  }

  .button-row {
    margin-top: 12px;
  }

  .keep {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    margin-top: 16px;
  }

  .keep .field {
    width: 160px;
    margin: 0;
  }
</style>
