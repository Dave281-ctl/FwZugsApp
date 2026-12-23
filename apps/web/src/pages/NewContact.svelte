<script lang="ts">
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { navigate } from '../lib/router.svelte';
  import { app } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Person, Rank } from '../lib/types';

  /** A person without login, so the list of persons and the attendance are complete. */
  let ranks = $state<Rank[]>([]);
  let error = $state('');
  let busy = $state(false);
  let form = $state({
    firstName: '',
    lastName: '',
    rankId: '',
    phone: '',
    email: '',
    drivingLicense: '',
    specialization: '',
    birthDate: '',
  });

  $effect(() => {
    api
      .get<Rank[]>('/api/ranks')
      .then((r) => (ranks = r))
      .catch((err: unknown) => (error = errorMessage(err)));
  });

  /** Kader ranks only for the Kader (the server checks it too). */
  const choosable = $derived(
    ranks.filter(
      (r) => app.me?.isAdmin || app.me?.group === 'kader' || r.defaultGroup === 'mannschaft',
    ),
  );

  async function save(e: Event) {
    e.preventDefault();
    busy = true;
    error = '';
    const text = (s: string) => s.trim() || null;
    try {
      const created = await api.post<Person>('/api/people', {
        firstName: form.firstName,
        lastName: form.lastName,
        rankId: form.rankId,
        phone: text(form.phone),
        email: text(form.email),
        drivingLicense: text(form.drivingLicense),
        specialization: text(form.specialization),
        birthDate: text(form.birthDate),
      });
      showToast('Kontakt erfasst');
      navigate(`/personen/${created.id}`, { replace: true });
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="page">
  <TopBar title="Kontakt erfassen" back="/personen" />

  <p class="hint content">
    Für Personen ohne Login. Sie erscheinen in der Personenliste und in der Präsenzliste, werden in
    der App aber nicht benachrichtigt. Mit E-Mail-Adresse lässt sich später eine Einladung schicken.
  </p>

  <form class="content" onsubmit={save}>
    <label class="field">
      <span>Vorname</span>
      <input class="input" required maxlength="60" bind:value={form.firstName} />
    </label>
    <label class="field">
      <span>Nachname</span>
      <input class="input" required maxlength="60" bind:value={form.lastName} />
    </label>
    <label class="field">
      <span>Dienstgrad</span>
      <select class="input" required bind:value={form.rankId}>
        <option value="" disabled>Bitte wählen</option>
        {#each choosable as r (r.id)}
          <option value={r.id}>{r.name} ({r.short})</option>
        {/each}
      </select>
    </label>
    <label class="field">
      <span>Natelnummer</span>
      <input class="input" type="tel" maxlength="30" bind:value={form.phone} />
    </label>
    <label class="field">
      <span>E-Mail (freiwillig)</span>
      <input class="input" type="email" maxlength="200" bind:value={form.email} />
    </label>
    <label class="field">
      <span>Geburtsdatum (freiwillig)</span>
      <input class="input" type="date" min="1900-01-01" bind:value={form.birthDate} />
    </label>
    <label class="field">
      <span>Fahrberechtigung</span>
      <input class="input" placeholder="z.B. C1, TLF" bind:value={form.drivingLicense} />
    </label>
    <label class="field">
      <span>Spezialisierung</span>
      <input
        class="input"
        placeholder="z.B. Atemschutz, Maschinist"
        bind:value={form.specialization}
      />
    </label>
    {#if error}<p class="error-text">{error}</p>{/if}
    <button class="btn btn-primary btn-block" disabled={busy}>Erfassen</button>
  </form>
</div>
