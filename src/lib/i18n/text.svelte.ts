import type { MessageKey } from './catalog';
import { getLocale, subscribeLocale } from './locale-state';
import { translate, type MessageValues } from './translate';

let current = $state(getLocale());

subscribeLocale((locale) => {
  current = locale;
});

export function m(key: MessageKey, values?: MessageValues): string {
  return translate(current, key, values);
}

// For keys that are only known at runtime (status messages). Reads the locale
// state, so templates that call it update when the language changes.
export function t(key: string, values?: MessageValues): string {
  return translate(current, key, values);
}
