<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import SwitchRow from '../components/SwitchRow.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { app } from '../lib/state.svelte';
  import { api, errorMessage } from '../lib/api';
  import { showToast } from '../lib/toast.svelte';

  type Selection = 'none' | 'unofficial' | 'all';
  interface State {
    enabled: boolean;
    url: string | null;
    events: Selection;
    todos: boolean;
  }

  let ical = $state<State | null>(null);
  let error = $state('');

  const choices: [Selection, string][] = [
    ['none', 'Keine'],
    ['unofficial', 'Inoffizielle'],
    ['all', 'Alle'],
  ];

  $effect(() => {
    api
      .get<State>('/api/me/ical')
      .then((s) => (ical = s))
      .catch((err: unknown) => (error = errorMessage(err)));
  });

  async function run(action: () => Promise<State>) {
    try {
      ical = await action();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  const save = () =>
    run(() => api.put<State>('/api/me/ical', { events: ical?.events, todos: ical?.todos }));

  function choose(events: Selection) {
    if (!ical) return;
    ical.events = events;
    save();
  }

  function renew() {
    if (!confirm('Neuen Link erzeugen? Der alte Link funktioniert danach nicht mehr.')) return;
    run(() => api.post<State>('/api/me/ical/link'));
  }

  function disable() {
    if (!confirm('Kalender-Abo ausschalten? Der Link funktioniert danach nicht mehr.')) return;
    run(() => api.del<State>('/api/me/ical/link'));
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      showToast('Link kopiert');
    } catch {
      showToast('Kopieren nicht möglich. Bitte den Link von Hand markieren.', 'error');
    }
  }
</script>

<div class="page">
  <TopBar title="Kalender-Abo" back="/ich" />

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if ical}
    <p class="intro muted">
      Mit dem Abo erscheinen deine Termine auch im Kalender deines Natels. Änderungen kommen
      automatisch, je nach Kalender-App erst nach einigen Stunden.
    </p>

    <h2 class="section-title">Termine</h2>
    <div class="card padded">
      <div class="segmented" role="radiogroup" aria-label="Termine im Abo">
        {#each choices as [value, label] (value)}
          <button
            role="radio"
            aria-checked={ical.events === value}
            class={{ active: ical.events === value }}
            onclick={() => choose(value)}
          >
            {label}
          </button>
        {/each}
      </div>
      <p class="hint">
        Nur Termine mit Datum, zu denen du eingeladen bist und dich nicht abgemeldet hast.
      </p>
    </div>
    <div class="card below">
      {#if app.config?.modules.todos}<SwitchRow
          label="Meine ToDos"
          hint="Am Tag, an dem sie fällig sind"
          bind:checked={ical.todos}
          onchange={save}
        />{/if}
    </div>

    <h2 class="section-title">Dein Link</h2>
    <div class="card padded">
      {#if ical.url}
        {const url = $derived(ical.url)}
        <input
          class="input"
          readonly
          value={url}
          aria-label="Abo-Link"
          onfocus={(e) => e.currentTarget.select()}
        />
        <p class="hint">
          Der Link ist geheim: Wer ihn kennt, sieht deine Termine. Gib ihn nicht weiter.
        </p>
        <div class="button-row">
          <a class="btn btn-primary" href={url.replace(/^https?:/, 'webcal:')}>
            <Icon name="calendar" size={20} /> Abonnieren
          </a>
          <button class="btn btn-outline" onclick={() => copy(url)}>
            <Icon name="copy" size={20} /> Kopieren
          </button>
        </div>
        <p class="hint">
          Google Kalender: Link kopieren und am Computer unter «Weitere Kalender → Per URL»
          einfügen.
        </p>
        <div class="button-row">
          <button class="btn btn-text" onclick={renew}>Neuen Link erzeugen</button>
          <button class="btn btn-text" onclick={disable}>Ausschalten</button>
        </div>
      {:else}
        <button
          class="btn btn-primary btn-block"
          onclick={() => run(() => api.post<State>('/api/me/ical/link'))}
        >
          Link erzeugen
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .intro {
    margin: 8px 16px;
  }

  .hint {
    margin-top: 10px;
  }
</style>
