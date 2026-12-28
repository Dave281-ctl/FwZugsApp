<script lang="ts">
  import { navigate, route } from '../lib/router.svelte';

  /** List and month belong to the same tab. */
  const VIEWS = [
    ['/termine', 'Meine Liste'],
    ['/kalender', 'Monat'],
  ] as const;
</script>

<div class="content">
  <div class="segmented" role="radiogroup" aria-label="Ansicht">
    {#each VIEWS as [path, label] (path)}
      <button
        role="radio"
        aria-checked={route.path === path}
        class={{ active: route.path === path }}
        onclick={() => navigate(path, { replace: true })}
      >
        {label}
      </button>
    {/each}
  </div>
</div>
