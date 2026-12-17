<script lang="ts">
  import { m } from '../i18n/text.svelte.ts';
  import type { Locale } from './shell-bridge.ts';
  import { shellState } from './shell-store';
  import type { ShellAdapter } from './types';

  let { adapter }: { adapter: ShellAdapter } = $props();

  function handleLocaleChange(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    adapter.setLocale(select.value as Locale);
  }
</script>

<div class="brand-block">
  <div class="logo">HATEWEBCAM</div>
</div>
<div class="mode-switch" role="tablist" aria-label={m('Modo de trabajo')}>
  <button
    type="button"
    class="mode-tab"
    class:is-active={$shellState.mode === 'camera'}
    id="btnWebcamMode"
    role="tab"
    aria-selected={$shellState.mode === 'camera'}
    onclick={() => adapter.setSourceMode('camera')}
  >
    <i class="fa-solid fa-camera" aria-hidden="true"></i>Webcam
  </button>
  <button
    type="button"
    class="mode-tab"
    class:is-active={$shellState.mode === 'video'}
    id="btnVideoMode"
    role="tab"
    aria-selected={$shellState.mode === 'video'}
    onclick={() => adapter.setSourceMode('video')}
  >
    <i class="fa-solid fa-film" aria-hidden="true"></i>Video
  </button>
</div>
<div class="header-actions">
  <div
    class="header-video-actions video-only"
    class:hidden={$shellState.mode !== 'video'}
  >
    <button
      type="button"
      class="btn primary header-export-btn"
      id="btnHeaderExportVideo"
      aria-label={m('Exportar video')}
      disabled={!$shellState.exportEnabled}
      onclick={() => adapter.startVideoExport()}
    >
      <i class="fa-solid fa-download"></i>
      {m('Exportar')}
    </button>
  </div>
  <label class="language-control" for="languageSelect">
    <span class="visually-hidden">{m('Idioma')}</span>
    <select
      id="languageSelect"
      aria-label={m('Idioma')}
      value={$shellState.locale}
      onchange={handleLocaleChange}
    >
      <option value="es">ES</option>
      <option value="en">EN</option>
    </select>
  </label>
  <nav class="header-links" aria-label={m('Enlaces del proyecto')}>
    <a
      href="https://github.com/hatemecha/hatewebcam-web"
      target="_blank"
      rel="noopener noreferrer"
      title={m('Repositorio en GitHub')}
      aria-label={m('Repositorio en GitHub')}
    >
      <svg
        class="github-mark"
        viewBox="0 0 16 16"
        width="16"
        height="16"
        aria-hidden="true"
      >
        <path
          fill="currentColor"
          d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8"
        />
      </svg>
    </a>
  </nav>
</div>
