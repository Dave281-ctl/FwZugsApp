<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import Lightbox from '../components/Lightbox.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { attachmentUrl, formatSize } from '../lib/files';
  import { dayOf, formatMonth, formatRelativeDay } from '../lib/format';
  import type { MediaItem } from '../lib/types';

  /** Gallery of a chat or of an event. */
  let { source, back }: { source: string; back: string } = $props();

  let items = $state<MediaItem[]>([]);
  let loaded = $state(false);
  let error = $state('');
  let tab = $state<'photos' | 'files'>('photos');
  let open = $state<number | null>(null);

  const photos = $derived(items.filter((i) => i.isImage));
  const files = $derived(items.filter((i) => !i.isImage));
  const months = $derived.by(() => {
    const result: { month: string; items: { item: MediaItem; index: number }[] }[] = [];
    photos.forEach((item, index) => {
      const month = dayOf(item.sentAt).slice(0, 7);
      let group = result.find((g) => g.month === month);
      if (!group) result.push((group = { month, items: [] }));
      group.items.push({ item, index });
    });
    return result;
  });

  $effect(() => {
    api
      .get<MediaItem[]>(source)
      .then((list) => (items = list))
      .catch((err: unknown) => (error = errorMessage(err)))
      .finally(() => (loaded = true));
  });
</script>

<div class="page">
  <TopBar title="Fotos und Dateien" {back} />
  <div class="content">
    <div class="segmented">
      <button class={{ active: tab === 'photos' }} onclick={() => (tab = 'photos')}>
        Fotos{photos.length ? ` (${photos.length})` : ''}
      </button>
      <button class={{ active: tab === 'files' }} onclick={() => (tab = 'files')}>
        Dateien{files.length ? ` (${files.length})` : ''}
      </button>
    </div>
  </div>

  {#if error}
    <p class="empty error-text">{error}</p>
  {:else if loaded && (tab === 'photos' ? photos : files).length === 0}
    <p class="empty">{tab === 'photos' ? 'Noch keine Fotos.' : 'Noch keine Dateien.'}</p>
  {:else if tab === 'photos'}
    {#each months as g (g.month)}
      <h2 class="section-title">{formatMonth(`${g.month}-01`)}</h2>
      <div class="grid">
        {#each g.items as { item, index } (item.id)}
          <button aria-label="Foto von {item.author ?? 'Unbekannt'}" onclick={() => (open = index)}>
            <img src={attachmentUrl(item, 'thumb')} alt="" loading="lazy" />
            {#if item.lat !== null}<span class="pin"><Icon name="pin" size={16} /></span>{/if}
          </button>
        {/each}
      </div>
    {/each}
  {:else if files.length > 0}
    <div class="card">
      {#each files as f (f.id)}
        <a class="list-item" href={attachmentUrl(f, 'original')} download={f.name}>
          <span class="leading"><Icon name="file" /></span>
          <span class="grow">
            <span class="title">{f.name}</span>
            <span class="sub">
              {formatSize(f.size)} · {f.author ?? 'Unbekannt'} · {formatRelativeDay(
                dayOf(f.sentAt),
              )}
            </span>
          </span>
          <span class="muted"><Icon name="download" size={20} /></span>
        </a>
      {/each}
    </div>
  {/if}
</div>

{#if open !== null}
  <Lightbox {photos} bind:index={open} onclose={() => (open = null)} />
{/if}

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    gap: 3px;
    padding: 0 12px;
  }

  .grid button {
    position: relative;
    aspect-ratio: 1;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: var(--surface-2);
    overflow: hidden;
    cursor: pointer;
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .pin {
    position: absolute;
    right: 4px;
    bottom: 4px;
    padding: 3px;
    border-radius: 50%;
    background: rgb(0 0 0 / 55%);
    color: #fff;
  }
</style>
