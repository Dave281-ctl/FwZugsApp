<script lang="ts">
  import { describe } from '../lib/chats.svelte';
  import { attachmentUrl, formatSize } from '../lib/files';
  import { formatTime } from '../lib/format';
  import { parts } from '../lib/richText';
  import { app, displayName } from '../lib/state.svelte';
  import type { Attachment, Message } from '../lib/types';
  import Avatar from './Avatar.svelte';
  import EventLink from './EventLink.svelte';
  import Icon from './Icon.svelte';
  import Poll from './Poll.svelte';

  let {
    message: m,
    first,
    named,
    highlighted = false,
    readByAll,
    onmenu,
    onreactions,
    onquote,
    onphoto,
    onvote,
    onclosepoll,
  }: {
    message: Message;
    /** First of several messages in a row by the same person. */
    first: boolean;
    /** Show who wrote it (not in direct chats). */
    named: boolean;
    highlighted?: boolean;
    /** Own messages: everyone has read it. */
    readByAll: boolean;
    onmenu: () => void;
    onreactions: () => void;
    onquote: () => void;
    onphoto: (photo: Attachment) => void;
    onvote: (options: number[]) => void;
    onclosepoll: () => void;
  } = $props();

  const own = $derived(m.author?.id === app.me?.id);
  const photos = $derived(m.attachments.filter((a) => a.isImage));
  const files = $derived(m.attachments.filter((a) => !a.isImage));
  const text = $derived(
    parts(
      m.text,
      m.mentions.map((p) => displayName(p)),
    ),
  );
  /** Space is reserved before the photo has loaded, so the list does not jump. */
  const shownWidth = (p: Attachment) =>
    Math.round(Math.min(p.width ?? 260, (320 * (p.width ?? 1)) / (p.height ?? 1)));
  const emojis = $derived([...new Set(m.reactions.map((r) => r.emoji))].slice(0, 4).join(''));

  // Long press opens the menu, like in WhatsApp. On the desktop: right click.
  const HOLD_MS = 450;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let origin = { x: 0, y: 0 };
  let held = false;

  function down(e: PointerEvent) {
    held = false;
    if (m.deleted || e.pointerType === 'mouse') return;
    origin = { x: e.clientX, y: e.clientY };
    clearTimeout(timer);
    timer = setTimeout(() => {
      held = true;
      swallowClick();
      navigator.vibrate?.(10);
      onmenu();
    }, HOLD_MS);
  }

  function move(e: PointerEvent) {
    if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 10) clearTimeout(timer);
  }

  const cancel = () => clearTimeout(timer);

  /**
   * Lifting the finger after a long press is a click too. It would hit whatever is there
   * by then: a link, or an emoji of the menu that has just opened.
   */
  function swallowClick() {
    const stop = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const end = () => setTimeout(() => window.removeEventListener('click', stop, true), 100);
    window.addEventListener('click', stop, true);
    window.addEventListener('pointerup', end, { once: true });
    window.addEventListener('pointercancel', end, { once: true });
  }

  function menu(e: MouseEvent) {
    if (m.deleted) return;
    e.preventDefault();
    if (!held) onmenu();
  }
</script>

<div class="line" class:own class:first id="m-{m.id}">
  {#if named && !own}
    <span class="who">
      {#if first && m.author}<Avatar person={m.author} size={30} />{/if}
    </span>
  {/if}
  <div class="column">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="bubble"
      class:highlighted
      class:deleted={m.deleted}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={cancel}
      onpointercancel={cancel}
      oncontextmenu={menu}
    >
      {#if named && !own && first}
        <span class="name">{m.author ? displayName(m.author) : 'Unbekannt'}</span>
      {/if}
      {#if m.deleted}
        <span class="text">Nachricht gelöscht</span>
      {:else}
        {#if m.replyTo}
          <button class="quote" disabled={m.replyTo.hidden} onclick={onquote}>
            <span class="quote-name">
              {m.replyTo.author
                ? m.replyTo.author.id === app.me?.id
                  ? 'Du'
                  : displayName(m.replyTo.author)
                : 'Zitat'}
            </span>
            <span class="quote-text">
              {m.replyTo.hidden ? 'Ältere Nachricht' : describe(m.replyTo)}
            </span>
          </button>
        {/if}
        {#if photos.length > 0}
          <div class="photos" class:many={photos.length > 1}>
            {#each photos as p (p.id)}
              <button aria-label="Foto {p.name} öffnen" onclick={() => onphoto(p)}>
                <img
                  src={attachmentUrl(p, photos.length > 1 ? 'thumb' : 'preview')}
                  alt=""
                  style:width={photos.length > 1 ? undefined : `${shownWidth(p)}px`}
                  style:aspect-ratio={photos.length > 1 ? 1 : `${p.width} / ${p.height}`}
                />
              </button>
            {/each}
          </div>
        {/if}
        {#each files as f (f.id)}
          <a class="file" href={attachmentUrl(f, 'original')} download={f.name}>
            <Icon name="file" />
            <span class="grow">
              <span class="title">{f.name}</span>
              <span class="sub">{formatSize(f.size)}</span>
            </span>
            <Icon name="download" size={20} />
          </a>
        {/each}
        {#if m.kind === 'event'}
          {#if m.event}
            <EventLink event={m.event} />
          {:else}
            <p class="gone">📅 Dieser Termin ist für dich nicht verfügbar.</p>
          {/if}
        {/if}
        {#if m.text}
          <span class="text" class:question={m.kind === 'poll'}>
            {#each text as p, i (i)}
              {#if p.kind === 'link'}
                <a href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
              {:else if p.kind === 'mention'}
                <b>{p.text}</b>
              {:else}{p.text}{/if}
            {/each}
          </span>
        {/if}
        {#if m.poll}<Poll poll={m.poll} {own} {onvote} {onclosepoll} />{/if}
      {/if}
      <span class="meta">
        {#if m.editedAt && !m.deleted}bearbeitet ·{/if}
        {formatTime(m.createdAt)}
        {#if own && !m.deleted}
          <span
            class:read={readByAll}
            role="img"
            aria-label={readByAll ? 'von allen gelesen' : 'gesendet'}
          >
            {readByAll ? '✓✓' : '✓'}
          </span>
        {/if}
      </span>
    </div>
    {#if m.reactions.length > 0}
      <button
        class="reactions"
        aria-label="{m.reactions.length} Reaktionen ansehen"
        onclick={onreactions}
      >
        {emojis}
        {#if m.reactions.length > 1}{m.reactions.length}{/if}
      </button>
    {/if}
  </div>
</div>

<style>
  .line {
    display: flex;
    gap: 6px;
    padding: 1px 10px;
  }

  .line.first {
    margin-top: 8px;
  }

  .line.own {
    justify-content: flex-end;
  }

  .who {
    flex: none;
    width: 30px;
  }

  .column {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    max-width: 82%;
    min-width: 0;
  }

  .own .column {
    align-items: flex-end;
  }

  .bubble {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 100%;
    padding: 7px 11px 5px;
    border-radius: 14px;
    background: var(--surface);
    -webkit-touch-callout: none;
    transition: background 0.4s;
  }

  .own .bubble {
    background: var(--bubble-own);
  }

  .bubble.highlighted {
    background: color-mix(in srgb, var(--warning) 35%, var(--surface));
  }

  .bubble.deleted .text {
    font-style: italic;
    color: var(--text-muted);
  }

  @media (pointer: coarse) {
    .bubble {
      user-select: none;
      -webkit-user-select: none;
    }
  }

  .name {
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--text-muted);
  }

  .text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .question {
    font-weight: 600;
  }

  .meta {
    align-self: flex-end;
    font-size: 0.7rem;
    color: var(--text-muted);
  }

  .read {
    color: var(--ok);
    font-weight: 700;
  }

  .quote {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    max-width: 100%;
    padding: 5px 10px;
    border: 0;
    border-left: 3px solid var(--text-muted);
    border-radius: 8px;
    background: rgb(127 127 127 / 16%);
    color: inherit;
    font: inherit;
    font-size: 0.85rem;
    text-align: left;
    cursor: pointer;
  }

  .quote-name {
    font-weight: 600;
  }

  .quote-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
  }

  .photos button {
    display: block;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }

  .photos img {
    display: block;
    max-width: 100%;
    height: auto;
    object-fit: cover;
    border-radius: 10px;
    background: var(--surface-2);
  }

  .photos.many {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }

  .photos.many img {
    width: 100%;
  }

  .file {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 200px;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgb(127 127 127 / 16%);
    text-decoration: none;
  }

  .gone {
    margin: 4px 0;
    color: var(--text-muted);
  }

  .reactions {
    z-index: 1;
    margin: -6px 8px 2px;
    min-height: 28px;
    padding: 2px 9px;
    border: 2px solid var(--bg);
    border-radius: 999px;
    background: var(--surface-2);
    color: inherit;
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
  }
</style>
