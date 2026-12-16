import type { MessageValues } from '../lib/i18n/translate.ts';
import type { StatusType } from './feedback.ts';

export interface StatusMessage {
  readonly key: string;
  readonly values?: MessageValues;
  readonly type: StatusType;
}

export interface StatusChannel {
  get(): StatusMessage | null;
  set(message: StatusMessage | null): void;
  subscribe(listener: (message: StatusMessage | null) => void): () => void;
}

export function createStatusChannel(): StatusChannel {
  let current: StatusMessage | null = null;
  const listeners = new Set<(message: StatusMessage | null) => void>();
  return {
    get: () => current,
    set(message) {
      current = message;
      for (const listener of listeners) listener(current);
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(current);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const captureStatusChannel = createStatusChannel();
export const editorStatusChannel = createStatusChannel();
