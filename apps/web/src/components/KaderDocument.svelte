<script lang="ts">
  import type { KaderDocumentInfo } from '../lib/types';
  import DocumentRow from './DocumentRow.svelte';
  import UploadButton from './UploadButton.svelte';

  let {
    eventId,
    documents,
    canEdit,
    onchange,
  }: {
    eventId: string;
    documents: KaderDocumentInfo[];
    canEdit: boolean;
    onchange: () => Promise<unknown>;
  } = $props();

  const latest = $derived(documents[0]);
  const older = $derived(documents.slice(1));
  const href = (d: KaderDocumentInfo) => `/api/events/${eventId}/documents/${d.version}`;
</script>

<h3>Kader-Dokument</h3>
{#if latest}
  <div class="card">
    <DocumentRow doc={latest} href={href(latest)} label="Version {latest.version}" />
    {#if older.length > 0}
      <details>
        <summary>Frühere Versionen ({older.length})</summary>
        {#each older as d (d.version)}
          <DocumentRow doc={d} href={href(d)} label="Version {d.version}" />
        {/each}
      </details>
    {/if}
  </div>
{:else}
  <p class="muted">Noch kein Dokument.</p>
{/if}
{#if canEdit}
  <div class="button-row">
    <UploadButton
      label={latest ? 'Neue Version hochladen' : 'Word oder PDF hochladen'}
      method="POST"
      url="/api/events/{eventId}/documents"
      kinds={['docx', 'pdf']}
      ondone={onchange}
    />
  </div>
{/if}

<style>
  .card {
    margin: 0;
  }

  details {
    border-top: 1px solid var(--border);
  }

  summary {
    min-height: 48px;
    padding: 12px 16px;
    color: var(--text-muted);
    cursor: pointer;
  }
</style>
