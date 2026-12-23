<script lang="ts">
  import { app, displayName } from '../lib/state.svelte';
  import type { Message } from '../lib/types';
  import Avatar from './Avatar.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  let {
    poll,
    own,
    onvote,
    onclosepoll,
  }: {
    poll: NonNullable<Message['poll']>;
    own: boolean;
    onvote: (options: number[]) => void;
    onclosepoll: () => void;
  } = $props();

  let details = $state(false);

  const mine = $derived(
    poll.options.flatMap((o, i) => (o.voters.some((v) => v.id === app.me?.id) ? [i] : [])),
  );
  const most = $derived(Math.max(1, ...poll.options.map((o) => o.voters.length)));
  const voters = $derived(new Set(poll.options.flatMap((o) => o.voters.map((v) => v.id))).size);

  function toggle(i: number) {
    if (mine.includes(i)) onvote(mine.filter((x) => x !== i));
    else onvote(poll.multiple ? [...mine, i] : [i]);
  }
</script>

<div class="poll">
  <p class="hint">
    {poll.closed
      ? 'Umfrage beendet'
      : poll.multiple
        ? 'Mehrere Antworten möglich'
        : 'Eine Antwort wählen'}
  </p>
  {#each poll.options as o, i (i)}
    <button
      class="option"
      disabled={poll.closed}
      role={poll.multiple ? 'checkbox' : 'radio'}
      aria-checked={mine.includes(i)}
      onclick={() => toggle(i)}
    >
      <span class={['mark', { on: mine.includes(i) }]}>
        {#if mine.includes(i)}<Icon name="check" size={14} />{/if}
      </span>
      <span class="label">{o.text}</span>
      <span class="count">{o.voters.length}</span>
      <span class="track"><span style:width="{(100 * o.voters.length) / most}%"></span></span>
    </button>
  {/each}
  <div class="foot">
    <button class="btn btn-text" onclick={() => (details = true)}>
      {voters}
      {voters === 1 ? 'Stimme' : 'Stimmen'} ansehen
    </button>
    {#if own && !poll.closed}
      <button class="btn btn-text" onclick={onclosepoll}>Beenden</button>
    {/if}
  </div>
</div>

{#if details}
  <Sheet title="Wer hat wie gestimmt?" onclose={() => (details = false)}>
    {#each poll.options as o, i (i)}
      <h3 class="section-title">{o.text} · {o.voters.length}</h3>
      {#each o.voters as v (v.id)}
        <div class="list-item">
          <Avatar person={v} size={32} />
          <span class="title">{displayName(v)}</span>
        </div>
      {/each}
    {/each}
  </Sheet>
{/if}

<style>
  .poll {
    min-width: min(250px, 60vw);
  }

  .option {
    display: grid;
    grid-template-columns: 24px 1fr auto;
    align-items: center;
    gap: 4px 8px;
    width: 100%;
    min-height: 48px;
    padding: 6px 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .option:disabled {
    cursor: default;
  }

  .mark {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border: 2px solid var(--text-muted);
    border-radius: 50%;
  }

  .mark.on {
    border-color: var(--ok);
    background: var(--ok);
    color: #fff;
  }

  .label {
    overflow-wrap: anywhere;
  }

  .count {
    font-size: 0.875rem;
    color: var(--text-muted);
  }

  .track {
    grid-column: 2 / -1;
    height: 6px;
    border-radius: 3px;
    background: var(--border);
    overflow: hidden;
  }

  .track span {
    display: block;
    height: 100%;
    border-radius: 3px;
    background: var(--ok);
    transition: width 0.2s;
  }

  .foot {
    display: flex;
    justify-content: space-between;
  }
</style>
