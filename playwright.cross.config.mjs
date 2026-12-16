// Cross-browser matrix (Firefox, WebKit). Chromium remains in playwright.config.mjs.
// Firefox needs its own fake-camera prefs; Chromium-only launch flags are dropped.
import base from './playwright.config.mjs';
import { devices } from '@playwright/test';

const shared = {
  baseURL: base.use.baseURL,
  locale: 'es-AR',
};

export default {
  ...base,
  expect: {
    ...base.expect,
    timeout: 10_000,
  },
  projects: [
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        ...shared,
        launchOptions: {
          firefoxUserPrefs: {
            'media.navigator.streams.fake': true,
            'media.navigator.permission.disabled': true,
            'webgl.forbid-software': false,
            'webgl.force-enabled': true,
          },
        },
      },
    },
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
        ...shared,
        launchOptions: {},
      },
    },
  ],
};
