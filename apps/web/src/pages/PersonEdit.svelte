<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import AvatarCropper, { type Crop } from '../components/AvatarCropper.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { localToday } from '../lib/format';
  import { goBack, navigate } from '../lib/router.svelte';
  import { app, can as allowed, displayName, loadMe } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { CustomField, EditableField, FieldValue, Group, Person, Rank } from '../lib/types';

  /** onboarding: first login without complete profile (no back button, own rank allowed for admins). */
  let { id, onboarding = false }: { id: string; onboarding?: boolean } = $props();

  let person = $state<Person | null>(null);
  let ranks = $state<Rank[]>([]);
  let error = $state('');
  let busy = $state(false);

  let form = $state({
    firstName: '',
    lastName: '',
    phone: '',
    drivingLicense: '',
    specialization: '',
    birthDate: '',
    rankId: '',
    email: '',
    group: 'mannschaft' as Group,
    isAdmin: false,
    isActive: true,
  });

  // Custom fields (plan 10.1)
  let fields = $state<CustomField[]>([]);
  let values = $state<Record<string, FieldValue>>({});

  // Admin: individual permissions (plan 3.2)
  let catalog = $state<{ key: string; label: string }[]>([]);
  let grants = $state<string[]>([]);

  const can = (f: EditableField) => person?.editable.includes(f) ?? false;
  const isSelf = $derived(app.me?.id === id);
  const back = $derived(isSelf ? '/ich' : `/personen/${id}`);

  $effect(() => {
    Promise.all([api.get<Person>(`/api/people/${id}`), api.get<Rank[]>('/api/ranks')])
      .then(([p, r]) => {
        person = p;
        ranks = r;
        form = {
          firstName: p.firstName ?? '',
          lastName: p.lastName ?? '',
          phone: p.phone ?? '',
          drivingLicense: p.drivingLicense ?? '',
          specialization: p.specialization ?? '',
          birthDate: p.birthDate ?? '',
          rankId: p.rank?.id ?? '',
          email: p.email ?? '',
          group: p.group,
          isAdmin: p.isAdmin,
          isActive: p.isActive,
        };
        if (onboarding) return;
        // A contact has no rights: it never logs in
        if (app.me?.isAdmin && p.hasLogin) loadGrants();
        if (app.me?.isAdmin && !p.hasLogin) loadAccounts(p).catch(() => {});
        loadFields();
      })
      .catch((err: unknown) => (error = errorMessage(err)));
  });

  async function loadFields() {
    const list = await api.get<CustomField[]>(`/api/people/${id}/custom-fields`);
    values = Object.fromEntries(list.map((f) => [f.id, f.value]));
    fields = list;
  }

  async function loadGrants() {
    const [perms, user] = await Promise.all([
      api.get<{ permissions: { key: string; label: string }[] }>('/api/admin/permissions'),
      api.get<{ permissions: string[] }>(`/api/admin/users/${id}/permissions`),
    ]);
    catalog = perms.permissions;
    grants = user.permissions;
  }

  /** Rank change by Kader/Admin: show which group follows (plan 3.1). */
  const selectedRank = $derived(ranks.find((r) => r.id === form.rankId));
  const rankChanged = $derived(person !== null && form.rankId !== (person.rank?.id ?? ''));

  async function save(e: Event) {
    e.preventDefault();
    if (!person) return;
    busy = true;
    error = '';
    const body: Record<string, unknown> = {};
    for (const f of person.editable) {
      const value = form[f];
      if (f === 'rankId' && !value) continue;
      // Group: only send if the admin changed it, otherwise the rank's default applies
      if (f === 'group' && value === person.group) continue;
      // A contact may be without e-mail
      body[f] =
        (f === 'email' && !person.hasLogin) || f === 'birthDate'
          ? String(value).trim() || null
          : value;
    }
    try {
      await api.patch(`/api/people/${id}`, body);
      if (fields.length > 0) await api.put(`/api/people/${id}/custom-fields`, { values });
      if (app.me?.isAdmin && catalog.length > 0 && !onboarding) {
        await api.put(`/api/admin/users/${id}/permissions`, { permissions: grants });
      }
      if (isSelf) await loadMe();
      showToast('Gespeichert');
      if (!onboarding) goBack(back);
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  // Admin: the contact and the account of the same person become one
  let accounts = $state<Person[]>([]);
  let into = $state('');

  async function loadAccounts(p: Person) {
    const all = await api.get<Person[]>('/api/people');
    accounts = all.filter((x) => x.hasLogin);
    const same = (a: string | null, b: string | null) =>
      (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
    // The account with the same name is most likely the one
    into =
      accounts.find((x) => same(x.firstName, p.firstName) && same(x.lastName, p.lastName))?.id ??
      '';
  }

  async function merge() {
    const target = accounts.find((x) => x.id === into);
    if (!person || !target) return;
    const question =
      `«${displayName(person)}» mit dem Konto von «${displayName(target)}» zusammenführen?\n\n` +
      'Termine, Präsenz, Chats und Bemerkungen gehen ans Konto über; der Kontakt verschwindet. ' +
      'Das lässt sich nicht rückgängig machen.';
    if (!confirm(question)) return;
    try {
      await api.post(`/api/admin/people/${id}/merge`, { into: target.id });
      showToast('Zusammengeführt');
      navigate(`/personen/${target.id}`, { replace: true });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function removeContact() {
    if (!person || !confirm(`Kontakt «${displayName(person)}» löschen?`)) return;
    try {
      await api.del(`/api/people/${id}`);
      showToast('Kontakt gelöscht');
      navigate('/personen', { replace: true });
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  /** Picture being aligned: a new file, or the existing one (its original on the server). */
  let cropping = $state<{ src: string; file: File | null } | null>(null);
  let uploading = $state(false);

  function chooseAvatar(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    cropping = { src: URL.createObjectURL(file), file };
  }

  function alignAvatar() {
    cropping = { src: `/api/people/${id}/avatar/source?t=${Date.now()}`, file: null };
  }

  function closeCropper() {
    if (cropping?.file) URL.revokeObjectURL(cropping.src);
    cropping = null;
  }

  async function saveAvatar(crop: Crop | null) {
    const current = cropping;
    if (!current || !person) return;
    uploading = true;
    try {
      let res: { avatarUrl: string };
      if (current.file) {
        const data = new FormData();
        // The part comes before the file, so the server knows it when the file arrives
        if (crop) data.append('crop', JSON.stringify(crop));
        data.append('file', current.file);
        res = await api.put<{ avatarUrl: string }>(`/api/people/${id}/avatar`, data);
      } else {
        if (!crop) return;
        res = await api.put<{ avatarUrl: string }>(`/api/people/${id}/avatar/crop`, crop);
      }
      person.avatarUrl = res.avatarUrl;
      if (isSelf) await loadMe();
      closeCropper();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      uploading = false;
    }
  }

  async function removeAvatar() {
    if (!person) return;
    await api.del(`/api/people/${id}/avatar`);
    person.avatarUrl = null;
    if (isSelf) await loadMe();
  }

  function toggleGrant(key: string) {
    grants = grants.includes(key) ? grants.filter((k) => k !== key) : [...grants, key];
  }
</script>

<div class="page">
  <TopBar
    title={onboarding ? 'Profil vervollständigen' : person ? displayName(person) : 'Bearbeiten'}
    back={onboarding ? undefined : back}
  />

  {#if person}
    {#if onboarding}
      <p class="notice">
        Willkommen! Bitte ergänze deinen Namen und Dienstgrad, damit dich alle erkennen.
      </p>
    {/if}

    <form onsubmit={save}>
      {#if can('firstName')}
        <div class="avatar-row">
          <Avatar {person} size={80} />
          <div class="button-row">
            <label class="btn btn-outline">
              Bild wählen
              <input type="file" accept="image/*" hidden onchange={chooseAvatar} />
            </label>
            {#if person.avatarUrl}
              <button type="button" class="btn btn-text" onclick={alignAvatar}>Ausrichten</button>
              <button type="button" class="btn btn-text" onclick={removeAvatar}>Entfernen</button>
            {/if}
          </div>
        </div>
      {/if}

      <div class="content">
        <label class="field">
          <span>Vorname</span>
          <input class="input" required disabled={!can('firstName')} bind:value={form.firstName} />
        </label>
        <label class="field">
          <span>Nachname</span>
          <input class="input" required disabled={!can('lastName')} bind:value={form.lastName} />
        </label>
        <label class="field">
          <span>Dienstgrad</span>
          <select class="input" required disabled={!can('rankId')} bind:value={form.rankId}>
            <option value="" disabled>Bitte wählen</option>
            {#each ranks as r (r.id)}
              <option value={r.id}>{r.name} ({r.short})</option>
            {/each}
          </select>
          {#if rankChanged && selectedRank && form.group === person.group}
            <p class="hint">
              Gruppe wird automatisch «{selectedRank.defaultGroup === 'kader'
                ? 'Kader'
                : 'Mannschaft'}».
            </p>
          {:else if !can('rankId')}
            <p class="hint">Den Dienstgrad ändert das Kader oder ein Admin.</p>
          {/if}
        </label>
        <label class="field">
          <span>Natelnummer</span>
          <input
            class="input"
            type="tel"
            autocomplete="tel"
            disabled={!can('phone')}
            bind:value={form.phone}
          />
        </label>
        <label class="field">
          <span>Geburtsdatum</span>
          <input
            class="input"
            type="date"
            min="1900-01-01"
            max={localToday()}
            disabled={!can('birthDate')}
            bind:value={form.birthDate}
          />
          <p class="hint">Sichtbar nur für die Person selbst, das Kader und die Admins.</p>
        </label>
        <label class="field">
          <span>Fahrberechtigung</span>
          <input
            class="input"
            placeholder="z.B. C1, TLF"
            disabled={!can('drivingLicense')}
            bind:value={form.drivingLicense}
          />
        </label>
        <label class="field">
          <span>Spezialisierung</span>
          <input
            class="input"
            placeholder="z.B. Atemschutz, Maschinist"
            disabled={!can('specialization')}
            bind:value={form.specialization}
          />
        </label>
        <label class="field">
          <span>{person.hasLogin ? 'E-Mail (Login)' : 'E-Mail'}</span>
          <input
            class="input"
            type="email"
            required={person.hasLogin}
            disabled={!can('email')}
            bind:value={form.email}
          />
          {#if !person.hasLogin}
            <p class="hint">Kontakt ohne Login. Mit E-Mail lässt sich eine Einladung schicken.</p>
          {:else if !can('email')}
            <p class="hint">Die E-Mail-Adresse ändert nur ein Admin.</p>
          {/if}
        </label>
        {#each fields as f (f.id)}
          <label class="field">
            <span>{f.name}</span>
            {#if f.type === 'boolean'}
              <select class="input" bind:value={values[f.id]}>
                <option value={null}>–</option>
                <option value={true}>Ja</option>
                <option value={false}>Nein</option>
              </select>
            {:else if f.type === 'select'}
              <select class="input" bind:value={values[f.id]}>
                <option value={null}>–</option>
                {#each f.options as o (o)}<option value={o}>{o}</option>{/each}
              </select>
            {:else if f.type === 'number'}
              <input class="input" type="number" step="any" bind:value={values[f.id]} />
            {:else if f.type === 'date'}
              <input class="input" type="date" bind:value={values[f.id]} />
            {:else}
              <input class="input" maxlength="500" bind:value={values[f.id]} />
            {/if}
          </label>
        {/each}
      </div>

      {#if can('group') && !onboarding}
        <h2 class="section-title">Admin</h2>
        <div class="card padded">
          <span class="muted">Gruppe</span>
          <div class="segmented">
            <button
              type="button"
              class={{ active: form.group === 'mannschaft' }}
              onclick={() => (form.group = 'mannschaft')}
            >
              Mannschaft
            </button>
            <button
              type="button"
              class={{ active: form.group === 'kader' }}
              onclick={() => (form.group = 'kader')}
            >
              Kader
            </button>
          </div>
          <p class="hint">Bei einem Wechsel des Dienstgrads wird die Gruppe neu gesetzt.</p>
        </div>
        <div class="card below">
          <label class="switch-row">
            <span>Admin-Recht</span>
            <input type="checkbox" class="switch" bind:checked={form.isAdmin} />
          </label>
          <label class="switch-row">
            <span>Konto aktiv</span>
            <input type="checkbox" class="switch" bind:checked={form.isActive} />
          </label>
        </div>

        {#if catalog.length > 0 && !form.isAdmin}
          <h2 class="section-title">Zusätzliche Rechte für diese Person</h2>
          <div class="card">
            {#each catalog as p (p.key)}
              <label class="switch-row">
                <span>{p.label}</span>
                <input
                  type="checkbox"
                  class="switch"
                  checked={grants.includes(p.key)}
                  onchange={() => toggleGrant(p.key)}
                />
              </label>
            {/each}
          </div>
          <p class="hint content">Gilt zusätzlich zu den Rechten der Gruppe.</p>
        {/if}
      {/if}

      <div class="content">
        {#if error}<p class="error-text" role="alert">{error}</p>{/if}
        <button class="btn btn-primary btn-block" disabled={busy}>Speichern</button>
        {#if !person.hasLogin && allowed('users.invite')}
          <button type="button" class="btn btn-text btn-block" onclick={removeContact}>
            Kontakt löschen
          </button>
        {/if}
      </div>
    </form>

    {#if !person.hasLogin && app.me?.isAdmin && accounts.length > 0}
      <h2 class="section-title">Zusammenführen</h2>
      <div class="content">
        <p class="hint">
          Hat sich diese Person schon mit eigenem Konto angemeldet? Dann geht der Kontakt im Konto
          auf: Termine, Präsenz, Chats und Bemerkungen wandern mit, leere Felder des Kontos werden
          ergänzt.
        </p>
        <label class="field">
          <span>Konto</span>
          <select class="input" bind:value={into}>
            <option value="" disabled>Bitte wählen</option>
            {#each accounts as a (a.id)}<option value={a.id}>{displayName(a)}</option>{/each}
          </select>
        </label>
        <button type="button" class="btn btn-outline btn-block" disabled={!into} onclick={merge}>
          Zusammenführen
        </button>
      </div>
    {/if}
  {:else if error}
    <p class="empty error-text">{error}</p>
  {/if}
</div>

{#if cropping}
  <AvatarCropper
    src={cropping.src}
    busy={uploading}
    onsave={saveAvatar}
    onclose={closeCropper}
    onfail={() => {
      // The browser cannot show this format: the server takes the middle
      if (cropping?.file) saveAvatar(null);
      else {
        showToast('Das Bild lässt sich nicht laden.', 'error');
        closeCropper();
      }
    }}
  />
{/if}

<style>
  .avatar-row {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 8px 16px;
  }

  .avatar-row .button-row {
    margin: 0;
  }

  .segmented {
    margin-top: 8px;
  }
</style>
