<script lang="ts">
  import { chats } from '../lib/chats.svelte';
  import type { IconName } from '../lib/icons';
  import { route } from '../lib/router.svelte';
  import { app } from '../lib/state.svelte';
  import Icon from './Icon.svelte';

  const tabs = $derived(
    [
      { href: '/termine', label: 'Termine', icon: 'list' as IconName, show: true },
      { href: '/kalender', label: 'Kalender', icon: 'calendar' as IconName, show: true },
      {
        href: '/todos',
        label: 'ToDos',
        icon: 'checklist' as IconName,
        show: app.config?.modules.todos,
      },
      { href: '/chats', label: 'Chats', icon: 'chat' as IconName, show: app.config?.modules.chat },
      { href: '/personen', label: 'Personen', icon: 'people' as IconName, show: true },
      { href: '/ich', label: 'Ich', icon: 'user' as IconName, show: true },
    ].filter((t) => t.show),
  );

  const unread = $derived(chats.list.reduce((n, c) => n + c.unread, 0));

  const isActive = (href: string) =>
    route.path === href ||
    route.path.startsWith(href + '/') ||
    (href === '/ich' && (route.path.startsWith('/admin') || route.path.startsWith('/einladen')));
</script>

<nav class="tabbar">
  {#each tabs as tab (tab.href)}
    <a
      href={tab.href}
      class={{ active: isActive(tab.href) }}
      aria-current={isActive(tab.href) ? 'page' : undefined}
    >
      <Icon name={tab.icon} />
      {#if tab.href === '/chats' && unread > 0}
        <span class="unread" aria-label="{unread} ungelesen">{unread > 99 ? '99+' : unread}</span>
      {/if}
      <span>{tab.label}</span>
    </a>
  {/each}
</nav>

<style>
  .tabbar {
    position: fixed;
    inset: auto 0 0;
    z-index: 20;
    display: flex;
    padding-bottom: env(safe-area-inset-bottom);
    background: var(--surface);
    border-top: 1px solid var(--border);
  }

  .unread {
    position: absolute;
    top: 3px;
    left: calc(50% + 6px);
    min-width: 19px;
    height: 19px;
    padding: 0 5px;
  }

  a {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    min-height: 56px;
    padding-top: 8px;
    font-size: 0.7rem;
    color: var(--text-muted);
    text-decoration: none;
  }

  a.active {
    color: var(--color-primary);
    font-weight: 600;
  }
</style>
