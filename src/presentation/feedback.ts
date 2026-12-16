import { translateCurrent } from '../lib/i18n/translate.ts';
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

export function showStatus(
  channel: StatusChannel | null | undefined,
  message: string,
  type: StatusType,
) {
  channel?.set({ text: translateCurrent(message), type });
}

export function hideStatus(channel: StatusChannel | null | undefined) {
  channel?.set(null);
}
