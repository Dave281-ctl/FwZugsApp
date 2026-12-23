<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { displayName, formatDate } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Invitation, Person, Rank } from '../lib/types';

  let invitations = $state<Invitation[]>([]);
  let ranks = $state<Rank[]>([]);
  /** Persons without login: invited as such, they become the account (no duplicate). */
  let contacts = $state<Person[]>([]);
  let contactId = $state('');
  /** «No, a new person» for a contact with the same name. */
  let notThis = $state<string | null>(null);
  let form = $state({ email: '', firstName: '', lastName: '', rankId: '' });
  let busy = $state(false);
  let error = $state('');
  /** Link of the last invitation, e.g. to share it by message if the mail fails. */
  let lastLink = $state<{ email: string; link: string; mailSent: boolean } | null>(null);

  async function load() {
    let people: Person[];
    [invitations, ranks, people] = await Promise.all([
      api.get<Invitation[]>('/api/invitations'),
      api.get<Rank[]>('/api/ranks'),
      api.get<Person[]>('/api/people'),
    ]);
    contacts = people.filter((p) => !p.hasLogin);
    if (!form.rankId) form.rankId = ranks.find((r) => r.short === 'Sdt')?.id ?? ranks[0]?.id ?? '';
  }

  $effect(() => {
    load().catch((err: unknown) => (error = errorMessage(err)));
  });

  const same = (a: string | null, b: string) =>
    (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();
  /** A contact with this name already exists: probably the same person. */
  const lookalike = $derived(
    contactId || !form.firstName.trim() || !form.lastName.trim()
      ? null
      : (contacts.find(
          (c) =>
            same(c.firstName, form.firstName) &&
            same(c.lastName, form.lastName) &&
            c.id !== notThis,
        ) ?? null),
  );

  function choose(id: string) {
    contactId = id;
    const c = contacts.find((x) => x.id === id);
    if (!c) return;
    form = {
      email: c.email ?? form.email,
      firstName: c.firstName ?? '',
      lastName: c.lastName ?? '',
      rankId: c.rank?.id ?? form.rankId,
    };
  }

  async function invite(e: Event) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      if (lookalike) {
        error = 'Bitte zuerst wählen, ob es die Person ohne Login ist.';
        return;
      }
      const res = await api.post<{ link: string; mailSent: boolean }>('/api/invitations', {
        ...form,
        ...(contactId ? { contactId } : {}),
      });
      lastLink = { email: form.email, ...res };
      showToast(
        res.mailSent ? 'Einladung gesendet' : 'Mail konnte nicht gesendet werden',
        res.mailSent ? 'ok' : 'error',
      );
      form = { ...form, email: '', firstName: '', lastName: '' };
      contactId = '';
      notThis = null;
      await load();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  async function resend(i: Invitation) {
    try {
      const res = await api.post<{ link: string; mailSent: boolean }>(
        `/api/invitations/${i.id}/resend`,
      );
      lastLink = { email: i.email, ...res };
      showToast(
        res.mailSent ? 'Einladung erneut gesendet' : 'Mail konnte nicht gesendet werden',
        res.mailSent ? 'ok' : 'error',
      );
      await load();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function revoke(i: Invitation) {
    if (!confirm(`Einladung an ${i.email} zurückziehen?`)) return;
    await api.del(`/api/invitations/${i.id}`);
    await load();
  }

  async function copy(link: string) {
    await navigator.clipboard.writeText(link);
    showToast('Link kopiert');
  }
</script>

<div class="page">
  <TopBar title="Personen einladen" back="/ich" />

  <form class="content" onsubmit={invite}>
    {#if contacts.length > 0}
      <label class="field">
        <span>Schon als Kontakt ohne Login erfasst?</span>
        <select
          class="input"
          value={contactId}
          onchange={(e) => {
            const id = e.currentTarget.value;
            if (id) choose(id);
            else contactId = '';
          }}
        >
          <option value="">Nein, neue Person</option>
          {#each contacts as c (c.id)}<option value={c.id}>{displayName(c)}</option>{/each}
        </select>
        {#if contactId}
          <p class="hint">Mit der Annahme wird aus dem Kontakt ein Konto. Bisheriges bleibt.</p>
        {/if}
      </label>
    {/if}
    <label class="field">
      <span>E-Mail-Adresse</span>
      <input class="input" type="email" required bind:value={form.email} />
    </label>
    <div class="two">
      <label class="field">
        <span>Vorname (optional)</span>
        <input class="input" bind:value={form.firstName} />
      </label>
      <label class="field">
        <span>Nachname (optional)</span>
        <input class="input" bind:value={form.lastName} />
      </label>
    </div>
    <label class="field">
      <span>Dienstgrad</span>
      <select class="input" required bind:value={form.rankId}>
        {#each ranks as r (r.id)}
          <option value={r.id}>
            {r.name} ({r.defaultGroup === 'kader' ? 'Kader' : 'Mannschaft'})
          </option>
        {/each}
      </select>
    </label>
    {#if lookalike}
      <div class="notice match">
        <strong>{displayName(lookalike)}</strong> ist schon als Kontakt ohne Login erfasst. Ist das
        dieselbe Person?
        <div class="button-row">
          <button type="button" class="btn btn-primary" onclick={() => choose(lookalike!.id)}>
            Ja, diesen Kontakt einladen
          </button>
          <button type="button" class="btn btn-text" onclick={() => (notThis = lookalike!.id)}>
            Nein, neue Person
          </button>
        </div>
      </div>
    {/if}
    {#if error}<p class="error-text" role="alert">{error}</p>{/if}
    <button class="btn btn-primary btn-block" disabled={busy}>Einladung senden</button>
    <p class="hint">Der Link in der Mail ist 7 Tage gültig und nur einmal verwendbar.</p>
  </form>

  {#if lastLink}
    <div class="notice">
      {lastLink.mailSent ? 'Mail an' : 'Keine Mail an'}
      <strong>{lastLink.email}</strong>. Du kannst den Link auch selbst schicken, z.B. per
      Nachricht:
      <div class="button-row">
        <button class="btn btn-outline" onclick={() => copy(lastLink!.link)}>
          <Icon name="copy" size={20} /> Link kopieren
        </button>
      </div>
    </div>
  {/if}

  <h2 class="section-title">Offene Einladungen</h2>
  {#if invitations.length === 0}
    <p class="empty">Keine offenen Einladungen.</p>
  {:else}
    <div class="card">
      {#each invitations as i (i.id)}
        <div class="list-item">
          <span class="grow">
            <span class="title">{i.firstName || i.lastName ? displayName(i) : i.email}</span>
            <span class="sub">
              {i.rank.short} · {i.email} · gültig bis {formatDate(i.expiresAt)}
            </span>
          </span>
          <button class="btn btn-text" onclick={() => resend(i)}>Neu senden</button>
          <button class="icon-btn" aria-label="Zurückziehen" onclick={() => revoke(i)}>
            <Icon name="trash" size={20} />
          </button>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .match {
    margin: 0 0 16px;
  }

  .match .button-row {
    margin-top: 8px;
  }

  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
</style>
