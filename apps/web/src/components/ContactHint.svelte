<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { can, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Person } from '../lib/types';
  import Sheet from './Sheet.svelte';

  /**
   * Someone tried to reach contacts without login: they get nothing in the app. Offers one
   * mail with this content or an invitation; both may be declined. Several persons in a row.
   */
  let { ids, text = '', onclose }: { ids: string[]; text?: string; onclose: () => void } = $props();

  let index = $state(0);
  let person = $state<Person | null>(null);
  let draft = $state<string | null>(null);
  let busy = $state(false);
  /** Missing address, entered right here. */
  let email = $state('');

  const id = $derived(ids[index]);

  const load = (personId: string) =>
    api
      .get<Person>(`/api/people/${personId}`)
      .then((p) => (person = p))
      .catch((err: unknown) => showToast(errorMessage(err), 'error'));

  $effect(() => {
    if (!id) return;
    person = null;
    draft = null;
    email = '';
    load(id);
  });

  async function saveEmail(e: Event) {
    e.preventDefault();
    const p = person;
    if (!p || !email.trim()) return;
    busy = true;
    try {
      await api.patch(`/api/people/${p.id}`, { email: email.trim() });
      await load(p.id);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }

  function next() {
    if (index + 1 < ids.length) index += 1;
    else onclose();
  }

  async function run(action: () => Promise<unknown>, done: string) {
    busy = true;
    try {
      await action();
      showToast(done);
      next();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }

  function mail(e: Event) {
    e.preventDefault();
    const p = person;
    if (!p || !draft?.trim()) return;
    run(() => api.post(`/api/people/${p.id}/mail`, { text: draft }), 'Mail verschickt');
  }

  function invite() {
    const p = person;
    if (!p?.email || !p.rank) return;
    run(
      () =>
        api.post<{ mailSent: boolean }>('/api/invitations', {
          email: p.email,
          firstName: p.firstName,
          lastName: p.lastName,
          rankId: p.rank?.id,
          contactId: p.id,
        }),
      'Einladung verschickt',
    );
  }
</script>

<Sheet title="Kein Login" {onclose}>
  {#if person}
    <div class="content">
      <p>
        <strong>{displayName(person)}</strong> hat hier kein Login und wird darum nicht benachrichtigt.
      </p>

      {#if !person.email}
        {#if person.editable.includes('email')}
          <form onsubmit={saveEmail}>
            <label class="field">
              <span>E-Mail-Adresse für Mail oder Einladung</span>
              <input class="input" type="email" required maxlength="200" bind:value={email} />
            </label>
            <button class="btn btn-primary btn-block" disabled={busy || !email.trim()}>
              E-Mail speichern
            </button>
          </form>
        {:else}
          <p class="hint">Für eine Mail oder eine Einladung fehlt die E-Mail-Adresse.</p>
        {/if}
      {:else if draft !== null}
        <form onsubmit={mail}>
          <label class="field">
            <span>Mail an {person.email}</span>
            <textarea class="input" rows="5" maxlength="4000" required bind:value={draft}
            ></textarea>
          </label>
          <button class="btn btn-primary btn-block" disabled={busy || !draft.trim()}>
            Mail senden
          </button>
        </form>
      {:else}
        <button class="btn btn-primary btn-block" onclick={() => (draft = text)}>
          Per Mail benachrichtigen
        </button>
        {#if can('users.invite') && person.rank}
          <button class="btn btn-outline btn-block" disabled={busy} onclick={invite}>
            Einladung senden
          </button>
        {/if}
      {/if}
      <button class="btn btn-text btn-block" disabled={busy} onclick={next}>Nicht jetzt</button>
    </div>
  {/if}
</Sheet>

<style>
  .btn-block + .btn-block,
  form + .btn-block {
    margin-top: 8px;
  }
</style>
