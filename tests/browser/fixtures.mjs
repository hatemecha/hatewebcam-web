import { expect, test as base } from '@playwright/test';

// WebKit has no fake capture device flags comparable to Chromium/Firefox.
// Tests that need a running camera install this deterministic canvas stream.
const installWebkitFakeCamera = () => {
  const mediaDevices = navigator.mediaDevices;
  if (!mediaDevices || mediaDevices.__hatewebcamFakeCamera) return;
  Object.defineProperty(mediaDevices, '__hatewebcamFakeCamera', {
    value: true,
  });
  // WebKit may collect and recreate the MediaDevices wrapper when the page
  // has no strong reference to it, dropping the fake methods after GC.
  Object.defineProperty(window, '__hatewebcamFakeCameraDevices', {
    value: mediaDevices,
  });

  const draw = (ctx, frame) => {
    const width = 640;
    const height = 480;
    ctx.fillStyle = '#1d2430';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#2f6fb0';
    ctx.fillRect(0, height * 0.55, width, height * 0.45);
    const x = 220 + Math.round(Math.sin(frame / 18) * 80);
    ctx.fillStyle = '#e5a13a';
    ctx.fillRect(x, 120, 200, 260);
    ctx.fillStyle = '#e6e9ef';
    ctx.beginPath();
    ctx.arc(x + 100, 100, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e81919';
    ctx.fillRect((frame * 7) % (width - 40), 20, 40, 18);
  };

  const makeStream = (constraints) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    canvas.style.cssText =
      'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;opacity:0;pointer-events:none';
    (document.body || document.documentElement).appendChild(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') {
      canvas.remove();
      throw new DOMException(
        'WebKit fake camera requires canvas.captureStream',
        'NotSupportedError',
      );
    }
    let frame = 0;
    const paint = () => {
      frame += 1;
      draw(ctx, frame);
    };
    paint();
    const stream = canvas.captureStream(30);
    const [track] = stream.getVideoTracks();
    const timer = setInterval(paint, 33);

    const requestedId =
      constraints?.video && typeof constraints.video === 'object'
        ? constraints.video.deviceId?.exact ||
          constraints.video.deviceId?.ideal ||
          constraints.video.deviceId
        : undefined;
    const deviceId =
      typeof requestedId === 'string' && requestedId
        ? requestedId
        : 'fake-camera';
    const originalGetSettings = track.getSettings?.bind(track);
    track.getSettings = () => ({
      ...(originalGetSettings?.() || {}),
      deviceId,
      groupId: 'fake-camera-group',
      width: 640,
      height: 480,
      frameRate: 30,
      facingMode: 'user',
    });
    track.getCapabilities = () => ({
      deviceId,
      groupId: 'fake-camera-group',
      width: { min: 1, max: 1920 },
      height: { min: 1, max: 1080 },
      frameRate: { min: 1, max: 60 },
      facingMode: ['user'],
    });

    const stop = track.stop.bind(track);
    track.stop = () => {
      clearInterval(timer);
      stop();
      canvas.remove();
    };
    return stream;
  };

  mediaDevices.enumerateDevices = async () => [
    {
      kind: 'videoinput',
      deviceId: 'fake-camera',
      label: '',
      groupId: 'fake-camera-group',
    },
  ];
  mediaDevices.getUserMedia = async (constraints) => makeStream(constraints);
};

export async function installWebkitCamera(target) {
  await target.addInitScript(installWebkitFakeCamera);
}

// Firefox's fake camera claims to be the rear one. The app then hides the
// selfie controls, so report the front camera the phone tests stand for.
const reportFrontCamera = () => {
  const getSettings = MediaStreamTrack.prototype.getSettings;
  MediaStreamTrack.prototype.getSettings = function () {
    const settings = getSettings.call(this);
    return this.kind === 'video'
      ? { ...settings, facingMode: 'user' }
      : settings;
  };
};

async function prepareCamera(target, browserName) {
  if (browserName === 'webkit') await installWebkitCamera(target);
  if (browserName === 'firefox') await target.addInitScript(reportFrontCamera);
}

export async function newContext(browser, options) {
  const context = await browser.newContext(options);
  await prepareCamera(context, browser.browserType().name());
  return context;
}

export const test = base.extend({
  page: async ({ page, browserName }, use) => {
    await prepareCamera(page, browserName);
    await use(page);
  },
});

export { expect };
