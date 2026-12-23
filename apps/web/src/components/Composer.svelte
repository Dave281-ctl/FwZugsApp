<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { onMount } from 'svelte';
  import { describe, drafts, takeFocus } from '../lib/chats.svelte';
  import { formatSize, upload } from '../lib/files';
  import { formatWhen, localToday } from '../lib/format';
  import { app, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Attachment, ChatDetail, EventItem, Message } from '../lib/types';
  import Avatar from './Avatar.svelte';
  import CategoryIcon from './CategoryIcon.svelte';
  import ContactHint from './ContactHint.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import SwitchRow from './SwitchRow.svelte';

  let {
    chat,
    replyTo = $bindable(),
    editing = $bindable(),
    onsent,
  }: {
    chat: ChatDetail;
    replyTo: Message | null;
    editing: Message | null;
    onsent: (message: Message) => void;
  } = $props();

  interface Pending {
    key: number;
    name: string;
    size: number;
    progress: number;
    done: Attachment | null;
  }

  // svelte-ignore state_referenced_locally
  let text = $state(drafts[chat.id] ?? '');
  let files = $state<Pending[]>([]);
  let sending = $state(false);
  let sheet = $state<'menu' | 'event' | 'poll' | 'gps' | null>(null);
  let caret = $state(0);
  let input = $state<HTMLTextAreaElement>();
  let photoInput = $state<HTMLInputElement>();
  let fileInput = $state<HTMLInputElement>();
  let nextKey = 0;

  const uploading = $derived(files.some((f) => !f.done));
  const ready = $derived((text.trim() !== '' || files.length > 0) && !uploading && !sending);

  onMount(() => {
    if (!takeFocus(chat.id)) return;
    caret = text.length;
    input?.focus();
    input?.setSelectionRange(caret, caret);
  });
  $effect(() => {
    if (!editing) return;
    text = editing.text;
    input?.focus();
  });
  $effect(() => {
    if (replyTo) input?.focus();
  });
  $effect(() => {
    if (!editing) drafts[chat.id] = text;
  });
  // Grows with the text up to about six lines
  $effect(() => {
    void text;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight + 2, 150)}px`;
  });

  // --- Mentions ---

  const others = $derived(chat.members.filter((m) => m.id !== app.me?.id));
  const mention = $derived(
    chat.type === 'direct'
      ? null
      : /(?:^|\s)@([\p{L}-]*(?: [\p{L}-]*)?)$/u.exec(text.slice(0, caret)),
  );
  const suggestions = $derived.by(() => {
    if (!mention) return [];
    const q = (mention[1] ?? '').toLowerCase();
    return others
      .filter((p) => {
        const name = displayName(p).toLowerCase();
        return name.startsWith(q) || (p.lastName ?? '').toLowerCase().startsWith(q);
      })
      .slice(0, 5);
  });

  function pick(name: string) {
    if (!mention) return;
    const at = caret - (mention[1] ?? '').length - 1;
    const before = `${text.slice(0, at)}@${name} `;
    text = before + text.slice(caret);
    caret = before.length;
    input?.focus();
    // After Svelte has written the new text
    requestAnimationFrame(() => input?.setSelectionRange(caret, caret));
  }

  const mentioned = () =>
    others.filter((p) => text.includes(`@${displayName(p)}`)).map((p) => p.id);

  /** Mentioned contacts without login get nothing: offer a mail with the message instead. */
  let unreached = $state<{ ids: string[]; text: string } | null>(null);

  // --- Files ---

  function choosePhotos() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    if (ios && !localStorage.getItem('gpsHint')) {
      localStorage.setItem('gpsHint', '1');
      sheet = 'gps';
      return;
    }
    sheet = null;
    photoInput?.click();
  }

  async function add(e: Event & { currentTarget: HTMLInputElement }) {
    const chosen = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    sheet = null;
    await addFiles(chosen);
  }

  async function addFiles(chosen: File[]) {
    const limit = app.config?.maxUploadMb ?? 200;
    // One after the other: gentle on the NAS and on a weak mobile connection
    for (const file of chosen.slice(0, 30 - files.length)) {
      if (file.size > limit * 1024 * 1024) {
        showToast(`«${file.name}» ist grösser als ${limit} MB.`, 'error');
        continue;
      }
      const key = nextKey++;
      files.push({ key, name: file.name, size: file.size, progress: 0, done: null });
      const entry = () => files.find((f) => f.key === key);
      try {
        const done = await upload('POST', `/api/chats/${chat.id}/attachments`, file, (share) => {
          const f = entry();
          if (f) f.progress = share;
        });
        const f = entry();
        if (f) f.done = done;
      } catch (err) {
        files = files.filter((f) => f.key !== key);
        showToast(errorMessage(err), 'error');
      }
    }
  }

  function paste(e: ClipboardEvent) {
    const pasted = [...(e.clipboardData?.files ?? [])];
    if (pasted.length === 0 || editing) return;
    e.preventDefault();
    addFiles(pasted);
  }

  // --- Sending ---

  function reset() {
    text = '';
    files = [];
    replyTo = null;
    editing = null;
    sheet = null;
  }

  async function post(body: Record<string, unknown>) {
    sending = true;
    try {
      const message = await api.post<Message>(`/api/chats/${chat.id}/messages`, {
        replyToId: replyTo?.id ?? null,
        ...body,
      });
      reset();
      onsent(message);
      return true;
    } catch (err) {
      showToast(errorMessage(err), 'error');
      return false;
    } finally {
      sending = false;
    }
  }

  async function submit(e?: Event) {
    e?.preventDefault();
    if (!ready) return;
    if (editing) {
      sending = true;
      try {
        await api.patch(`/api/messages/${editing.id}`, { text, mentions: mentioned() });
        reset();
      } catch (err) {
        showToast(errorMessage(err), 'error');
      } finally {
        sending = false;
      }
      return;
    }
    const sent = text;
    const contacts = others.filter((p) => !p.hasLogin && mentioned().includes(p.id));
    const ok = await post({
      text,
      mentions: mentioned(),
      attachmentIds: files.flatMap((f) => f.done?.id ?? []),
    });
    if (ok && contacts.length > 0) {
      unreached = {
        ids: contacts.map((p) => p.id),
        text: `${sent}\n\n(aus dem Chat «${chat.title}»)`,
      };
    } else input?.focus();
  }

  function keydown(e: KeyboardEvent) {
    // On the phone Enter makes a new line, as in WhatsApp
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    if (window.matchMedia('(pointer: coarse)').matches) return;
    e.preventDefault();
    const first = suggestions[0];
    if (first) pick(displayName(first));
    else submit();
  }

  // --- Event card ---

  let events = $state<EventItem[] | null>(null);

  async function openEvents() {
    sheet = 'event';
    try {
      const from = localToday();
      const to = `${Number(from.slice(0, 4)) + 1}${from.slice(4).replace('-02-29', '-02-28')}`;
      const res = await api.get<{ events: EventItem[]; undated: EventItem[] }>(
        `/api/events?from=${from}&to=${to}`,
      );
      events = [...res.events, ...res.undated];
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  // --- Poll ---

  let question = $state('');
  let options = $state(['', '']);
  let multiple = $state(false);
  const filled = $derived(options.map((o) => o.trim()).filter(Boolean));

  function openPoll() {
    question = text;
    options = ['', ''];
    multiple = false;
    sheet = 'poll';
  }

  /** There is always one empty line at the end for the next answer. */
  function optionChanged(i: number) {
    if (i === options.length - 1 && options[i] && options.length < 12) options.push('');
  }
</script>

<input type="file" accept="image/*" multiple hidden bind:this={photoInput} onchange={add} />
<input type="file" multiple hidden bind:this={fileInput} onchange={add} />

<form class="composer" onsubmit={submit}>
  {#if suggestions.length > 0}
    <div class="suggestions">
      {#each suggestions as p (p.id)}
        <button type="button" class="list-item" onclick={() => pick(displayName(p))}>
          <Avatar person={p} size={30} />
          <span class="title">{displayName(p)}</span>
        </button>
      {/each}
    </div>
  {/if}
  {#if replyTo || editing}
    <div class="context">
      <span class="grow">
        <strong>
          {editing
            ? 'Nachricht bearbeiten'
            : `Antwort an ${replyTo?.author?.id === app.me?.id ? 'dich' : replyTo?.author ? displayName(replyTo.author) : 'Unbekannt'}`}
        </strong>
        {#if replyTo}
          <span class="sub">{describe({ ...replyTo, files: replyTo.attachments.length })}</span>
        {/if}
      </span>
      <button
        type="button"
        class="icon-btn"
        aria-label="Abbrechen"
        onclick={() => {
          if (editing) text = '';
          replyTo = null;
          editing = null;
        }}
      >
        <Icon name="close" size={20} />
      </button>
    </div>
  {/if}
  {#each files as f (f.key)}
    <div class="context">
      <span class="grow">
        <span class="title">{f.name}</span>
        <span class="sub">
          {f.done
            ? formatSize(f.size)
            : f.progress < 1
              ? `${Math.round(f.progress * 100)} %`
              : 'wird verarbeitet …'}
        </span>
        {#if !f.done}<progress value={f.progress}></progress>{/if}
      </span>
      {#if f.done}
        <button
          type="button"
          class="icon-btn"
          aria-label="{f.name} entfernen"
          onclick={() => (files = files.filter((x) => x.key !== f.key))}
        >
          <Icon name="close" size={20} />
        </button>
      {/if}
    </div>
  {/each}
  <div class="row">
    {#if !editing}
      <button
        type="button"
        class="icon-btn"
        aria-label="Foto, Datei, Termin oder Umfrage"
        onclick={() => (sheet = 'menu')}
      >
        <Icon name="attach" />
      </button>
    {/if}
    <textarea
      class="input"
      rows="1"
      maxlength="8000"
      placeholder="Nachricht"
      aria-label="Nachricht"
      bind:value={text}
      bind:this={input}
      onkeydown={keydown}
      onpaste={paste}
      oninput={(e) => (caret = e.currentTarget.selectionStart)}
      onselect={(e) => (caret = e.currentTarget.selectionStart)}
      onclick={(e) => (caret = e.currentTarget.selectionStart)}></textarea>
    <button class="icon-btn send" aria-label="Senden" disabled={!ready}>
      <Icon name={editing ? 'check' : 'send'} />
    </button>
  </div>
</form>

{#if unreached}
  <ContactHint ids={unreached.ids} text={unreached.text} onclose={() => (unreached = null)} />
{/if}

{#if sheet === 'menu'}
  <Sheet title="Hinzufügen" onclose={() => (sheet = null)}>
    <button class="list-item" onclick={choosePhotos}>
      <span class="leading"><Icon name="photo" /></span> Fotos
    </button>
    <button class="list-item" onclick={() => fileInput?.click()}>
      <span class="leading"><Icon name="file" /></span> Datei
    </button>
    <button class="list-item" onclick={openEvents}>
      <span class="leading"><Icon name="calendar" /></span> Termin
    </button>
    <button class="list-item" onclick={openPoll}>
      <span class="leading"><Icon name="poll" /></span> Umfrage
    </button>
  </Sheet>
{:else if sheet === 'gps'}
  <Sheet title="Standort der Fotos behalten?" onclose={() => (sheet = null)}>
    <div class="content">
      <p>
        Das iPhone entfernt den Aufnahmeort, ausser du tippst in der Fotoauswahl auf «Optionen» und
        schaltest «Standort» ein. Nur dann sieht man später, wo das Foto entstand.
      </p>
      <button
        class="btn btn-primary btn-block"
        onclick={() => {
          sheet = null;
          photoInput?.click();
        }}
      >
        Fotos wählen
      </button>
    </div>
  </Sheet>
{:else if sheet === 'event'}
  <Sheet title="Welcher Termin?" onclose={() => (sheet = null)}>
    {#each events ?? [] as e (e.id)}
      <button class="list-item" disabled={sending} onclick={() => post({ text, eventId: e.id })}>
        <CategoryIcon category={e.category} size={28} />
        <span class="grow">
          <span class="title">{e.title}</span>
          <span class="sub">{formatWhen(e, localToday())}</span>
        </span>
      </button>
    {:else}
      <p class="empty">{events ? 'Keine kommenden Termine.' : '…'}</p>
    {/each}
  </Sheet>
{:else if sheet === 'poll'}
  <Sheet title="Neue Umfrage" onclose={() => (sheet = null)}>
    <form
      class="content"
      onsubmit={(e) => {
        e.preventDefault();
        post({ text: question, poll: { options: filled, multiple } });
      }}
    >
      <label class="field">
        <span>Frage</span>
        <input class="input" required maxlength="300" bind:value={question} />
      </label>
      <div class="field">
        <span>Antworten</span>
        {#each { length: options.length }, i (i)}
          <input
            class="input"
            maxlength="100"
            aria-label="Antwort {i + 1}"
            placeholder="Antwort {i + 1}"
            bind:value={options[i]}
            oninput={() => optionChanged(i)}
          />
        {/each}
      </div>
      <div class="flat">
        <SwitchRow label="Mehrere Antworten erlauben" bind:checked={multiple} />
      </div>
      <button
        class="btn btn-primary btn-block"
        disabled={sending || filled.length < 2 || !question.trim()}
      >
        Umfrage senden
      </button>
    </form>
  </Sheet>
{/if}

<style>
  .composer {
    position: relative;
    flex: none;
    padding: 6px 6px calc(6px + env(safe-area-inset-bottom));
    border-top: 1px solid var(--border);
    background: var(--bg);
  }

  /* The keyboard covers the home bar */
  :global(.keyboard) .composer {
    padding-bottom: 6px;
  }

  .row {
    display: flex;
    align-items: flex-end;
    gap: 4px;
  }

  .row textarea.input {
    flex: 1;
    min-height: 44px;
    padding: 9px 14px;
    border-radius: 22px;
    resize: none;
  }

  .send {
    background: var(--color-primary);
    color: #fff;
  }

  .context {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 4px 6px;
    padding: 4px 4px 4px 12px;
    border-left: 3px solid var(--text-muted);
    border-radius: 8px;
    background: var(--surface);
    font-size: 0.9rem;
  }

  progress {
    width: 100%;
    height: 5px;
    accent-color: var(--ok);
  }

  .suggestions {
    position: absolute;
    inset: auto 8px 100%;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    overflow: hidden;
  }

  .field {
    gap: 8px;
  }

  .flat {
    margin: 0 -16px 8px;
  }
</style>
