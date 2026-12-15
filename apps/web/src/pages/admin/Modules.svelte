<script lang="ts">
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { loadConfig } from '../../lib/state.svelte';
  import { showToast } from '../../lib/toast.svelte';
  import type { Modules, Theme } from '../../lib/types';

  let modules = $state<Modules | null>(null);
  let theme = $state<Theme>('dark');

  $effect(() => {
    api
      .get<{ modules: Modules; userDefaults: { theme: Theme } }>('/api/admin/settings')
      .then((s) => {
        modules = s.modules;
        theme = s.userDefaults.theme;
      });
  });

  const labels: [keyof Modules, string, string][] = [
    ['chat', 'Chat', 'Zug-Chat, Kader-Chat, Gruppen und Threads'],
    ['documents', 'Dokumente in Terminen', 'Kader-Dokument und Mannschafts-PDF'],
    ['attendance', 'Präsenzliste', ''],
    ['todos', 'ToDos', ''],
  ];

  async function saveModules() {
    try {
      await api.put('/api/admin/settings/modules', modules);
      await loadConfig();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function saveTheme(value: Theme) {
    theme = value;
    await api.put('/api/admin/settings/user-defaults', { theme });
  }
</script>

<div class="page">
  <TopBar title="Module und Standards" back="/admin" />

  {#if modules}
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
    </p>

    <h2 class="section-title">Standard für neue Benutzer</h2>
    <div class="card padded">
      <span class="muted">Darstellung</span>
      <div class="segmented">
        {#each [['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'Wie System']] as [value, label] (value)}
          <button class:active={theme === value} onclick={() => saveTheme(value as Theme)}>
            {label}
          </button>
        {/each}
      </div>
    </div>
  {/if}
</div>
