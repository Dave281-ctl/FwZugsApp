<script lang="ts">
  import TabBar from './components/TabBar.svelte';
  import Toast from './components/Toast.svelte';
  import { errorMessage, setUnauthorizedHandler } from './lib/api';
  import { match, navigate, route, startRouter } from './lib/router.svelte';
  import { app, loadConfig, loadMe } from './lib/state.svelte';
  import { showToast } from './lib/toast.svelte';
  import Calendar from './pages/Calendar.svelte';
  import Devices from './pages/Devices.svelte';
  import EventDetail from './pages/EventDetail.svelte';
  import EventEdit from './pages/EventEdit.svelte';
  import Events from './pages/Events.svelte';
  import Ical from './pages/Ical.svelte';
  import Invitations from './pages/Invitations.svelte';
  import Invite from './pages/Invite.svelte';
  import ListSettings from './pages/ListSettings.svelte';
  import Login from './pages/Login.svelte';
  import Me from './pages/Me.svelte';
  import People from './pages/People.svelte';
  import Person from './pages/Person.svelte';
  import PersonEdit from './pages/PersonEdit.svelte';
  import Placeholder from './pages/Placeholder.svelte';
  import Admin from './pages/admin/Admin.svelte';
  import AdminDevices from './pages/admin/AdminDevices.svelte';
  import Branding from './pages/admin/Branding.svelte';
  import Categories from './pages/admin/Categories.svelte';
  import CustomFields from './pages/admin/CustomFields.svelte';
  import Modules from './pages/admin/Modules.svelte';
  import NotesLog from './pages/admin/NotesLog.svelte';
  import Order from './pages/admin/Order.svelte';
  import Permissions from './pages/admin/Permissions.svelte';
  import Ranks from './pages/admin/Ranks.svelte';

  let fatal = $state('');

  startRouter();
  setUnauthorizedHandler(() => {
    app.me = null;
    showToast('Du wurdest abgemeldet.', 'error');
  });

  Promise.all([loadConfig(), loadMe()])
    .catch((err: unknown) => (fatal = errorMessage(err)))
    .finally(() => (app.ready = true));

  const invite = $derived(match<'token'>('/einladung/:token'));
  const adminOnly = $derived(route.path.startsWith('/admin'));

  $effect(() => {
    if (app.me && (route.path === '/' || route.path === '/login'))
      navigate('/termine', { replace: true });
    if (app.me && adminOnly && !app.me.isAdmin) navigate('/ich', { replace: true });
  });
</script>

{#if fatal}
  <p class="empty error-text">{fatal}</p>
{:else if !app.ready}
  <p class="empty">…</p>
{:else if invite}
  {#key invite.token}<Invite token={invite.token} />{/key}
{:else if !app.me}
  <Login />
{:else if !app.me.profileComplete}
  <PersonEdit id={app.me.id} onboarding />
{:else}
  {@const person = match<'id'>('/personen/:id')}
  {@const personEdit = match<'id'>('/personen/:id/bearbeiten')}
  {@const eventEdit = match<'id'>('/termine/:id/bearbeiten')}
  {@const event = match<'id'>('/termine/:id')}
  {#key route.path}
    {#if route.path === '/termine'}
      <Events />
    {:else if route.path === '/termine/neu'}
      <EventEdit />
    {:else if eventEdit}
      <EventEdit id={eventEdit.id} />
    {:else if event}
      <EventDetail id={event.id} />
    {:else if route.path === '/kalender'}
      <Calendar />
    {:else if route.path === '/chats' && app.config?.modules.chat}
      <Placeholder title="Chats" text="Die Chats folgen in einem späteren Schritt." />
    {:else if route.path === '/personen'}
      <People />
    {:else if personEdit}
      <PersonEdit id={personEdit.id} />
    {:else if person}
      <Person id={person.id} />
    {:else if route.path === '/ich'}
      <Me />
    {:else if route.path === '/ich/geraete'}
      <Devices />
    {:else if route.path === '/ich/terminliste'}
      <ListSettings />
    {:else if route.path === '/ich/kalender-abo'}
      <Ical />
    {:else if route.path === '/einladen'}
      <Invitations />
    {:else if route.path === '/admin'}
      <Admin />
    {:else if route.path === '/admin/benutzer'}
      <People admin />
    {:else if route.path === '/admin/reihenfolge'}
      <Order />
    {:else if route.path === '/admin/dienstgrade'}
      <Ranks />
    {:else if route.path === '/admin/kategorien'}
      <Categories />
    {:else if route.path === '/admin/zusatzfelder'}
      <CustomFields />
    {:else if route.path === '/admin/bemerkungen'}
      <NotesLog />
    {:else if route.path === '/admin/rechte'}
      <Permissions />
    {:else if route.path === '/admin/module'}
      <Modules />
    {:else if route.path === '/admin/branding'}
      <Branding />
    {:else if route.path === '/admin/geraete'}
      <AdminDevices />
    {:else}
      <Placeholder title="Nicht gefunden" text="Diese Seite gibt es nicht." />
    {/if}
  {/key}
  <TabBar />
{/if}

<Toast />
