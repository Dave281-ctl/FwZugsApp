<script lang="ts">
  import TopBar from '../components/TopBar.svelte';

  let { title, text }: { title: string; text: string } = $props();
</script>

<div class="page">
  <TopBar {title} />
  <p class="empty">{text}</p>
</div>
