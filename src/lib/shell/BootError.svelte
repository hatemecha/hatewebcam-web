<script lang="ts">
  import { m } from '../i18n/text.svelte';
</script>

<main class="boot-error">
  <h1>{m('No se pudo iniciar HateWebcam')}</h1>
  <p>
    {m(
      'Revisá que estés sirviendo el proyecto desde localhost/https y que existan los templates.',
    )}
  </p>
</main>

<style>
  .boot-error {
    max-width: 42rem;
    margin: 12vh auto;
    padding: 2rem;
    font-family: system-ui, sans-serif;
    line-height: 1.5;
  }
</style>
