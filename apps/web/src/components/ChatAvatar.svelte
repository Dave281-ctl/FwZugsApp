<script lang="ts">
  import type { IconName } from '../lib/icons';
  import type { ChatType, PersonRef } from '../lib/types';
  import Avatar from './Avatar.svelte';
  import Icon from './Icon.svelte';

  let { chat, size = 48 }: { chat: { type: ChatType; person: PersonRef | null }; size?: number } =
    $props();

  const ICON: Record<ChatType, IconName> = {
    zug: 'people',
    kader: 'lock',
    group: 'people',
    direct: 'user',
    thread: 'calendar',
  };
</script>

{#if chat.person}
  <Avatar person={chat.person} {size} />
{:else}
  <span
    class="icon"
    class:fixed={chat.type === 'zug' || chat.type === 'kader'}
    style:width="{size}px"
    style:height="{size}px"
  >
    <Icon name={ICON[chat.type]} size={size * 0.5} />
  </span>
{/if}

<style>
  .icon {
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--surface-2);
    color: var(--text-muted);
  }

  .icon.fixed {
    background: var(--color-secondary);
    color: #fff;
  }
</style>
