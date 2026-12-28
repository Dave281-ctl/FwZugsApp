<script lang="ts">
  import PushHint from './components/PushHint.svelte';
  import TabBar from './components/TabBar.svelte';
  import Toast from './components/Toast.svelte';
  import { errorMessage, setUnauthorizedHandler } from './lib/api';
  import { drafts, watchChats } from './lib/chats.svelte';
  import { startLive } from './lib/live';
  import { startPush, syncPush } from './lib/push.svelte';
  import { match, navigate, route, startRouter } from './lib/router.svelte';
  import { app, can, loadConfig, loadMe, watchVersion } from './lib/state.svelte';
  import { showToast } from './lib/toast.svelte';
  import Attendance from './pages/Attendance.svelte';
  import Absences from './pages/Absences.svelte';
  import Calendar from './pages/Calendar.svelte';
  import Chat from './pages/Chat.svelte';
  import ChatInfo from './pages/ChatInfo.svelte';
  import Chats from './pages/Chats.svelte';
  import Devices from './pages/Devices.svelte';
  import EventDetail from './pages/EventDetail.svelte';
  import EventEdit from './pages/EventEdit.svelte';
  import Events from './pages/Events.svelte';
  import Home from './pages/Home.svelte';
  import Ical from './pages/Ical.svelte';
  import Invitations from './pages/Invitations.svelte';
  import Invite from './pages/Invite.svelte';
  import ListSettings from './pages/ListSettings.svelte';
  import Login from './pages/Login.svelte';
  import Me from './pages/Me.svelte';
  import Media from './pages/Media.svelte';
  import NewChat from './pages/NewChat.svelte';
  import Notifications from './pages/Notifications.svelte';
  import Onboarding from './pages/Onboarding.svelte';
  import People from './pages/People.svelte';
  import Person from './pages/Person.svelte';
  import PersonEdit from './pages/PersonEdit.svelte';
  import NewContact from './pages/NewContact.svelte';
  import Placeholder from './pages/Placeholder.svelte';
  import Search from './pages/Search.svelte';
  import Admin from './pages/admin/Admin.svelte';
  import AdminDevices from './pages/admin/AdminDevices.svelte';
  import Branding from './pages/admin/Branding.svelte';
  import Categories from './pages/admin/Categories.svelte';
  import CustomFields from './pages/admin/CustomFields.svelte';
  import EventTimes from './pages/admin/EventTimes.svelte';
  import KaderArea from './pages/admin/KaderArea.svelte';
  import Modules from './pages/admin/Modules.svelte';
  import NotesLog from './pages/admin/NotesLog.svelte';
  import Order from './pages/admin/Order.svelte';
  import Permissions from './pages/admin/Permissions.svelte';
  import Privacy from './pages/Privacy.svelte';
  import Push from './pages/admin/Push.svelte';
  import Ranks from './pages/admin/Ranks.svelte';
  import Todos from './pages/Todos.svelte';
  import System from './pages/admin/System.svelte';

  let fatal = $state('');

  startRouter();
  startPush();
  setUnauthorizedHandler(() => {
    app.me = null;
    showToast('Du wurdest abgemeldet.', 'error');
  });

  Promise.all([loadConfig(), loadMe()])
    .catch((err: unknown) => (fatal = errorMessage(err)))
    .finally(() => (app.ready = true));

  const invite = $derived(match<'token'>('/einladung/:token'));
  const todosOn = $derived(app.config?.modules.todos ?? false);
  const chatOn = $derived(app.config?.modules.chat ?? false);
  const inside = $derived(Boolean(app.me?.profileComplete && chatOn));

  $effect(() => {
    if (!inside) return;
    const stops = [watchChats(), startLive()];
    return () => stops.forEach((stop) => stop());
  });

  // A reload must not throw away what somebody is writing
  $effect(() =>
    watchVersion(
      () =>
        Object.values(drafts).some((text) => text.trim()) ||
        [...document.querySelectorAll<HTMLInputElement>('form input, form textarea')].some(
          (field) => field.value !== field.defaultValue,
        ),
    ),
  );

  const personId = $derived(app.me?.id);
  $effect(() => {
    if (personId) syncPush().catch(() => {});
  });

  const adminOnly = $derived(route.path.startsWith('/admin'));

  $effect(() => {
    if (app.me && (route.path === '/' || route.path === '/login'))
      navigate('/start', { replace: true });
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
{:else if !app.me.onboarded}
  <Onboarding />
{:else}
  {const person = $derived(match<'id'>('/personen/:id'))}
  {const personEdit = $derived(match<'id'>('/personen/:id/bearbeiten'))}
  {const eventEdit = $derived(match<'id'>('/termine/:id/bearbeiten'))}
  {const event = $derived(match<'id'>('/termine/:id'))}
  {const eventTodo = $derived(match<'id' | 'todo'>('/termine/:id/todo/:todo'))}
  {const todoPage = $derived(todosOn ? match<'id'>('/todos/:id') : null)}
  {const attendance = $derived(match<'id'>('/termine/:id/praesenz'))}
  {const eventMedia = $derived(match<'id'>('/termine/:id/medien'))}
  {const chat = $derived(chatOn ? match<'id'>('/chats/:id') : null)}
  {const chatMessage = $derived(
    chatOn ? match<'id' | 'message'>('/chats/:id/nachricht/:message') : null,
  )}
  {const chatInfo = $derived(chatOn ? match<'id'>('/chats/:id/info') : null)}
  {const chatMedia = $derived(chatOn ? match<'id'>('/chats/:id/medien') : null)}
  {const inChat = $derived(Boolean(chatMessage || (chat && chat.id !== 'neu')))}
  {#key route.path}
    {#if route.path === '/start'}
      <Home />
    {:else if route.path === '/termine'}
      <Events />
    {:else if route.path === '/termine/neu'}
      <EventEdit />
    {:else if eventEdit}
      <EventEdit id={eventEdit.id} />
    {:else if event}
      <EventDetail id={event.id} />
    {:else if eventTodo}
      <EventDetail id={eventTodo.id} todo={eventTodo.todo} />
    {:else if route.path === '/todos' && todosOn}
      <Todos />
    {:else if todoPage}
      <Todos target={todoPage.id} />
    {:else if attendance}
      <Attendance id={attendance.id} />
    {:else if route.path === '/kalender'}
      <Calendar />
    {:else if eventMedia && chatOn}
      <Media source="/api/events/{eventMedia.id}/media" back="/termine/{eventMedia.id}" />
    {:else if route.path === '/suche'}
      <Search />
    {:else if route.path === '/chats' && chatOn}
      <Chats />
    {:else if route.path === '/chats/neu' && chatOn}
      <NewChat />
    {:else if chatMessage}
      <Chat id={chatMessage.id} target={chatMessage.message} />
    {:else if chatInfo}
      <ChatInfo id={chatInfo.id} />
    {:else if chatMedia}
      <Media source="/api/chats/{chatMedia.id}/media" back="/chats/{chatMedia.id}" />
    {:else if chat}
      <Chat id={chat.id} />
    {:else if route.path === '/personen'}
      <People />
    {:else if route.path === '/personen/neu' && can('users.invite')}
      <NewContact />
    {:else if personEdit}
      <PersonEdit id={personEdit.id} />
    {:else if person}
      <Person id={person.id} />
    {:else if route.path === '/ich'}
      <Me />
    {:else if route.path === '/ich/datenschutz'}
      <Privacy />
    {:else if route.path === '/ich/geraete'}
      <Devices />
    {:else if route.path === '/ich/mitteilungen'}
      <Notifications />
    {:else if route.path === '/ich/ferien'}
      <Absences />
    {:else if route.path === '/ich/hilfe'}
      <Onboarding repeat />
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
    {:else if route.path === '/admin/zeiten'}
      <EventTimes />
    {:else if route.path === '/admin/kader-bereich'}
      <KaderArea />
    {:else if route.path === '/admin/module'}
      <Modules />
    {:else if route.path === '/admin/system'}
      <System />
    {:else if route.path === '/admin/push'}
      <Push />
    {:else if route.path === '/admin/branding'}
      <Branding />
    {:else if route.path === '/admin/geraete'}
      <AdminDevices />
    {:else}
      <Placeholder title="Nicht gefunden" text="Diese Seite gibt es nicht." />
    {/if}
  {/key}
  {#if !inChat}
    <TabBar />
    <PushHint />
  {/if}
{/if}

<Toast />
