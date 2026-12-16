<script lang="ts">
  import { m } from '../i18n/text.svelte';
  import { editorState } from './editor-store';
  import EffectsControls from '../webcam/EffectsControls.svelte';
  import type { WebcamControlsAdapter } from '../webcam/types';

  let { effects }: { effects: WebcamControlsAdapter } = $props();
</script>

<div
  class="panel-section inspector-adjust-empty"
  class:hidden={$editorState.hasSource}
  id="inspectorAdjustNoVideo"
>
  <div class="help-text">
    {m(
      'Importá un video para empezar. Los ajustes aparecen cuando seleccionás un clip de efecto en la timeline.',
    )}
  </div>
</div>
<div
  class="panel-section inspector-adjust-empty"
  class:hidden={!$editorState.hasSource || Boolean($editorState.clip)}
  id="inspectorAdjustNoClip"
>
  <div class="help-text">
    {m('Seleccioná un clip en la timeline para editar sus opciones acá.')}
  </div>
  <ol class="inspector-adjust-steps">
    <li>
      {m(
        'Arrastrá Look, Visual FX, Color, Caras u Ojos desde la barra de arriba.',
      )}
    </li>
    <li>{m('Hacé click en el clip para abrir sus ajustes.')}</li>
    <li>{m('Usá la pestaña Clip si querés cambiar solo la duración.')}</li>
  </ol>
  <div class="help-text section-note">
    {m('Los cambios se aplican al instante; no hace falta guardar nada.')}
  </div>
</div>
<div
  id="inspectorAdjustmentsHost"
  class:hidden={!$editorState.hasSource || !$editorState.clip}
  class:is-visual-fx={$editorState.visualFxSelected}
>
  <div
    id="visualFxInspectorHost"
    class="visual-fx-inspector"
    class:hidden={!$editorState.visualFxSelected}
  ></div>
  <div
    class="status-msg visual-fx-status"
    class:is-active={Boolean($editorState.visualFxStatus)}
    id="visualFxStatus"
    role="status"
  >
    {$editorState.visualFxStatus ? m($editorState.visualFxStatus) : ''}
  </div>
  {#if $editorState.mode === 'video'}
    <div
      id="effectsControlsSlot"
      class="is-contextual"
      data-i18n-owner="svelte"
    >
      <EffectsControls adapter={effects} />
    </div>
  {/if}
</div>
