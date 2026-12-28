<script lang="ts">
  import ListSettingsCard from '../../components/ListSettingsCard.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { loadConfig } from '../../lib/state.svelte';
  import { showToast } from '../../lib/toast.svelte';
  import SwitchRow from '../../components/SwitchRow.svelte';
  import type { ContactButtons, ListSettings, Modules, Theme } from '../../lib/types';

  let modules = $state<Modules | null>(null);
  let contact = $state<ContactButtons | null>(null);
  let defaults = $state<{ theme: Theme; list: ListSettings } | null>(null);
  let birthdayDays = $state(365);

  const AHEAD: [number, string][] = [
    [14, '2 Wochen'],
    [31, '1 Monat'],
    [92, '3 Monate'],
    [365, '1 Jahr'],
  ];

  async function setAhead(days: number) {
    const before = birthdayDays;
    birthdayDays = days;
    try {
      await api.put('/api/admin/settings/birthdays', { days });
    } catch (err) {
      birthdayDays = before;
      showToast(errorMessage(err), 'error');
    }
  }

  $effect(() => {
    api
      .get<{
        modules: Modules;
        contact: ContactButtons;
        userDefaults: { theme: Theme; list: ListSettings };
        birthdays: { days: number };
      }>('/api/admin/settings')
      .then((s) => {
        birthdayDays = s.birthdays.days;
        modules = s.modules;
        contact = s.contact;
        defaults = s.userDefaults;
      });
  });

  let privateChats = $state<{ groups: number; direct: number } | null>(null);
  $effect(() => {
    api
      .get<{ groups: number; direct: number }>('/api/admin/chat-stats')
      .then((s) => (privateChats = s))
      .catch(() => {});
  });

  const labels: [keyof Modules, string, string][] = [
    ['chat', 'Chat', 'Zug-Chat, Kader-Chat, Gruppen und Diskussionen zu Terminen'],
    ['documents', 'Dokumente in Terminen', 'Kader-Dokument und Mannschafts-PDF'],
    ['attendance', 'Präsenzliste', 'Abhaken, wer an der Übung ist'],
    ['todos', 'ToDos', 'Aufgaben zu Terminen verteilen'],
  ];

  async function saveModules() {
    try {
      await api.put('/api/admin/settings/modules', modules);
      await loadConfig();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function saveContact() {
    try {
      await api.put('/api/admin/settings/contact', contact);
      await loadConfig();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function saveDefaults() {
    try {
      await api.put('/api/admin/settings/user-defaults', defaults);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  function setTheme(value: Theme) {
    if (!defaults) return;
    defaults.theme = value;
    saveDefaults();
  }
</script>

<div class="page">
  <TopBar title="Module und Standards" back="/admin" />

  {#if modules && contact && defaults}
    <h2 class="section-title">Module</h2>
    <div class="card">
      {#each labels as [key, label, hint] (key)}
        <label class="switch-row">
          <span class="grow">
            <span>{label}</span>{#if hint}<span class="sub">{hint}</span>{/if}
          </span>
          <input
            type="checkbox"
            class="switch"
            bind:checked={modules[key]}
            onchange={saveModules}
          />
        </label>
      {/each}
    </div>
    <p class="hint content">
      Ein ausgeschaltetes Modul verschwindet aus der App. Die Daten bleiben erhalten.
      {#if privateChats}
        Zurzeit gibt es {privateChats.groups} Gruppen und {privateChats.direct} Einzelchats. Ihren Inhalt
        sehen nur die Mitglieder.
      {/if}
    </p>

    <h2 class="section-title">Buttons bei den Kontaktinfos</h2>
    <div class="card">
      <SwitchRow label="Anrufen" bind:checked={contact.call} onchange={saveContact} />
      <SwitchRow label="SMS" bind:checked={contact.sms} onchange={saveContact} />
      <SwitchRow
        label="Direktnachricht"
        hint="Öffnet den Einzelchat"
        bind:checked={contact.direct}
        onchange={saveContact}
      />
      <SwitchRow
        label="Im Zug-Chat erwähnen"
        hint="Öffnet den Zug-Chat mit @Name"
        bind:checked={contact.mention}
        onchange={saveContact}
      />
    </div>
    <p class="hint content">Gilt für alle. Die letzten zwei brauchen das Modul Chat.</p>

    <h2 class="section-title">Geburtstage in der Terminliste</h2>
    <div class="card padded">
      <span class="muted">So weit im Voraus</span>
      <div class="segmented">
        {#each AHEAD as [days, label] (days)}
          <button class={{ active: birthdayDays === days }} onclick={() => setAhead(days)}>
            {label}
          </button>
        {/each}
      </div>
    </div>
    <p class="hint content">
      Sehen nur Personen mit dem Recht «Geburtstage sehen» (standardmässig das Kader). Jede Person
      kann sie unter «Darstellung Terminliste» ausblenden.
    </p>

    <h2 class="section-title">Standard für neue Benutzer</h2>
    <div class="card padded">
      <span class="muted">Darstellung</span>
      <div class="segmented">
        {#each [['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'Wie System']] as [value, label] (value)}
          <button
            class={{ active: defaults.theme === value }}
            onclick={() => setTheme(value as Theme)}
          >
            {label}
          </button>
        {/each}
      </div>
    </div>
    <h2 class="section-title">Terminliste für neue Benutzer</h2>
    <ListSettingsCard bind:list={defaults.list} onchange={saveDefaults} />
  {/if}
</div>
