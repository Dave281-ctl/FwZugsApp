<script lang="ts">
  import type { Snippet } from 'svelte';
  import { goBack } from '../lib/router.svelte';
  import { app } from '../lib/state.svelte';
  import Avatar from './Avatar.svelte';
  import Icon from './Icon.svelte';

  let { title, back, actions }: { title: string; back?: string; actions?: Snippet } = $props();
</script>

<header class="topbar">
  {#if back}
    <button class="icon-btn" aria-label="Zurück" onclick={() => goBack(back)}>
      <Icon name="back" />
    </button>
  {/if}
  <h1>{title}</h1>
  <div class="actions">
    {@render actions?.()}
    {#if !back && app.me}
      <a class="icon-btn" href="/ich" aria-label="Ich: Profil und Einstellungen">
        <Avatar person={app.me} size={32} />
      </a>
    {/if}
  </div>
</header>

<style>
  .topbar {
    position: sticky;
    top: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 56px;
    padding: env(safe-area-inset-top) 8px 0 16px;
    background: color-mix(in srgb, var(--bg) 88%, transparent);
    backdrop-filter: blur(12px);
  }

  .topbar:has(.icon-btn:first-child) {
    padding-left: 4px;
  }

  h1 {
    flex: 1;
    margin: 0;
    font-size: 1.25rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .actions {
    display: flex;
    gap: 4px;
  }

  .actions a {
    text-decoration: none;
  }
</style>
