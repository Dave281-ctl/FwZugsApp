<script lang="ts">
  import ListSettingsCard from '../../components/ListSettingsCard.svelte';
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { loadConfig } from '../../lib/state.svelte';
  import { showToast } from '../../lib/toast.svelte';
  import type { ListSettings, Modules, Theme } from '../../lib/types';

  let modules = $state<Modules | null>(null);
  let defaults = $state<{ theme: Theme; list: ListSettings } | null>(null);

  $effect(() => {
    api
      .get<{ modules: Modules; userDefaults: { theme: Theme; list: ListSettings } }>(
        '/api/admin/settings',
      )
      .then((s) => {
        modules = s.modules;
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
    ['chat', 'Chat', 'Zug-Chat, Kader-Chat, Gruppen und Threads'],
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

  {#if modules && defaults}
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

    <h2 class="section-title">Standard für neue Benutzer</h2>
    <div class="card padded">
      <span class="muted">Darstellung</span>
      <div class="segmented">
        {#each [['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'Wie System']] as [value, label] (value)}
          <button class:active={defaults.theme === value} onclick={() => setTheme(value as Theme)}>
            {label}
          </button>
        {/each}
      </div>
    </div>
    <h2 class="section-title">Terminliste für neue Benutzer</h2>
    <ListSettingsCard bind:list={defaults.list} onchange={saveDefaults} />
  {/if}
</div>
