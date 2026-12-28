<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { coming, groupsOf } from '../lib/participants';
  import { displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { EventDetail, Status } from '../lib/types';
  import Avatar from './Avatar.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /** Who comes (plan 20.2). Kader answers for the Mannschaft, the admin for everyone. */
  let { event, onchange }: { event: EventDetail; onchange: () => Promise<unknown> } = $props();

  type Participant = EventDetail['participants'][number];

  const ANSWERS: [Status, string][] = [
    ['dabei', 'Dabei'],
    ['offen', 'Offen'],
    ['abgemeldet', 'Abgemeldet'],
  ];

  let answering = $state<Participant | null>(null);
  let busy = $state(false);

  const groups = $derived(groupsOf(event));

  async function answerFor(p: Participant, status: Status) {
    busy = true;
    try {
      await api.put(`/api/events/${event.id}/participants/${p.id}/status`, { status });
      answering = null;
      await onchange();
      showToast(`${displayName(p)}: ${ANSWERS.find(([v]) => v === status)?.[1]}`);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }
</script>

{#each groups as g (g.title)}
  <h2 class="section-title">
    {g.title} · {coming(event, g.people)} von {g.people.length}
    {event.category.official ? 'nicht abgemeldet' : 'dabei'}
  </h2>
  <div class="card">
    {#each g.people as p (p.id)}
      <div class={['list-item person', { away: p.status === 'abgemeldet' }]}>
        <a class="person-link" href="/personen/{p.id}">
          <span class={['face', { ring: p.responsible }]}><Avatar person={p} size={36} /></span>
          <span class="grow">
            <span class="title">
              {#if p.rankShort}<span class="muted">{p.rankShort}</span>{/if}
              {displayName(p)}
            </span>
            {#if p.responsible || p.eventKader}
              <span class="sub">
                {[p.responsible && 'Verantwortlich', p.eventKader && 'Hilft beim Planen']
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            {/if}
          </span>
        </a>
        <svelte:element
          this={p.canSet ? 'button' : 'span'}
          class={['answer', { settable: p.canSet }]}
          role={p.canSet ? 'button' : undefined}
          aria-label={p.canSet ? `Teilnahme von ${displayName(p)} setzen` : undefined}
          onclick={p.canSet ? () => (answering = p) : undefined}
        >
          {#if p.status === 'dabei'}
            <span class="badge yes"><Icon name="check" size={14} /> Dabei</span>
          {:else if p.status === 'abgemeldet'}
            <span class="badge"><Icon name="close" size={14} /> Abgemeldet</span>
          {:else if p.canSet}
            <span class="badge open">Setzen</span>
          {/if}
        </svelte:element>
      </div>
    {/each}
  </div>
{:else}
  <p class="empty">Noch niemand eingeladen.</p>
{/each}

{#if answering}
  {const p = $derived(answering)}
  <Sheet title="Teilnahme von {displayName(p)}" onclose={() => (answering = null)}>
    <div class="content answers">
      {#each ANSWERS as [value, label] (value)}
        <button
          class={[
            'btn btn-block',
            { 'btn-primary': p.status === value, 'btn-outline': p.status !== value },
          ]}
          disabled={busy}
          onclick={() => answerFor(p, value)}
        >
          {label}
        </button>
      {/each}
      <p class="hint">
        {event.category.official
          ? 'Bei offiziellen Terminen zählt «Offen» als dabei.'
          : 'Bei inoffiziellen Terminen zählt nur «Dabei».'}
        Die Person sieht die Änderung in ihrer Terminliste.
      </p>
    </div>
  </Sheet>
{/if}

<style>
  .face {
    display: flex;
    border-radius: 50%;
  }

  .face.ring {
    box-shadow: 0 0 0 2px var(--color-primary);
  }

  .person {
    padding-right: 12px;
  }

  .person-link {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    color: inherit;
    text-decoration: none;
  }

  .person.away .person-link {
    opacity: 0.55;
  }

  .answer {
    display: flex;
    align-items: center;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: inherit;
  }

  .settable {
    min-height: 44px;
    cursor: pointer;
  }

  .settable .badge {
    border: 1.5px dashed var(--border);
  }

  .badge.open {
    color: var(--text-muted);
  }

  .answers .btn-block + .btn-block {
    margin-top: 8px;
  }
</style>
