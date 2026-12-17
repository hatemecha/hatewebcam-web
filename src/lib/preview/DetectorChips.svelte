<script lang="ts">
  import { detectorChips } from './chips-store';
</script>

<span
  class="detector-chip"
  id="detectorChipBlob"
  data-detector="blob"
  data-state={$detectorChips.blob.state}
  title={$detectorChips.blob.text}>{$detectorChips.blob.text}</span
>
<span
  class="detector-chip"
  id="detectorChipFace"
  data-detector="face"
  data-state={$detectorChips.face.state}
  title={$detectorChips.face.text}>{$detectorChips.face.text}</span
>
<span
  class="detector-chip"
  id="detectorChipBlink"
  data-detector="blink"
  data-state={$detectorChips.blink.state}
  title={$detectorChips.blink.text}>{$detectorChips.blink.text}</span
>
