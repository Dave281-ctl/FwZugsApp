<script lang="ts">
  import ListLink from '../../components/ListLink.svelte';
  import TopBar from '../../components/TopBar.svelte';
</script>

<div class="page">
  <TopBar title="Admin-Bereich" back="/ich" />

  <h2 class="section-title">Personen</h2>
  <div class="card">
    <ListLink
      href="/admin/benutzer"
      icon="people"
      label="Benutzer"
      hint="Gruppe, Admin-Recht, Rechte, deaktivieren"
    />
    <ListLink href="/einladen" icon="invite" label="Einladungen" />
    <ListLink href="/admin/reihenfolge" icon="sort" label="Reihenfolge der Personen" />
    <ListLink href="/admin/geraete" icon="devices" label="Geräte" hint="Abmelden oder löschen" />
  </div>

  <h2 class="section-title">Organisation</h2>
  <div class="card">
    <ListLink href="/admin/dienstgrade" icon="rank" label="Dienstgrade" />
    <ListLink href="/admin/rechte" icon="lock" label="Rechte der Gruppen" />
    <ListLink href="/admin/module" icon="modules" label="Module und Standards" />
    <ListLink href="/admin/branding" icon="palette" label="Branding" hint="Name, Farben, Logo" />
  </div>
</div>
