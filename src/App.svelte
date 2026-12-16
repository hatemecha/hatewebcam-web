<script lang="ts">
  import type { AppAdapters } from './lib/app-adapters';
  import { shellState } from './lib/shell/shell-store';
  import SkipLink from './lib/shell/SkipLink.svelte';
  import AppHeader from './lib/shell/AppHeader.svelte';
  import PreviewPlaceholder from './lib/preview/PreviewPlaceholder.svelte';
  import CaptureStatusChrome from './lib/capture/CaptureStatusChrome.svelte';
  import MobileHud from './lib/capture/MobileHud.svelte';
  import CaptureBar from './lib/capture/CaptureBar.svelte';
  import VideoEditor from './lib/editor/VideoEditor.svelte';
  import CameraSourcePanel from './lib/webcam/CameraSourcePanel.svelte';
  import EffectsControls from './lib/webcam/EffectsControls.svelte';
  import ExportModal from './lib/modals/ExportModal.svelte';
  import CaptureModal from './lib/modals/CaptureModal.svelte';

  let { adapters }: { adapters: AppAdapters } = $props();
</script>

<div id="skipLinkMount" data-i18n-owner="svelte" style="display: contents">
  <SkipLink />
</div>
<!-- Header -->
<header class="header-bar" id="appHeaderMount" data-i18n-owner="svelte">
  <AppHeader adapter={adapters.shell} />
</header>

<div class="app-container">
  <!-- Preview -->
  <main class="preview-area">
    <div class="preview-wrapper" id="previewWrapper" tabindex="-1">
      <video
        id="videoElement"
        class="preview-source-video"
        autoplay
        playsinline
        muted
      ></video>
      <canvas id="previewCanvas"></canvas>
      <div
        id="previewPlaceholderMount"
        data-i18n-owner="svelte"
        style="display: contents"
      >
        <PreviewPlaceholder actions={adapters.placeholder} />
      </div>
      <div
        id="captureStatusMount"
        data-i18n-owner="svelte"
        style="display: contents"
      >
        <CaptureStatusChrome />
      </div>
      <div
        id="mobileHudMount"
        data-i18n-owner="svelte"
        style="display: contents"
      >
        <MobileHud adapter={adapters.mobile} />
      </div>
    </div>
    <div
      id="captureBarMount"
      data-i18n-owner="svelte"
      style="display: contents"
    >
      <CaptureBar adapter={adapters.capture} />
    </div>
    <div
      id="videoEditorTemplateSlot"
      data-i18n-owner="svelte"
      style="display: contents"
    >
      <VideoEditor projects={adapters.projects} effects={adapters.effects} />
    </div>
  </main>
  <!-- Controls -->
  <aside class="control-panel" id="controlPanel">
    <div
      id="cameraSourceMount"
      data-i18n-owner="svelte"
      style="display: contents"
    >
      <CameraSourcePanel adapter={adapters.camera} />
    </div>
    {#if $shellState.mode === 'camera'}
      <div id="effectsControlsSlot" data-i18n-owner="svelte">
        <EffectsControls adapter={adapters.effects} />
      </div>
    {/if}
  </aside>
</div>

<div id="exportModalTemplateSlot" data-i18n-owner="svelte">
  <ExportModal adapter={adapters.exportModal} />
</div>

<div id="captureModalTemplateSlot" data-i18n-owner="svelte">
  <CaptureModal adapter={adapters.captureModal} />
</div>
