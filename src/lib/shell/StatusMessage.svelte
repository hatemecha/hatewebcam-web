<script lang="ts">
  import { t } from '../i18n/text.svelte';
  import type {
    StatusChannel,
    StatusMessage,
  } from '../../presentation/status-channel.ts';

  let {
    id,
    base,
    channel,
    hiddenWhenEmpty = false,
  }: {
    id: string;
    base: string;
    channel: StatusChannel;
    hiddenWhenEmpty?: boolean;
  } = $props();

  let message = $state<StatusMessage | null>(null);
  let shown = $state(false);

  $effect(() =>
    channel.subscribe((next) => {
      message = next;
      if (next) shown = true;
    }),
  );

  const className = $derived(
    message
      ? `${base} status-msg ${message.type}`
      : shown || hiddenWhenEmpty
        ? `${base} status-msg hidden`
        : base,
  );
</script>

<div {id} class={className.trim()} role="status" aria-live="polite">
  {message ? t(message.key, message.values) : ''}
</div>
