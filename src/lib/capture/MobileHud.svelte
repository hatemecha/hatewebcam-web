<script lang="ts">
  import { m } from '../i18n/text.svelte.ts';
  import { t } from '../i18n/text.svelte';
  import {
    captureStatusChannel,
    type StatusMessage,
  } from '../../presentation/status-channel.ts';
  import { onMount } from 'svelte';
  import {
    FACE_LABEL_MODE_OPTIONS,
    PALETTE_COLORS,
    type ImagePresetName,
  } from '../webcam/panel-state';
  import { webcamPanel } from '../webcam/panel-store';
  import { cameraSourceState } from '../webcam/camera-source-store';
  import { colorPickFeedback } from '../webcam/color-pick-feedback';
  import { detectorChips } from '../preview/chips-store';
  import { captureChrome } from './session-store';
  import type { MobileHudAdapter } from './types';
  import type { DetectorKind } from '../webcam/types';
  import type { MessageKey } from '../i18n/catalog';

  let { adapter }: { adapter: MobileHudAdapter } = $props();

  const panel = $derived($webcamPanel);
  const chrome = $derived($captureChrome);
  const camera = $derived($cameraSourceState);
  let sheetOpen = $state(false);

  const presets: ReadonlyArray<{ id: ImagePresetName; label: MessageKey }> = [
    { id: 'natural', label: 'Natural' },
    { id: 'vivid', label: 'Vivo' },
    { id: 'cinema', label: 'Cine' },
    { id: 'bw', label: 'B/N' },
  ];

  const detectors: ReadonlyArray<{
    kind: DetectorKind;
    id: string;
    icon: string;
    label: MessageKey;
    short?: MessageKey;
  }> = [
    {
      kind: 'face',
      id: 'btnMobileFaceToggle',
      icon: 'fa-scan-face',
      label: 'Caras',
    },
    {
      kind: 'blink',
      id: 'btnMobileBlinkToggle',
      icon: 'fa-eye',
      label: 'Pestañeos',
      short: 'Ojos',
    },
    {
      kind: 'blob',
      id: 'btnMobileBlobToggle',
      icon: 'fa-droplet',
      label: 'Color',
    },
  ];

  const faceStyles = [
    { id: 'box', label: 'Recuadro' },
    { id: 'blur', label: 'Desenfoque' },
    { id: 'both', label: 'Ambos' },
  ] as const;

  const sliders = [
    { key: 'exposure', label: 'Exposición', min: -100, max: 100, base: 0 },
    { key: 'contrast', label: 'Contraste', min: 50, max: 180, base: 100 },
    { key: 'saturation', label: 'Saturación', min: 0, max: 200, base: 100 },
    { key: 'temperature', label: 'Temperatura', min: -100, max: 100, base: 0 },
  ] as const;

  const timerSteps = [0, 5, 10] as const;

  onMount(() =>
    captureChrome.subscribe((value) => {
      if (value.mobileFxOpen !== sheetOpen) sheetOpen = value.mobileFxOpen;
    }),
  );

  $effect(() => {
    if (!sheetOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') adapter.closeEffects();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // The status bar of the desktop capture bar is hidden on phones, so errors
  // get their own short-lived message above the effects.
  let toast = $state<StatusMessage | null>(null);
  $effect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = captureStatusChannel.subscribe((message) => {
      clearTimeout(timer);
      if (message?.type === 'error') {
        toast = message;
        timer = setTimeout(() => (toast = null), 6000);
      } else {
        toast = null;
      }
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  });

  const busy = $derived({
    blob: false,
    face: panel.detectors.faceBusy,
    blink: panel.detectors.blinkBusy,
  });

  const faceStyle = $derived(
    panel.faceShowBox && panel.faceShowBlur
      ? 'both'
      : panel.faceShowBlur
        ? 'blur'
        : 'box',
  );

  const timer = $derived(panel.image.captureTimerSeconds);
  const showFxStrip = $derived(
    chrome.cameraRunning && !chrome.recording && !chrome.countdownActive,
  );
  const showFaceRow = $derived(showFxStrip && panel.detectors.face);
  const showColorRow = $derived(showFxStrip && panel.detectors.blob);
  const targetColor = $derived(panel.detectorOptions.blob?.targetColor ?? '');
  const pickHint = $derived($colorPickFeedback.quick);
  // What each running detector sees right now. Without it there is no way to
  // tell "nothing found" from "not working".
  const running = $derived(
    detectors.filter(
      ({ kind }) =>
        panel.detectors[kind] &&
        !busy[kind] &&
        $detectorChips[kind].state !== 'off',
    ),
  );

  function checkedValue(event: Event): boolean {
    return (event.currentTarget as HTMLInputElement).checked;
  }

  function inputValue(event: Event): string {
    return (event.currentTarget as HTMLInputElement).value;
  }

  function nextTimer() {
    const index = timerSteps.indexOf(timer as (typeof timerSteps)[number]);
    adapter.setCaptureTimer(timerSteps[(index + 1) % timerSteps.length]);
  }

  function setFaceStyle(style: (typeof faceStyles)[number]['id']) {
    // Turn the new flag on first: the detector never allows both off.
    if (style === 'box') {
      adapter.setFaceVisual('box', true);
      adapter.setFaceVisual('blur', false);
    } else if (style === 'blur') {
      adapter.setFaceVisual('blur', true);
      adapter.setFaceVisual('box', false);
    } else {
      adapter.setFaceVisual('box', true);
      adapter.setFaceVisual('blur', true);
    }
  }

  function sliderValue(key: (typeof sliders)[number]['key']): number {
    return panel.image[key];
  }

  function signed(value: number, base: number): string {
    const delta = value - base;
    return delta > 0 ? `+${delta}` : String(delta);
  }

  const progress = $derived({
    blob: 0,
    face: panel.detectors.faceProgress,
    blink: panel.detectors.blinkProgress,
  });

  // While the model downloads the label counts up; tapping again cancels.
  function detectorLabel(
    kind: DetectorKind,
    label: MessageKey,
    short?: MessageKey,
  ): string {
    if (!busy[kind]) return m(short ?? label);
    const percent = Math.floor(progress[kind] * 100);
    return percent > 0 && percent < 100 ? `${percent}%` : '…';
  }
</script>

{#snippet swatches(
  color: string,
  label: MessageKey,
  inputId: string,
  choose: (_next: string) => void,
  disabled: boolean,
)}
  <div class="m-swatches" role="group" aria-label={m(label)}>
    {#each PALETTE_COLORS as swatch (swatch)}
      <button
        type="button"
        class={['m-swatch', { 'is-selected': color.toLowerCase() === swatch }]}
        style:--swatch-color={swatch}
        aria-label={m('Usar color {color}', { color: swatch })}
        aria-pressed={color.toLowerCase() === swatch}
        {disabled}
        onclick={() => choose(swatch)}
      ></button>
    {/each}
    <label
      class={[
        'm-swatch m-swatch-custom',
        {
          'is-selected': !PALETTE_COLORS.some(
            (swatch) => swatch === color.toLowerCase(),
          ),
        },
      ]}
      style:--swatch-color={color || null}
      title={m('Personalizado')}
    >
      <span class="visually-hidden">{m('Personalizado')}</span>
      <input
        type="color"
        id={inputId}
        value={color || '#00c853'}
        {disabled}
        oninput={(event) => choose(inputValue(event))}
      />
    </label>
  </div>
{/snippet}

<div
  class="mobile-hud"
  id="mobileHud"
  aria-label={m('Controles rápidos para mobile')}
>
  {#if showFxStrip}
    <div class="m-rail" role="toolbar" aria-label={m('Herramientas')}>
      <div class="m-rail-group">
        {#if camera.canSwitchFacing}
          <button
            type="button"
            class="m-rail-btn"
            id="btnMobileSwitchCamera"
            aria-label={m('Cambiar cámara')}
            disabled={camera.selectDisabled}
            onclick={() => adapter.switchCamera()}
          >
            <i class="fa-solid fa-switch-camera" aria-hidden="true"></i>
            <span>{m('Cambiar')}</span>
          </button>
        {/if}
        {#if camera.frontFacing}
          <button
            type="button"
            class={['m-rail-btn', { 'is-active': camera.previewMirrored }]}
            id="btnMobileMirror"
            aria-pressed={camera.previewMirrored}
            title={m(
              'Ver la cámara frontal como un espejo. Las fotos y videos se guardan sin espejar.',
            )}
            onclick={() => adapter.toggleMirror()}
          >
            <i class="fa-solid fa-flip-horizontal" aria-hidden="true"></i>
            <span>{m('Espejo')}</span>
          </button>
        {/if}
        <button
          type="button"
          class={['m-rail-btn', { 'is-active': timer > 0 }]}
          id="btnMobileTimer"
          aria-label={timer > 0
            ? m('Temporizador de foto: {seconds} segundos', { seconds: timer })
            : m('Temporizador de foto: apagado')}
          disabled={chrome.lockCaptureSettings}
          onclick={nextTimer}
        >
          <i class="fa-solid fa-timer" aria-hidden="true"></i>
          <span aria-hidden="true"
            >{timer > 0 ? `${timer} s` : m('Demora')}</span
          >
        </button>
      </div>
      <div class="m-rail-group" role="group" aria-label={m('Detectores')}>
        {#each detectors as detector (detector.kind)}
          <button
            type="button"
            class={[
              'm-rail-btn',
              {
                'is-active': panel.detectors[detector.kind],
                'is-busy': busy[detector.kind],
              },
            ]}
            id={detector.id}
            aria-label={m(detector.label)}
            aria-pressed={panel.detectors[detector.kind]}
            aria-busy={busy[detector.kind]}
            disabled={chrome.lockDetectors && !busy[detector.kind]}
            onclick={() =>
              adapter.toggleDetector(
                detector.kind,
                !panel.detectors[detector.kind],
              )}
          >
            <i class={['fa-solid', detector.icon]} aria-hidden="true"></i>
            <span
              >{detectorLabel(
                detector.kind,
                detector.label,
                detector.short,
              )}</span
            >
          </button>
        {/each}
      </div>
    </div>
  {/if}

  {#if showFxStrip && running.length > 0}
    <ul
      class="m-status"
      id="mobileDetectorStatus"
      aria-label={m('Estado de detectores')}
    >
      {#each running as detector (detector.kind)}
        <li data-state={$detectorChips[detector.kind].state}>
          {$detectorChips[detector.kind].text}
        </li>
      {/each}
    </ul>
  {/if}

  <div class={['m-fx', { hidden: !showFxStrip }]} id="mobileFxStrip">
    {#if toast}
      <div class="m-toast" id="mobileToast" role="alert">
        {t(toast.key, toast.values)}
      </div>
    {/if}
    {#if pickHint}
      <div
        class="m-toast m-hint"
        id="mobilePickHint"
        data-type={pickHint.type}
        role="status"
      >
        {t(pickHint.message)}
      </div>
    {/if}
    {#if showFaceRow}
      <div class="m-context" id="mobileFaceRow">
        <div
          class="seg m-seg"
          role="radiogroup"
          aria-label={m('Cómo marcar las caras')}
        >
          {#each faceStyles as style (style.id)}
            <button
              type="button"
              role="radio"
              class={['seg-btn', { 'is-active': faceStyle === style.id }]}
              aria-checked={faceStyle === style.id}
              data-face-style={style.id}
              disabled={chrome.lockDetectors}
              onclick={() => setFaceStyle(style.id)}>{m(style.label)}</button
            >
          {/each}
        </div>
      </div>
    {/if}
    {#if showColorRow}
      <div class="m-context m-context-color" id="mobileColorRow">
        <button
          type="button"
          class={['m-context-btn', { 'is-active': pickHint?.type === 'info' }]}
          id="btnMobileColorPick"
          aria-label={m('Elegir color en el video')}
          disabled={!chrome.blobEnabled || chrome.lockDetectors}
          onclick={() => adapter.pickColor()}
        >
          <i class="fa-solid fa-eyedropper" aria-hidden="true"></i>
        </button>
        {@render swatches(
          targetColor,
          'Color a seguir',
          'inpMobileTargetColor',
          (color) => adapter.setTargetColor(color),
          !chrome.blobEnabled || chrome.lockDetectors,
        )}
      </div>
    {/if}
    <div class="m-looks" role="radiogroup" aria-label={m('Aspecto')}>
      {#each presets as preset (preset.id)}
        <button
          type="button"
          role="radio"
          class={[
            'm-look-btn',
            { 'is-active': panel.activePreset === preset.id },
          ]}
          data-mobile-preset={preset.id}
          aria-checked={panel.activePreset === preset.id}
          onclick={() => adapter.applyPreset(preset.id)}
        >
          <span class={['m-look', `m-look-${preset.id}`]} aria-hidden="true"
          ></span>
          <span>{m(preset.label)}</span>
        </button>
      {/each}
    </div>
  </div>

  <div
    class={['mobile-fx-backdrop', { hidden: !sheetOpen }]}
    id="mobileFxBackdrop"
    aria-hidden="true"
    onclick={() => adapter.closeEffects()}
  ></div>
  <div
    class={['mobile-fx-panel', { hidden: !sheetOpen }]}
    id="mobileFxPanel"
    role="dialog"
    aria-modal="false"
    aria-labelledby="mobileFxTitle"
  >
    <div class="mobile-fx-header">
      <h2 id="mobileFxTitle">{m('Ajustes')}</h2>
      <button
        type="button"
        class="mobile-fx-close"
        id="btnMobileFxClose"
        aria-label={m('Cerrar ajustes')}
        onclick={() => adapter.closeEffects()}
      >
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </div>

    <section class="m-sheet-group" aria-labelledby="mobileImageTitle">
      <div class="m-sheet-title">
        <h3 id="mobileImageTitle">{m('Imagen')}</h3>
        <button
          type="button"
          class="m-text-btn"
          id="btnMobileResetImage"
          onclick={() => adapter.resetImage()}>{m('Restablecer')}</button
        >
      </div>
      {#each sliders as slider (slider.key)}
        <label class="m-slider">
          <span class="m-slider-label">
            <span>{m(slider.label)}</span>
            <output>{signed(sliderValue(slider.key), slider.base)}</output>
          </span>
          <input
            type="range"
            id={`sldMobile-${slider.key}`}
            min={slider.min}
            max={slider.max}
            step="1"
            value={sliderValue(slider.key)}
            oninput={(event) =>
              adapter.setImageNumber(
                slider.key,
                parseInt(inputValue(event), 10),
              )}
          />
        </label>
      {/each}
    </section>

    <section class="m-sheet-group" aria-labelledby="mobileFaceTitle">
      <div class="m-sheet-title">
        <h3 id="mobileFaceTitle">{m('Caras')}</h3>
      </div>
      <span class="m-field-caption">{m('Color del recuadro')}</span>
      {@render swatches(
        panel.faceColor,
        'Paleta de caras',
        'inpMobileFaceColor',
        (color) => adapter.setFaceColor(color),
        false,
      )}
      <span class="m-field-caption">{m('Etiqueta sobre el recuadro')}</span>
      <div
        class="seg m-seg"
        role="radiogroup"
        aria-label={m('Etiqueta sobre el recuadro')}
      >
        {#each FACE_LABEL_MODE_OPTIONS as mode (mode.id)}
          <button
            type="button"
            role="radio"
            class={[
              'seg-btn',
              { 'is-active': panel.faceLabelMode === mode.id },
            ]}
            aria-checked={panel.faceLabelMode === mode.id}
            onclick={() => adapter.setFaceLabelMode(mode.id)}
            >{m(mode.label)}</button
          >
        {/each}
      </div>
      {#if panel.faceLabelMode === 'text'}
        <input
          type="text"
          id="inpMobileFaceLabel"
          class="m-text-input"
          maxlength="28"
          placeholder={m('Texto del recuadro')}
          aria-label={m('Texto del recuadro')}
          value={panel.faceLabel}
          oninput={(event) => adapter.setFaceLabel(inputValue(event))}
          onblur={(event) => adapter.commitFaceLabel(inputValue(event))}
        />
      {/if}
    </section>

    <section class="m-sheet-group" aria-labelledby="mobileColorTitle">
      <div class="m-sheet-title">
        <h3 id="mobileColorTitle">{m('Color')}</h3>
      </div>
      <span class="m-field-caption">{m('Color del recuadro')}</span>
      {@render swatches(
        panel.blobColor,
        'Paleta de objetos',
        'inpMobileBlobColor',
        (color) => adapter.setBlobColor(color),
        false,
      )}
    </section>

    <section class="m-sheet-group" aria-labelledby="mobileCaptureTitle">
      <div class="m-sheet-title">
        <h3 id="mobileCaptureTitle">{m('Captura')}</h3>
      </div>
      <label class="m-switch">
        <span>{m('Sonido de obturador')}</span>
        <input
          type="checkbox"
          role="switch"
          id="chkMobileShutterSound"
          checked={panel.image.shutterSound}
          onchange={(event) => adapter.setShutterSound(checkedValue(event))}
        />
      </label>
    </section>
  </div>

  <div class="mobile-hud-bottom">
    <button
      type="button"
      class={['mobile-dock-btn', { 'is-active': sheetOpen }]}
      id="btnMobileEffectsDock"
      aria-controls="mobileFxPanel"
      aria-expanded={sheetOpen}
      disabled={chrome.previewOpen}
      onclick={() => adapter.toggleEffects()}
    >
      <span class="mobile-dock-ring" aria-hidden="true">
        <i class="fa-solid fa-sliders"></i>
      </span>
      <span>{m('Ajustes')}</span>
    </button>
    <button
      type="button"
      class={['mobile-shutter', { 'is-countdown': chrome.countdownActive }]}
      id="btnMobileTakePhoto"
      aria-label={chrome.countdownActive
        ? m('Cancelar temporizador de foto')
        : m('Sacar foto')}
      disabled={(!chrome.cameraRunning ||
        chrome.recording ||
        chrome.previewOpen) &&
        !chrome.countdownActive}
      onclick={() => adapter.takePhoto()}
    >
      {#if chrome.countdownActive}
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      {/if}
    </button>
    <button
      type="button"
      class={['mobile-record', { 'is-recording': chrome.recording }]}
      id="btnMobileRecord"
      aria-label={chrome.recording ? m('Detener grabación') : m('Grabar video')}
      disabled={(!chrome.cameraRunning && !chrome.recording) ||
        chrome.previewOpen ||
        chrome.countdownActive}
      onclick={() => adapter.toggleRecording()}
    >
      <span class="mobile-record-mark" aria-hidden="true"></span>
      <span class="mobile-record-label" aria-hidden="true"
        >{chrome.recording ? m('Detener') : m('Video')}</span
      >
    </button>
  </div>
</div>
