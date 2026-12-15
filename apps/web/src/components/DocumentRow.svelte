<script lang="ts">
  import { formatSize } from '../lib/files';
  import { formatDateTime } from '../lib/format';
  import { displayName } from '../lib/state.svelte';
  import type { DocumentInfo } from '../lib/types';
  import Icon from './Icon.svelte';

  let { doc, href, label }: { doc: DocumentInfo; href: string; label?: string } = $props();
</script>

<!-- A new window: inside an installed app on iOS there would be no way back -->
<a class="list-item" {href} target="_blank" rel="noopener">
  <span class="leading"><Icon name="file" /></span>
  <span class="grow">
    <span class="title name">{doc.name}</span>
    <span class="sub">
      {label ? `${label} · ` : ''}{formatDateTime(doc.createdAt)}
    </span>
    <span class="sub">
      {doc.uploadedBy ? `${displayName(doc.uploadedBy)} · ` : ''}{formatSize(doc.size)}
    </span>
  </span>
  <span class="muted"><Icon name={doc.isPdf === false ? 'download' : 'chevron'} size={20} /></span>
</a>

<style>
  .name {
    overflow-wrap: anywhere;
  }
</style>
