<script lang="ts">
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { showToast } from '../../lib/toast.svelte';
  import type { Group } from '../../lib/types';

  interface Matrix {
    permissions: { key: string; label: string }[];
    kader: string[];
    mannschaft: string[];
  }

  let matrix = $state<Matrix | null>(null);
  let group = $state<Group>('kader');

  $effect(() => {
    api.get<Matrix>('/api/admin/permissions').then((m) => (matrix = m));
  });

  async function toggle(key: string) {
    if (!matrix) return;
    const list = matrix[group];
    matrix[group] = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
    try {
      await api.put('/api/admin/permissions', {
        kader: matrix.kader,
        mannschaft: matrix.mannschaft,
      });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }
</script>

<div class="page">
  <TopBar title="Rechte der Gruppen" back="/admin" />
  <div class="content">
    <div class="segmented">
      <button class={{ active: group === 'kader' }} onclick={() => (group = 'kader')}>Kader</button>
      <button class={{ active: group === 'mannschaft' }} onclick={() => (group = 'mannschaft')}>
        Mannschaft
      </button>
    </div>
  </div>

  {#if matrix}
    <div class="card">
      {#each matrix.permissions as p (p.key)}
        <label class="switch-row">
          <span>{p.label}</span>
          <input
            type="checkbox"
            class="switch"
            checked={matrix[group].includes(p.key)}
            onchange={() => toggle(p.key)}
          />
        </label>
      {/each}
    </div>
  {/if}
  <p class="hint content">
    Änderungen gelten sofort. Admins haben immer alle Rechte. Einzelnen Personen gibst du
    zusätzliche Rechte unter Benutzer.
  </p>
</div>
