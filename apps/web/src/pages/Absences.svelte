<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import SwitchRow from '../components/SwitchRow.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { formatDay, localToday } from '../lib/format';
  import { showToast } from '../lib/toast.svelte';
  import type { Absence, NotifySettings } from '../lib/types';

  let settings = $state<NotifySettings | null>(null);
  let list = $state<Absence[]>([]);
  let fromDay = $state('');
  let toDay = $state('');
  const today = localToday();

  const load = async () => (list = await api.get<Absence[]>('/api/me/absences'));

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  $effect(() => {
    run(async () => {
      [settings] = await Promise.all([api.get<NotifySettings>('/api/me/notifications'), load()]);
    });
  });

  const save = () => run(() => api.put('/api/me/notifications', settings));

  function setTime(key: 'from' | 'until', value: string) {
    if (!settings || !value) return;
    settings.quiet[key] = value;
    save();
  }

  const add = (e: Event) => {
    e.preventDefault();
    return run(async () => {
      await api.post('/api/me/absences', { fromDay, toDay: toDay || fromDay });
      fromDay = toDay = '';
      await load();
    });
  };

  const remove = (a: Absence) =>
    run(async () => {
      await api.del(`/api/me/absences/${a.id}`);
      await load();
    });
</script>

<div class="page">
  <TopBar title="Nachtruhe und Ferien" back="/ich" />

  {#if settings}
    <h2 class="section-title">Nachtruhe</h2>
    <div class="card">
      <SwitchRow
        label="Nachtruhe"
        hint="Mitteilungen kommen erst danach"
        bind:checked={settings.quiet.enabled}
        onchange={save}
      />
      {#if settings.quiet.enabled}
        <div class="two times">
          <label class="field">
            <span>Von</span>
            <input
              type="time"
              class="input"
              required
              value={settings.quiet.from}
              onchange={(e) => setTime('from', e.currentTarget.value)}
            />
          </label>
          <label class="field">
            <span>Bis</span>
            <input
              type="time"
              class="input"
              required
              value={settings.quiet.until}
              onchange={(e) => setTime('until', e.currentTarget.value)}
            />
          </label>
        </div>
      {/if}
    </div>

    <h2 class="section-title">Ferien</h2>
    <div class="card">
      {#each list as a (a.id)}
        <div class="list-item">
          <span class="leading">🏖</span>
          <span class="grow">
            <span class="title">
              {formatDay(a.fromDay, today)}{a.toDay === a.fromDay
                ? ''
                : ` – ${formatDay(a.toDay, today)}`}
            </span>
            {#if a.fromDay <= today}<span class="sub">läuft gerade</span>{/if}
          </span>
          <button class="icon-btn" aria-label="Ferien entfernen" onclick={() => remove(a)}>
            <Icon name="trash" size={20} />
          </button>
        </div>
      {/each}
      <form class={['add', { line: list.length > 0 }]} onsubmit={add}>
        <div class="two">
          <label class="field">
            <span>Erster Tag</span>
            <input type="date" class="input" required min={today} bind:value={fromDay} />
          </label>
          <label class="field">
            <span>Letzter Tag</span>
            <input type="date" class="input" min={fromDay || today} bind:value={toDay} />
          </label>
        </div>
        <button class="btn btn-outline" disabled={!fromDay}>Ferien eintragen</button>
      </form>
    </div>
    <p class="hint content">
      In den Ferien bekommst du keine Push-Mitteilungen und keine Mails. Danach kommt eine
      Zusammenfassung, falls noch etwas offen ist. Termine bleiben offen, du wirst nicht automatisch
      abgemeldet. Wer dir schreibt, sieht, dass du abwesend bist.
    </p>
  {/if}
</div>

<style>
  .times,
  .add {
    padding: 8px 16px 16px;
  }

  .add.line {
    border-top: 1px solid var(--border);
  }

  .add .btn {
    margin-top: 12px;
  }

  .two > .field {
    min-width: 0;
  }
</style>
