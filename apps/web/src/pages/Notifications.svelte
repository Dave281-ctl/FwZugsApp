<script lang="ts">
  import PushSetup from '../components/PushSetup.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { disablePush, push } from '../lib/push.svelte';
  import { app } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { MessageScope, NotifySettings } from '../lib/types';

  let settings = $state<NotifySettings | null>(null);

  $effect(() => {
    api
      .get<NotifySettings>('/api/me/notifications')
      .then((s) => (settings = s))
      .catch((err: unknown) => showToast(errorMessage(err), 'error'));
  });

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }
  const save = () => run(() => api.put('/api/me/notifications', settings));

  const test = () =>
    run(async () => {
      const { devices } = await api.post<{ devices: number }>('/api/push/test');
      showToast(devices > 0 ? 'Test ist unterwegs' : 'Auf keinem Gerät ist Push eingeschaltet.');
    });

  const EVENTS = $derived<['invite' | 'changed' | 'reminder' | 'todo', string][]>([
    ['invite', 'Neue Termine'],
    ['changed', 'Geändert oder abgesagt'],
    ['reminder', 'Erinnerungen'],
    ...(app.config?.modules.todos ? [['todo', 'Neue ToDos für mich'] as ['todo', string]] : []),
  ]);
  const SCOPES: [MessageScope, string][] = [
    ['all', 'Alle'],
    ['mentions', 'An mich'],
    ['off', 'Aus'],
  ];
  const HOURS = [1, 2, 3, 4, 6, 12, 24, 48];
</script>

<div class="page">
  <TopBar title="Mitteilungen" back="/ich" />

  <h2 class="section-title">Push auf diesem Gerät</h2>
  <div class="card padded">
    <PushSetup />
    {#if push.status === 'on'}
      <div class="button-row">
        <button class="btn btn-outline" onclick={test}>Test senden</button>
        <button class="btn btn-text" onclick={() => run(disablePush)}>Ausschalten</button>
      </div>
    {/if}
  </div>

  {#if settings}
    <h2 class="section-title">Termine</h2>
    <div class="card">
      <div class="row head" aria-hidden="true"><span></span><span>Push</span><span>Mail</span></div>
      {#each EVENTS as [key, label] (key)}
        <div class="row">
          <span>{label}</span>
          <input
            type="checkbox"
            class="switch"
            aria-label="{label}: Push"
            bind:checked={settings.types[key].push}
            onchange={save}
          />
          <input
            type="checkbox"
            class="switch"
            aria-label="{label}: Mail"
            bind:checked={settings.types[key].mail}
            onchange={save}
          />
        </div>
      {/each}
    </div>

    {#if app.config?.modules.chat}
      <h2 class="section-title">Chat-Nachrichten</h2>
      <div class="card padded">
        {#each [['push', 'Push'], ['mail', 'Mail']] as const as [channel, label] (channel)}
          <div class="scope">
            <span>{label}</span>
            <div class="segmented" role="radiogroup" aria-label="Nachrichten per {label}">
              {#each SCOPES as [value, text] (value)}
                <button
                  role="radio"
                  aria-checked={settings.types.message[channel] === value}
                  class={{ active: settings.types.message[channel] === value }}
                  onclick={() => {
                    if (!settings) return;
                    settings.types.message[channel] = value;
                    save();
                  }}
                >
                  {text}
                </button>
              {/each}
            </div>
          </div>
        {/each}
        <p class="hint">
          «An mich»: wenn dich jemand erwähnt, und Einzelchats. Mails kommen erst, wenn du eine
          Nachricht 10 Minuten lang nicht gelesen hast. Der Text der Nachricht steht nicht darin.
        </p>
      </div>
    {/if}

    <h2 class="section-title">Wann erinnern?</h2>
    <div class="card">
      <div class="switch-row">
        <span class="grow">Am Vortag</span>
        {#if settings.reminders.dayBefore}
          <input
            type="time"
            class="input small"
            aria-label="Uhrzeit am Vortag"
            required
            value={settings.reminders.dayBefore}
            onchange={(e) => {
              if (!settings || !e.currentTarget.value) return;
              settings.reminders.dayBefore = e.currentTarget.value;
              save();
            }}
          />
        {/if}
        <input
          type="checkbox"
          class="switch"
          aria-label="Am Vortag erinnern"
          checked={settings.reminders.dayBefore !== null}
          onchange={(e) => {
            if (!settings) return;
            settings.reminders.dayBefore = e.currentTarget.checked ? '19:00' : null;
            save();
          }}
        />
      </div>
      <div class="switch-row">
        <span class="grow">Vor dem Beginn</span>
        {#if settings.reminders.hoursBefore}
          <select
            class="input small"
            aria-label="Stunden vorher"
            bind:value={settings.reminders.hoursBefore}
            onchange={save}
          >
            {#each HOURS as h (h)}<option value={h}>{h} Std.</option>{/each}
          </select>
        {/if}
        <input
          type="checkbox"
          class="switch"
          aria-label="Vor dem Beginn erinnern"
          checked={settings.reminders.hoursBefore !== null}
          onchange={(e) => {
            if (!settings) return;
            settings.reminders.hoursBefore = e.currentTarget.checked ? 2 : null;
            save();
          }}
        />
      </div>
    </div>
    <p class="hint content">
      Bei inoffiziellen Terminen wirst du nur erinnert, wenn du zugesagt hast.
    </p>
  {/if}
</div>

<style>
  .row {
    display: grid;
    grid-template-columns: 1fr 50px 50px;
    align-items: center;
    gap: 16px;
    min-height: 56px;
    padding: 8px 16px;
  }

  .row + .row {
    border-top: 1px solid var(--border);
  }

  .row.head {
    min-height: 0;
    padding-bottom: 4px;
    font-size: 0.8rem;
    text-align: center;
    color: var(--text-muted);
  }

  .scope + .scope {
    margin-top: 16px;
  }

  .scope .segmented {
    margin-top: 6px;
  }

  .scope + .hint {
    margin-top: 12px;
  }

  .small {
    width: auto;
    min-height: 40px;
    padding: 4px 8px;
  }
</style>
