<script lang="ts">
  import { formatWhen, localToday } from '../lib/format';
  import type { EventCardInfo } from '../lib/types';
  import CategoryIcon from './CategoryIcon.svelte';

  let { event }: { event: EventCardInfo } = $props();
</script>

<a class="event-link" href="/termine/{event.id}" style:--category={event.category.color}>
  <CategoryIcon category={event.category} size={26} />
  <span class="grow">
    <span class="title">{event.title}</span>
    <span class="sub">{formatWhen(event, localToday())}</span>
  </span>
</a>

<style>
  .event-link {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 220px;
    padding: 10px 12px;
    border-left: 4px solid var(--category);
    border-radius: 10px;
    background: var(--surface-2);
    color: var(--text);
    text-decoration: none;
  }
</style>
