<script lang="ts">
  import { app, displayName } from '../lib/state.svelte';
  import type { Message } from '../lib/types';
  import Avatar from './Avatar.svelte';
  import Sheet from './Sheet.svelte';

  let {
    message,
    onreact,
    onclose,
  }: { message: Message; onreact: (emoji: string | null) => void; onclose: () => void } = $props();

  const mine = $derived(message.reactions.find((r) => r.person.id === app.me?.id)?.emoji);
  const counts = $derived.by(() => {
    const result: { emoji: string; count: number }[] = [];
    for (const { emoji } of message.reactions) {
      const entry = result.find((r) => r.emoji === emoji);
      if (entry) entry.count += 1;
      else result.push({ emoji, count: 1 });
    }
    return result.sort((a, b) => b.count - a.count);
  });
  const sorted = $derived(
    [...message.reactions].sort(
      (a, b) => Number(b.person.id === app.me?.id) - Number(a.person.id === app.me?.id),
    ),
  );
</script>

<Sheet title="Reaktionen" {onclose}>
  <div class="counts">
    <span class="all">Alle {message.reactions.length}</span>
    {#each counts as c (c.emoji)}
      <button
        class={{ mine: c.emoji === mine }}
        aria-pressed={c.emoji === mine}
        aria-label="{c.emoji}, {c.count} Mal{c.emoji === mine ? ', deine Reaktion' : ''}"
        onclick={() => onreact(c.emoji === mine ? null : c.emoji)}
      >
        {c.emoji}
        {c.count}
      </button>
    {/each}
  </div>
  {#each sorted as r (r.person.id)}
    {const own = $derived(r.person.id === app.me?.id)}
    <svelte:element
      this={own ? 'button' : 'div'}
      class="list-item"
      role={own ? 'button' : undefined}
      onclick={own ? () => onreact(null) : undefined}
    >
      <Avatar person={r.person} size={36} />
      <span class="grow">
        <span class="title">{own ? 'Du' : displayName(r.person)}</span>
        {#if own}<span class="sub">Antippen zum Entfernen</span>{/if}
      </span>
      <span class="emoji">{r.emoji}</span>
    </svelte:element>
  {/each}
</Sheet>

<style>
  .counts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 0 16px 8px;
  }

  .all {
    font-weight: 600;
  }

  .counts button {
    min-height: 44px;
    padding: 0 14px;
    border: 1.5px solid transparent;
    border-radius: 999px;
    background: var(--surface-2);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .counts .mine {
    border-color: var(--text);
    font-weight: 600;
  }

  .emoji {
    font-size: 1.5rem;
  }
</style>
