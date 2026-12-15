<script lang="ts">
  import TopBar from '../components/TopBar.svelte';
  import { app } from '../lib/state.svelte';
</script>

<div class="page">
  <TopBar title="Datenschutz" back="/ich" />

  <div class="content">
    <h2>Wo deine Daten liegen</h2>
    <p>
      Auf dem eigenen Server der Feuerwehr, nicht bei einem Anbieter im Internet. Verlassen müssen
      ihn nur Mails und Push-Mitteilungen. Push läuft über die Dienste von Google, Apple, Mozilla
      oder Microsoft; der Inhalt ist dabei verschlüsselt.
    </p>

    <h2>Wer was lesen kann</h2>
    <p>
      Einzelchats und Gruppen sehen in der App nur ihre Mitglieder, auch der Admin nicht. Die Chats
      sind aber <strong>nicht Ende-zu-Ende-verschlüsselt</strong>: Wer den Server betreibt, hat
      technisch Zugriff auf die Datenbank, die Dateien und die Backups. Für Vertrauliches ist die
      App nicht gedacht.
    </p>
    <p>Bemerkungen, die das Kader über dich festhält, darfst du einsehen. Frag dafür den Admin.</p>

    <h2>Was gelöscht wird</h2>
    <ul>
      <li>
        <strong>Nach 2 Jahren:</strong> Termine mit allem, was dazugehört, Nachrichten, Fotos und Dateien.
        Was du behalten willst, sicherst du vorher selbst.
      </li>
      <li><strong>Nach 30 Tagen:</strong> Präsenzlisten.</li>
      <li><strong>Nach 90 Tagen:</strong> Protokoll der Anmeldungen und IP-Adressen.</li>
      <li>
        In den Backups bleibt Gelöschtes noch, bis auch diese gelöscht werden (üblicherweise 30
        Tage).
      </li>
    </ul>
    <p>Dein Profil bleibt, bis der Admin es entfernt.</p>

    <h2>Fotos</h2>
    <p>
      In Fotos kann der Aufnahmeort stecken. Wer das Original herunterlädt, sieht ihn. Auf dem
      iPhone lässt sich der Ort beim Auswählen unter «Optionen» weglassen.
    </p>

    <p class="muted version">Version {app.config?.version} · Open Source (MIT)</p>
  </div>
</div>

<style>
  h2 {
    margin: 24px 0 8px;
    font-size: 1.1rem;
  }

  p,
  li {
    line-height: 1.5;
  }

  ul {
    padding-left: 20px;
  }

  li {
    margin-bottom: 8px;
  }

  .version {
    margin-top: 32px;
    text-align: center;
  }
</style>
