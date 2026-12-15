<script lang="ts">
  let {
    person,
    size = 44,
  }: {
    person: { firstName: string | null; lastName: string | null; avatarUrl: string | null };
    size?: number;
  } = $props();

  const initials = $derived(
    [person.firstName, person.lastName]
      .map((n) => n?.trim()[0] ?? '')
      .join('')
      .toUpperCase() || '?',
  );
</script>

{#if person.avatarUrl}
  <img class="avatar" src={person.avatarUrl} alt="" width={size} height={size} />
{:else}
  <span
    class="avatar initials"
    style:width="{size}px"
    style:height="{size}px"
    style:font-size="{size * 0.38}px"
  >
    {initials}
  </span>
{/if}

<style>
  .avatar {
    border-radius: 50%;
    object-fit: cover;
    flex: none;
    background: var(--surface-2);
  }

  .initials {
    display: inline-grid;
    place-items: center;
    font-weight: 600;
    color: var(--text-muted);
  }
</style>
