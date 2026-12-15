<script lang="ts">
  import { errorMessage } from '../lib/api';
  import { attachmentUrl, formatSize, savePhoto } from '../lib/files';
  import { showToast } from '../lib/toast.svelte';
  import type { Attachment } from '../lib/types';
  import Icon from './Icon.svelte';

  let {
    photos,
    index = $bindable(),
    onclose,
  }: { photos: Attachment[]; index: number; onclose: () => void } = $props();

  const photo = $derived(photos[index]);
  let start = 0;

  const show = (node: HTMLDialogElement) => node.showModal();

  function go(delta: number) {
    index = Math.max(0, Math.min(photos.length - 1, index + delta));
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === 'ArrowLeft') go(-1);
    if (e.key === 'ArrowRight') go(1);
  }

  async function save() {
    if (!photo) return;
    try {
      await savePhoto(photo);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  /** The camera stores local time without a time zone. */
  const taken = (t: string) =>
    `${Number(t.slice(8, 10))}.${Number(t.slice(5, 7))}.${t.slice(0, 4)}, ${t.slice(11, 16)}`;
</script>

<dialog {@attach show} {onclose} onkeydown={keydown} aria-label="Foto">
  {#if photo}
    <div class="bar">
      <button class="icon-btn" aria-label="Schliessen" onclick={onclose}>
        <Icon name="close" />
      </button>
      <span class="grow"></span>
      {#if photo.lat !== null && photo.lon !== null}
        <a
          class="icon-btn"
          aria-label="Aufnahmeort auf der Karte"
          href="https://www.google.com/maps/search/?api=1&query={photo.lat},{photo.lon}"
          target="_blank"
          rel="noopener noreferrer"
        >
          <Icon name="pin" />
        </a>
      {/if}
      <button class="icon-btn" aria-label="In Fotos sichern" onclick={save}>
        <Icon name="download" />
      </button>
    </div>

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="stage"
      ontouchstart={(e) => (start = e.touches.length === 1 ? (e.touches[0]?.clientX ?? 0) : 0)}
      ontouchend={(e) => {
        const dx = (e.changedTouches[0]?.clientX ?? 0) - start;
        if (start && Math.abs(dx) > 60) go(dx > 0 ? -1 : 1);
      }}
    >
      {#key photo.id}
        <img src={attachmentUrl(photo, 'preview')} alt={photo.name} />
      {/key}
      {#if index > 0}
        <button class="icon-btn nav prev" aria-label="Voriges Foto" onclick={() => go(-1)}>
          <Icon name="back" />
        </button>
      {/if}
      {#if index < photos.length - 1}
        <button class="icon-btn nav next" aria-label="Nächstes Foto" onclick={() => go(1)}>
          <Icon name="chevron" />
        </button>
      {/if}
    </div>

    <p class="caption">
      {photo.takenAt ? `Aufgenommen ${taken(photo.takenAt)} · ` : ''}Original {formatSize(
        photo.size,
      )}
    </p>
  {/if}
</dialog>

<style>
  dialog {
    width: 100vw;
    max-width: none;
    height: 100dvh;
    max-height: none;
    padding: 0;
    border: 0;
    background: #000;
    color: #fff;
  }

  dialog[open] {
    display: flex;
    flex-direction: column;
  }

  .bar {
    display: flex;
    padding: calc(4px + env(safe-area-inset-top)) 4px 4px;
  }

  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    touch-action: pinch-zoom;
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .nav {
    position: absolute;
    top: calc(50% - 22px);
    background: rgb(0 0 0 / 45%);
  }

  .prev {
    left: 8px;
  }

  .next {
    right: 8px;
  }

  .caption {
    margin: 0;
    padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
    text-align: center;
    font-size: 0.85rem;
    color: #bbb;
  }
</style>
