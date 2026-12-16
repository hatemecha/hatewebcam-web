import type { MessageValues } from '../lib/i18n/translate.ts';
import type { StatusChannel } from './status-channel.ts';

export type StatusType = 'info' | 'success' | 'warning' | 'error';

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// `message` is a catalog key (Spanish source text). The status components
// translate it on render, so the visible message follows locale changes.
export function showStatus(
  channel: StatusChannel | null | undefined,
  message: string,
  type: StatusType,
  values?: MessageValues,
) {
  channel?.set({ key: message, values, type });
}

export function hideStatus(channel: StatusChannel | null | undefined) {
  channel?.set(null);
}

// Hides the message that is visible now, but only if it is still the same one
// when the timer fires. A newer message shown in the meantime stays visible.
export function hideStatusLater(
  channel: StatusChannel | null | undefined,
  delayMs: number,
) {
  if (!channel) return;
  const shown = channel.get();
  setTimeout(() => {
    if (channel.get() === shown) channel.set(null);
  }, delayMs);
}
