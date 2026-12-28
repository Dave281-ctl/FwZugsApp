<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import InstallGuide from '../components/InstallGuide.svelte';
  import PushSetup from '../components/PushSetup.svelte';
  import { api } from '../lib/api';
  import type { IconName } from '../lib/icons';
  import { isMobile, push } from '../lib/push.svelte';
  import { goBack } from '../lib/router.svelte';
  import { app, isStandalone } from '../lib/state.svelte';

  /** repeat: opened again from «Ich → Hilfe». */
  let { repeat = false }: { repeat?: boolean } = $props();

  interface Step {
    key: string;
    icon?: IconName;
    title: string;
    text?: string;
  }

  const name = $derived(app.config?.branding.appName ?? 'FwZugsApp');
  const steps = $derived.by(() => {
    const kader = app.me?.group === 'kader';
    const { chat, todos } = app.config?.modules ?? {};
    const list: Step[] = [
      {
        key: 'welcome',
        title: `Willkommen bei ${name}`,
        text: 'Alles für unseren Zug an einem Ort, statt verteilt auf Chats, Mails und Zettel.',
      },
      {
        key: 'home',
        icon: 'home',
        title: 'Start: das Wichtigste zuerst',
        text: 'Was steht als Nächstes an? Was musst du tun? Was ist neu? Mehr musst du dir nicht merken.',
      },
      {
        key: 'answer',
        icon: 'check',
        title: 'Mit einem Tipp antworten',
        text: 'Tippe beim Termin auf «Dabei» oder «Kann nicht». So weiss der Zug, mit wem er rechnen kann.',
      },
    ];
    if (kader) {
      list.push({
        key: 'plan',
        icon: 'lock',
        title: 'Übungen gemeinsam planen',
        text: 'Planung, Notizen und Kader-ToDos stehen direkt im Termin. Die Mannschaft sieht diesen Bereich nicht.',
      });
    }
    list.push({
      key: 'create',
      icon: 'plus',
      title: todos ? 'Eigene Termine und ToDos' : 'Eigene Termine',
      text: 'Mit «＋» trägst du ein, was du nicht vergessen willst. Das siehst nur du, ausser du lädst jemanden ein. Wer es sieht, steht immer dabei.',
    });
    if (chat) {
      list.push({
        key: 'chat',
        icon: 'chat',
        title: 'Reden, wo es hingehört',
        text: 'Chats wie bei WhatsApp. Zu jedem Zugstermin gibt es eine eigene Diskussion, damit nichts untergeht.',
      });
    }
    list.push({
      key: 'me',
      icon: 'user',
      title: 'Alle erreichbar, du bestimmst wann',
      text: 'Unter «Personen» rufst du mit einem Tipp an. Oben rechts auf deinem Bild stellst du Nachtruhe, Ferien und Mitteilungen ein.',
    });
    if (!isStandalone()) list.push({ key: 'install', icon: 'download', title: 'Installieren' });
    // On phones in the installed app only (plan 12)
    if ((isStandalone() || !isMobile()) && push.status !== 'unsupported') {
      list.push({
        key: 'push',
        icon: 'bell',
        title: 'Push einschalten',
        text: 'So verpasst du keine Termine und Nachrichten.',
      });
    }
    return list;
  });

  let track = $state<HTMLElement>();
  let index = $state(0);
  const last = $derived(index >= steps.length - 1);

  function onscroll() {
    if (track) index = Math.round(track.scrollLeft / track.clientWidth);
  }

  function go(to: number) {
    track?.scrollTo({ left: to * track.clientWidth, behavior: 'smooth' });
  }

  function finish() {
    if (repeat) return goBack('/ich');
    if (app.me) app.me.onboarded = true;
    // If this fails, it simply appears once more
    api.post('/api/me/onboarded').catch(() => {});
  }
</script>

<div class="onboarding">
  <div class="skip">
    {#if !last}<button class="btn btn-text" onclick={finish}>Überspringen</button>{/if}
  </div>
  <div class="track" bind:this={track} {onscroll}>
    {#each steps as s, i (s.key)}
      <section aria-hidden={i !== index} inert={i !== index}>
        {#if s.icon}
          <span class="picture"><Icon name={s.icon} size={56} /></span>
        {:else}
          <img src={app.config?.branding.logoUrl} alt="" width="112" height="112" />
        {/if}
        <h1>{s.title}</h1>
        {#if s.text}<p>{s.text}</p>{/if}
        {#if s.key === 'install'}<div class="more"><InstallGuide /></div>{/if}
        {#if s.key === 'push'}<div class="more"><PushSetup ondone={finish} /></div>{/if}
      </section>
    {/each}
  </div>
  <div class="dots" aria-label="Schritt {index + 1} von {steps.length}" role="img">
    {#each steps as s, i (s.key)}<span class={{ active: i === index }}></span>{/each}
  </div>
  <div class="buttons">
    {#if index > 0}
      <button class="btn btn-outline" onclick={() => go(index - 1)}>Zurück</button>
    {/if}
    <button class="btn btn-primary" onclick={() => (last ? finish() : go(index + 1))}>
      {last ? 'Fertig' : 'Weiter'}
    </button>
  </div>
</div>

<style>
  .onboarding {
    position: fixed;
    inset: 0;
    /* Above the tab bar when opened again from «Ich» */
    z-index: 30;
    display: flex;
    flex-direction: column;
    padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
    background: var(--bg);
  }

  .skip {
    flex: none;
    display: flex;
    justify-content: flex-end;
    min-height: 56px;
    padding: 4px 8px;
  }

  .track {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: auto hidden;
    scroll-snap-type: x mandatory;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }

  section {
    flex: 0 0 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 0 32px;
    overflow-y: auto;
    text-align: center;
    scroll-snap-align: center;
    scroll-snap-stop: always;
  }

  .picture {
    display: grid;
    place-items: center;
    width: 112px;
    height: 112px;
    border-radius: 32px;
    background: var(--surface);
  }

  img {
    object-fit: contain;
  }

  h1 {
    margin: 12px 0 0;
    font-size: 1.5rem;
  }

  p {
    max-width: 360px;
    margin: 0;
    font-size: 1.05rem;
    color: var(--text-muted);
  }

  .more {
    max-width: 360px;
    margin-top: 8px;
  }

  .dots {
    flex: none;
    display: flex;
    justify-content: center;
    gap: 8px;
    padding: 16px;
  }

  .dots span {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--border);
    transition: background 0.2s;
  }

  .dots .active {
    background: var(--text);
  }

  .buttons {
    flex: none;
    display: flex;
    gap: 8px;
    width: 100%;
    max-width: 480px;
    margin: 0 auto;
    padding: 0 16px 16px;
  }

  .buttons .btn {
    flex: 1;
  }
</style>
