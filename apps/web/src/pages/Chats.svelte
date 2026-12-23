<script lang="ts">
  import ChatAvatar from '../components/ChatAvatar.svelte';
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { errorMessage } from '../lib/api';
  import { chats, loadChats, preview } from '../lib/chats.svelte';
  import { formatDayShort, formatWhenShort } from '../lib/format';

  let error = $state('');

  $effect(() => {
    loadChats().catch((err: unknown) => (error = errorMessage(err)));
  });
</script>

<div class="page">
  <TopBar title="Chats">
    {#snippet actions()}
      <a class="icon-btn" href="/suche" aria-label="Suchen"><Icon name="search" /></a>
      <a class="icon-btn" href="/chats/neu" aria-label="Neuer Chat"><Icon name="plus" /></a>
    {/snippet}
  </TopBar>

  {#if error && !chats.loaded}
    <p class="empty error-text">{error}</p>
  {:else if chats.loaded}
    <div class="card">
      {#each chats.list as c (c.id)}
        <a class="list-item" href="/chats/{c.id}">
          <ChatAvatar chat={c} />
          <span class="grow">
            <span class="top">
              <span class={['title', { bold: c.unread > 0 }]}>
                {c.title}
                {#if c.date}<span class="muted">{formatDayShort(c.date)}</span>{/if}
              </span>
              {#if c.last}<span class="time">{formatWhenShort(c.last.at)}</span>{/if}
            </span>
            <span class="top">
              <span class="sub last">
                {#if c.last?.thread}💬 {c.last.thread} ·{/if}
                {preview(c.last)}
              </span>
              {#if c.mentioned}<span class="unread" title="Du wurdest erwähnt">@</span>{/if}
              {#if c.unread > 0}
                <span class="unread" aria-label="{c.unread} ungelesen">{c.unread}</span>
              {/if}
            </span>
          </span>
        </a>
      {/each}
    </div>
  {/if}
</div>

<style>
  .top {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 23px;
  }

  .title,
  .last {
    flex: 1;
    min-width: 0;
  }

  .bold {
    font-weight: 700;
  }

  .time {
    font-size: 0.78rem;
    color: var(--text-muted);
  }
</style>
