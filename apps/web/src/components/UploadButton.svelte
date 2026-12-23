<script lang="ts">
  import { upload } from '../lib/files';
  import { app } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import Icon from './Icon.svelte';

  let {
    label,
    method,
    url,
    kinds,
    ondone,
  }: {
    label: string;
    method: 'POST' | 'PUT';
    url: string;
    kinds: ('pdf' | 'docx')[];
    ondone: () => Promise<unknown>;
  } = $props();

  const TYPES = {
    pdf: '.pdf,application/pdf',
    docx: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };

  let progress = $state<number | null>(null);

  async function choose(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const limit = app.config?.maxUploadMb ?? 200;
    if (file.size > limit * 1024 * 1024) {
      showToast(`Die Datei ist zu gross (höchstens ${limit} MB).`, 'error');
      input.value = '';
      return;
    }
    progress = 0;
    try {
      const result = await upload<{ searchable: boolean }>(
        method,
        url,
        file,
        (p) => (progress = p),
      );
      await ondone();
      showToast(
        result.searchable
          ? 'Hochgeladen'
          : 'Hochgeladen. Die Suche findet nur den Dateinamen, weil kein Text lesbar ist.',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Hochladen fehlgeschlagen', 'error');
    } finally {
      progress = null;
      input.value = '';
    }
  }
</script>

<label class={['btn btn-outline', { busy: progress !== null }]}>
  <Icon name="upload" size={20} />
  <span aria-live="polite">
    {#if progress === null}{label}
    {:else if progress < 1}{Math.round(progress * 100)} %
    {:else}Wird gelesen …{/if}
  </span>
  <input
    type="file"
    class="file-input"
    accept={kinds.map((k) => TYPES[k]).join(',')}
    disabled={progress !== null}
    onchange={choose}
  />
</label>

<style>
  .btn {
    position: relative;
    cursor: pointer;
  }

  .btn:focus-within {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }

  .busy {
    opacity: 0.6;
  }

  /* Invisible, but reachable with the keyboard */
  .file-input {
    position: absolute;
    inset: 0;
    opacity: 0;
    pointer-events: none;
  }
</style>
