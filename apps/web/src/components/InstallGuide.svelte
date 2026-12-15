<script lang="ts">
  import { install, installApp, isIos, isMobile } from '../lib/push.svelte';
</script>

{#if isIos()}
  <ol>
    <li>Öffne diese Seite in <strong>Safari</strong>.</li>
    <li>Tippe auf <strong>Teilen</strong> (das Viereck mit dem Pfeil nach oben).</li>
    <li>Wähle <strong>Zum Home-Bildschirm</strong> und dann <strong>Hinzufügen</strong>.</li>
    <li>Öffne die App vom Home-Bildschirm und melde dich dort nochmals an.</li>
  </ol>
{:else if install.possible}
  <p>Mit der App auf dem Startbildschirm bist du mit einem Tipp drin.</p>
  <button type="button" class="btn btn-primary" onclick={installApp}>App installieren</button>
{:else if isMobile()}
  <ol>
    <li>Öffne das <strong>Menü</strong> des Browsers (⋮).</li>
    <li>Wähle <strong>App installieren</strong> oder <strong>Zum Startbildschirm</strong>.</li>
    <li>Öffne die App vom Startbildschirm.</li>
  </ol>
{:else}
  <p>
    Am meisten bringt dir die App auf dem Natel: Öffne dort diese Adresse und füge sie zum
    Startbildschirm hinzu.
  </p>
{/if}

<style>
  ol {
    margin: 0;
    padding-left: 1.4em;
    text-align: left;
  }

  li + li {
    margin-top: 8px;
  }

  p {
    margin: 0 0 12px;
  }
</style>
