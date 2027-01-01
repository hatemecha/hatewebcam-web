import { devices } from '@playwright/test';
import { expect, test } from './fixtures.mjs';
import { PreviewRenderer } from '../../src/presentation/preview-renderer.ts';
import { DEFAULT_IMAGE_SETTINGS } from '../../src/domain/constants.ts';

async function openWebcam(page) {
  await page.goto('/');
  await expect(page.locator('#btnToggleCamera')).toBeVisible();
}

async function waitForCamera(page) {
  await expect(page.locator('#previewPlaceholder')).toHaveClass(/hidden/);
  await expect(page.locator('#btnTakePhoto')).toBeEnabled();
}

async function mockCameraError(page, name, failCount = 999) {
  await page.addInitScript(
    ({ errorName, failures }) => {
      const mediaDevices = navigator.mediaDevices;
      const original = mediaDevices.getUserMedia.bind(mediaDevices);
      let calls = 0;
      mediaDevices.getUserMedia = (constraints) => {
        calls += 1;
        if (calls <= failures) {
          return Promise.reject(
            new DOMException('camera test error', errorName),
          );
        }
        return original(constraints);
      };
    },
    { errorName: name, failures: failCount },
  );
}

test('camera starts successfully and exposes a single performance control', async ({
  page,
}) => {
  await openWebcam(page);
  await waitForCamera(page);
  await expect(page.locator('#performanceModeSelect')).toHaveCount(1);
  await expect(page.locator('#previewQualitySelect')).toHaveCount(0);
  await expect(page.locator('#performanceModeSelect option')).toHaveText([
    'Automático',
    'Más fluido',
    'Balanceado',
    'Más detalle',
  ]);
});

test('permission denied is explained and recoverable in the preview', async ({
  page,
}) => {
  await mockCameraError(page, 'NotAllowedError');
  await openWebcam(page);
  await expect(page.locator('#cameraStateTitle')).toHaveText(
    'Permiso de cámara denegado',
  );
  await expect(page.locator('#cameraStateHint')).toContainText('permisos');
  await expect(page.locator('#btnCameraStateAction')).toHaveText(/Reintentar/);
  await expect(page.locator('#btnCameraStateAction')).toBeFocused();
  await expect(page.locator('#previewPlaceholderCamera')).toHaveAttribute(
    'role',
    'status',
  );
  await expect(page.locator('#previewPlaceholderCamera')).toHaveAttribute(
    'aria-live',
    'polite',
  );
});

test('missing camera is classified separately', async ({ page }) => {
  await mockCameraError(page, 'NotFoundError');
  await openWebcam(page);
  await expect(page.locator('#cameraStateTitle')).toHaveText(
    'No se encontró una cámara',
  );
  await expect(page.locator('#btnCameraStateAction')).toBeVisible();
});

test('retry starts the camera after a transient error', async ({ page }) => {
  await mockCameraError(page, 'NotReadableError', 1);
  await openWebcam(page);
  await expect(page.locator('#cameraStateTitle')).toHaveText(
    'La cámara está ocupada',
  );
  await page.locator('#btnCameraStateAction').click();
  await waitForCamera(page);
});

test('switching to video releases a camera stream acquired after the mode change', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const devices = navigator.mediaDevices;
    const acquire = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (constraints) => {
      const stream = await acquire(constraints);
      window.delayedCameraStream = stream;
      await new Promise((resolve) => {
        window.releaseCameraRequest = resolve;
      });
      return stream;
    };
  });
  await openWebcam(page);
  await expect
    .poll(() => page.evaluate(() => !!window.releaseCameraRequest))
    .toBe(true);
  await page.locator('#btnVideoMode').click();
  await expect(page.locator('body')).toHaveClass(/video-mode/);
  await page.evaluate(() => window.releaseCameraRequest());
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.delayedCameraStream
          .getVideoTracks()
          .every((track) => track.readyState === 'ended'),
      ),
    )
    .toBe(true);
  expect(
    await page.locator('#videoElement').evaluate((video) => video.srcObject),
  ).toBeNull();
});

test('mirror is quick, accessible and persisted', async ({ page }) => {
  await openWebcam(page);
  const mirror = page.locator('#btnMirrorQuick');
  await expect(mirror).toHaveAttribute('aria-pressed', 'false');
  await mirror.click();
  await expect(mirror).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#chkMirror')).toBeChecked();
  await page.reload();
  await expect(page.locator('#btnMirrorQuick')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#chkMirror')).toBeChecked();
});

test('camera change preserves webcam configuration', async ({ page }) => {
  await page.addInitScript(() => {
    const mediaDevices = navigator.mediaDevices;
    const original = mediaDevices.getUserMedia.bind(mediaDevices);
    mediaDevices.enumerateDevices = async () => [
      {
        kind: 'videoinput',
        deviceId: 'cam-a',
        label: 'Cámara A',
        groupId: 'test',
      },
      {
        kind: 'videoinput',
        deviceId: 'cam-b',
        label: 'Cámara B',
        groupId: 'test',
      },
    ];
    mediaDevices.getUserMedia = (constraints) => {
      const next = { ...constraints, video: { ...constraints.video } };
      delete next.video.deviceId;
      return original(next);
    };
  });
  await openWebcam(page);
  await waitForCamera(page);
  await page.locator('#btnMirrorQuick').click();
  await page.locator('#captureTimerSelect').selectOption('5');
  await page.locator('#performanceModeSelect').selectOption('performance');
  await page.locator('#btnToggleAdvancedOptions').click();
  await page.locator('#sldExposure').fill('24');
  await page.locator('#chkBlobTracking').check();
  await page.locator('#inpBlobQuickColor').fill('#00c853');
  await page.locator('#inpFaceQuickLabel').evaluate((input) => {
    input.value = 'INVITADO';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  await page.locator('#cameraSelect').selectOption('cam-b');
  await expect(page.locator('#cameraSelect')).toBeEnabled();
  await expect(page.locator('#chkMirror')).toBeChecked();
  await expect(page.locator('#captureTimerSelect')).toHaveValue('5');
  await expect(page.locator('#performanceModeSelect')).toHaveValue(
    'performance',
  );
  await expect(page.locator('#sldExposure')).toHaveValue('24');
  await expect(page.locator('#chkBlobTracking')).toBeChecked();
  await expect(page.locator('#inpBlobQuickColor')).toHaveValue('#00c853');
  await expect(page.locator('#inpFaceQuickLabel')).toHaveValue('INVITADO');
});

test('recording shows time and effective format, then stops accessibly', async ({
  page,
}) => {
  await openWebcam(page);
  await waitForCamera(page);
  await page.locator('#btnRecord').click();
  await expect(page.locator('#recordingHud')).toBeVisible();
  await expect(page.locator('#recordingHudTime')).toHaveText(/00:0[0-9]/);
  await expect(page.locator('#recordingHudFormat')).toHaveText(/MP4|WebM/);
  await expect(page.locator('#btnMobileRecord')).toHaveAttribute(
    'aria-label',
    'Detener grabación',
  );
  await page.waitForTimeout(1100);
  await page.locator('#btnRecord').click();
  await expect(page.locator('#recordingHud')).toBeHidden();
  await expect(page.locator('#captureStatus')).toContainText(
    /Grabación detenida|Video listo/,
  );
});

test('MP4 fallback communicates WebM as the effective format', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = MediaRecorder.isTypeSupported.bind(MediaRecorder);
    MediaRecorder.isTypeSupported = (type) =>
      type.startsWith('video/mp4') ? false : original(type);
  });
  await openWebcam(page);
  await waitForCamera(page);
  await page.locator('#btnToggleAdvancedOptions').click();
  await page.locator('#videoFormatSelect').selectOption('mp4');
  await page.locator('#btnRecord').click();
  await expect(page.locator('#recordingHudFormat')).toHaveText('WebM');
  await expect(page.locator('#captureStatus')).toContainText(
    'MP4 no disponible',
  );
  await page.locator('#btnRecord').click();
});

test('photo countdown becomes cancellable without creating another timer', async ({
  page,
}) => {
  await openWebcam(page);
  await waitForCamera(page);
  await page.locator('#captureTimerSelect').selectOption('5');
  await page.locator('#btnTakePhoto').click();
  await expect(page.locator('#captureCountdown')).toBeVisible();
  await expect(page.locator('#btnTakePhoto')).toHaveAttribute(
    'aria-label',
    'Cancelar temporizador de foto',
  );
  await page.locator('#btnTakePhoto').click();
  await expect(page.locator('#captureCountdown')).toBeHidden();
});

test('empty preview keeps rotating until paused and respects reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openWebcam(page);
  await waitForCamera(page);
  await page.locator('#btnToggleCamera').click();
  const art = page.locator('.preview-placeholder-camera .stage-art');
  await expect(art).toBeVisible();
  await expect(art).toHaveCSS(
    'animation-iteration-count',
    'infinite, infinite',
  );
  await page.getByRole('button', { name: 'Pausar giro' }).click();
  await expect(art).toHaveCSS('animation-play-state', 'paused');
  await page.locator('#btnVideoMode').click();
  const monitor = page.locator('.preview-import-card .stage-art');
  await expect(monitor).toBeVisible();
  await expect(monitor).toHaveCSS('animation-play-state', 'paused');
  await monitor.getByRole('button', { name: 'Reanudar giro' }).press('Enter');
  await expect(monitor).toHaveCSS('animation-play-state', 'running, running');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(monitor).toHaveCSS('animation-name', 'none');
  await expect(monitor.locator('button')).toBeHidden();
});

test('profile selector and actions share the same vertical center', async ({
  page,
}) => {
  await openWebcam(page);
  await page.locator('#btnToggleAdvancedOptions').click();
  const controls = page.locator(
    '#profileSelect, #btnSaveProfile, #btnDeleteProfile',
  );
  await expect(controls).toHaveCount(3);
  await expect(controls.first()).toBeVisible();
  const centers = await controls.evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return rect.top + rect.height / 2;
    }),
  );
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
});
test('full reset keeps profiles and profile deletion stays separate', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'hatewebcam_profiles',
      JSON.stringify({ Estudio: { display: {} } }),
    );
  });
  await openWebcam(page);
  await page.locator('#btnMirrorQuick').click();
  await page.locator('#captureTimerSelect').selectOption('10');
  await page.locator('#performanceModeSelect').selectOption('quality');
  await page.locator('#btnToggleAdvancedOptions').click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#btnResetWebcamConfig').click();
  await expect(page.locator('#chkMirror')).not.toBeChecked();
  await expect(page.locator('#captureTimerSelect')).toHaveValue('0');
  await expect(page.locator('#performanceModeSelect')).toHaveValue('normal');
  await expect(
    page.locator('#profileSelect option', { hasText: 'Estudio' }),
  ).toHaveCount(1);

  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#btnDeleteAllProfiles').click();
  await expect(page.locator('#profileSelect option')).toHaveCount(1);
});

test('loading a profile synchronizes mirror and performance controls', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'hatewebcam_profiles',
      JSON.stringify({
        Detalle: {
          display: {
            flipH: true,
            flipV: false,
            rotation: 0,
            imageSettings: {
              performanceMode: 'quality',
              previewQuality: 'high',
            },
          },
        },
      }),
    );
  });
  await openWebcam(page);
  await page.locator('#btnToggleAdvancedOptions').click();
  await page.locator('#profileSelect').selectOption('Detalle');
  await expect(page.locator('#chkMirror')).toBeChecked();
  await expect(page.locator('#btnMirrorQuick')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#performanceModeSelect')).toHaveValue('quality');
  await expect(page.locator('#previewQualityDiagnostic')).toHaveText('Alta');
});

test('detectors expose visible public summaries and primary ARIA states', async ({
  page,
}) => {
  await openWebcam(page);
  await waitForCamera(page);
  await expect(page.locator('#detectorChipBlob')).toHaveAttribute(
    'data-state',
    'off',
  );
  await page.locator('#chkBlobTracking').check();
  await expect(page.locator('#detectorChipBlob')).toHaveText(
    /buscando|encontrado/i,
  );
  await expect(page.locator('#btnMobileBlobToggle')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const tabKey = test.info().project.name === 'webkit' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(tabKey);
  await expect(page.locator(':focus')).toBeVisible();
});

test('black and white recording keeps moving and produces a playable video', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openWebcam(page);
  await waitForCamera(page);
  await page.locator('#btnToggleAdvancedOptions').click();
  await page.locator('#chkBlackWhite').check();
  await page.locator('#chkBlobTracking').check();
  await page.locator('#btnRecord').click();
  await expect(page.locator('#recordingHud')).toBeVisible();
  await page.waitForTimeout(2500);
  await page.locator('#btnRecord').click();
  const video = page.locator('#capturePreviewVideo');
  await expect(video).toBeVisible();
  await expect
    .poll(() => video.evaluate((el) => el.readyState))
    .toBeGreaterThanOrEqual(2);
  const initial = await video.evaluate(async (el) => {
    el.muted = true;
    el.currentTime = 0;
    await el.play();
    return el.currentTime;
  });
  await expect
    .poll(() => video.evaluate((el) => el.currentTime))
    .toBeGreaterThan(initial + 0.5);
  expect(errors).toEqual([]);
});

test('simplified recording filters preserve pixel colors', async ({ page }) => {
  const app = { imageSettings: { ...DEFAULT_IMAGE_SETTINGS } };
  const renderer = new PreviewRenderer(app);
  const filters = [];
  for (const blackAndWhite of [false, true]) {
    for (const exposure of [0, 30, -40]) {
      for (const contrast of [100, 140]) {
        Object.assign(app.imageSettings, { blackAndWhite, exposure, contrast });
        const values = renderer.getBaseFilterValues();
        filters.push({
          original: `brightness(${values.exposureBoost}%) contrast(${values.contrastPercent}%) saturate(${values.saturationPercent}%) grayscale(${values.grayscalePercent}%)`,
          optimized: renderer.buildCanvasFilter(),
        });
      }
    }
  }
  await page.goto('/');
  const difference = await page.evaluate((pairs) => {
    const source = document.createElement('canvas');
    source.width = 32;
    source.height = 32;
    const ctx = source.getContext('2d');
    const pixels = ctx.createImageData(32, 32);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = (i * 17) % 256;
      pixels.data[i + 1] = (i * 31 + 45) % 256;
      pixels.data[i + 2] = (i * 7 + 93) % 256;
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    const render = (filter) => {
      const canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 32;
      const target = canvas.getContext('2d');
      target.filter = filter;
      target.drawImage(source, 0, 0);
      return target.getImageData(0, 0, 32, 32).data;
    };
    let maxDifference = 0;
    for (const pair of pairs) {
      const a = render(pair.original),
        b = render(pair.optimized);
      for (let i = 0; i < a.length; i++)
        maxDifference = Math.max(maxDifference, Math.abs(a[i] - b[i]));
    }
    return maxDifference;
  }, filters);
  expect(difference).toBeLessThanOrEqual(1);
});

test.describe('phone camera', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    userAgent: devices['Pixel 7'].userAgent,
  });

  async function openPhoneCamera(page) {
    await page.goto('/');
    await expect(page.locator('#previewPlaceholder')).toHaveClass(/hidden/);
    await expect(page.locator('#btnMobileTakePhoto')).toBeEnabled();
  }

  // Left half red, right half blue: tells a mirrored frame from a plain one.
  const splitScene = [
    ['#ff0000', 0, 0, 320, 480],
    ['#0000ff', 320, 0, 320, 480],
  ];
  // A dull red object and a blue one in front of a grey wall.
  const objectsScene = [
    ['#8c8c8c', 0, 0, 640, 480],
    ['#b42d32', 250, 120, 60, 80],
    ['#2850be', 330, 240, 60, 80],
  ];

  async function installPaintedCamera(page, scene) {
    await page.addInitScript((rects) => {
      const mediaDevices = navigator.mediaDevices;
      mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        canvas.style.cssText =
          'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0';
        document.documentElement.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        const paint = () => {
          for (const [color, ...rect] of rects) {
            ctx.fillStyle = color;
            ctx.fillRect(...rect);
          }
        };
        paint();
        setInterval(paint, 40);
        return canvas.captureStream(25);
      };
    }, scene);
  }

  const leftEdgeColor = (page, selector) =>
    page.locator(selector).evaluate(async (node) => {
      let source = node;
      if (node instanceof HTMLImageElement) {
        await node.decode();
        source = document.createElement('canvas');
        source.width = node.naturalWidth;
        source.height = node.naturalHeight;
        source.getContext('2d').drawImage(node, 0, 0);
      }
      const ctx = source.getContext('2d');
      const [r, , b] = ctx.getImageData(4, source.height >> 1, 1, 1).data;
      return r > b ? 'red' : 'blue';
    });

  test('the selfie preview shows the camera as is until the mirror is turned on', async ({
    page,
  }) => {
    await installPaintedCamera(page, splitScene);
    await openPhoneCamera(page);
    const mirror = page.locator('#btnMobileMirror');
    await expect(mirror).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => leftEdgeColor(page, '#previewCanvas')).toBe('red');

    await mirror.click();
    await expect(mirror).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => leftEdgeColor(page, '#previewCanvas')).toBe('blue');

    // The mirror is a preview aid: the saved photo is never flipped.
    await page.locator('#btnMobileTakePhoto').click();
    await expect(page.locator('#capturePreviewImage')).toBeVisible();
    expect(await leftEdgeColor(page, '#capturePreviewImage')).toBe('red');
    await page.locator('#btnDiscardCapture').click();

    await page.reload();
    await expect(page.locator('#btnMobileTakePhoto')).toBeEnabled();
    await expect(page.locator('#btnMobileMirror')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('an old stored mirror choice is reset once', async ({ page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('hatewebcam_config')) return;
      localStorage.setItem(
        'hatewebcam_config',
        JSON.stringify({
          forceMirrorDefaultV3: true,
          forceMirrorDefaultV4: true,
          mirrorPreview: true,
        }),
      );
    });
    await openPhoneCamera(page);
    await expect(page.locator('#btnMobileMirror')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  test('a stalled face model download fails visibly and can be retried', async ({
    page,
  }) => {
    await page.route('**/face_mesh_solution_packed_assets.data', (route) =>
      route.abort('failed'),
    );
    await openPhoneCamera(page);
    const faces = page.locator('#btnMobileFaceToggle');
    await faces.click();
    await expect(page.locator('#mobileToast')).toContainText(
      'No se pudo cargar el detector de caras',
    );
    await expect(faces).toHaveAttribute('aria-pressed', 'false');
    await expect(faces).toHaveAttribute('aria-busy', 'false');
    await expect(faces).toBeEnabled();
  });

  test('a landscape camera fills the portrait preview without turning', async ({
    page,
  }) => {
    await installPaintedCamera(page, splitScene);
    await openPhoneCamera(page);
    const size = await page
      .locator('#previewCanvas')
      .evaluate((canvas) => [canvas.width, canvas.height]);
    expect(size[1]).toBeGreaterThan(size[0]);
    // Turned 90°, the split would run top/bottom; cropped, it stays left/right.
    const halves = await page.locator('#previewCanvas').evaluate((canvas) => {
      const ctx = canvas.getContext('2d');
      const at = (x, y) => {
        const [r, , b] = ctx.getImageData(x, y, 1, 1).data;
        return r > b ? 'red' : 'blue';
      };
      const midX = canvas.width >> 1;
      return {
        top: at(midX - 20, 10),
        bottom: at(midX - 20, canvas.height - 10),
      };
    });
    expect(halves.top).toBe(halves.bottom);
  });

  test('effects are one tap away and the timer cycles on the preview', async ({
    page,
  }) => {
    await openPhoneCamera(page);
    await page.locator('[data-mobile-preset="bw"]').click();
    await expect(page.locator('[data-mobile-preset="bw"]')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.locator('#btnMobileBlobToggle').click();
    await expect(page.locator('#btnMobileBlobToggle')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('#mobileColorRow')).toBeVisible();
    await page.locator('#btnMobileBlobToggle').click();
    await expect(page.locator('#mobileColorRow')).toHaveCount(0);

    const timer = page.locator('#btnMobileTimer');
    await expect(timer).toHaveAccessibleName('Temporizador de foto: apagado');
    await timer.click();
    await expect(timer).toHaveAccessibleName(
      'Temporizador de foto: 5 segundos',
    );
    await timer.click();
    await timer.click();
    await expect(timer).toHaveAccessibleName('Temporizador de foto: apagado');

    await page.locator('#btnMobileEffectsDock').click();
    await expect(page.locator('#mobileFxPanel')).toBeVisible();
    await expect(page.locator('#mobileFxStrip')).toBeHidden();
    await page.locator('#sldMobile-exposure').fill('30');
    await expect(page.locator('[data-mobile-preset="bw"]')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await page.keyboard.press('Escape');
    await expect(page.locator('#mobileFxPanel')).toBeHidden();
  });

  test('faces and blinks start in a worker with a single download', async ({
    page,
  }) => {
    const requests = [];
    page.on('request', (request) => {
      if (/^http.*face_mesh/.test(request.url())) requests.push(request.url());
    });
    await openPhoneCamera(page);
    const faces = page.locator('#btnMobileFaceToggle');
    const blinks = page.locator('#btnMobileBlinkToggle');
    await faces.click();
    await blinks.click();
    const status = page.locator('#mobileDetectorStatus li');
    await expect(status).toHaveCount(2, { timeout: 20_000 });
    await expect(status.first()).toContainText('Caras');
    await expect(status.last()).toContainText('Pestañeos');
    await expect(faces).toHaveAttribute('aria-pressed', 'true');
    await expect(blinks).toHaveAttribute('aria-pressed', 'true');
    // The vendor class only reaches the page when the worker cannot run it.
    expect(await page.evaluate(() => typeof window.FaceMesh)).toBe('undefined');
    const models = requests.filter((url) => /\.(wasm|data)$/.test(url));
    expect(models).toHaveLength(2);
  });

  test('the color row chooses what to follow', async ({ page }) => {
    await installPaintedCamera(page, objectsScene);
    await openPhoneCamera(page);
    await page.locator('#btnMobileBlobToggle').click();
    const status = page.locator('#mobileDetectorStatus li');
    await expect(status).toHaveText('Color · buscando');
    await page
      .locator('#mobileColorRow')
      .getByRole('button', { name: 'Usar color #ff2222' })
      .click();
    await expect(status).toHaveText('Color encontrado');

    await page
      .locator('#mobileColorRow')
      .getByRole('button', { name: 'Usar color #00c853' })
      .click();
    await expect(status).toHaveText('Color · buscando');
    await page.locator('#btnMobileColorPick').click();
    const hint = page.locator('#mobilePickHint');
    await expect(hint).toHaveText(
      'Tocá en el video el color que querés seguir',
    );
    // The frame is cropped to fill the preview: scale by height from the center.
    const box = await page.locator('#previewCanvas').boundingBox();
    const scale = box.height / 480;
    await page.locator('#previewCanvas').click({
      position: { x: box.width / 2 + (360 - 320) * scale, y: 280 * scale },
    });
    await expect(hint).toContainText('Color seleccionado');
    await expect(status).toHaveText('Color encontrado');
  });

  test('a camera closed by the phone is opened again', async ({ page }) => {
    await openPhoneCamera(page);
    const video = page.locator('#videoElement');
    const trackId = () =>
      video.evaluate((node) => {
        const [track] = node.srcObject?.getVideoTracks() ?? [];
        return track?.readyState === 'live' ? track.id : null;
      });
    const first = await trackId();
    await video.evaluate((node) => {
      // The system ended the camera in the background; now the person is back.
      node.srcObject.getVideoTracks()[0].stop();
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect
      .poll(async () => {
        const current = await trackId();
        return current !== null && current !== first;
      })
      .toBe(true);
    await expect(page.locator('#previewPlaceholder')).toHaveClass(/hidden/);
    await expect(page.locator('#btnMobileTakePhoto')).toBeEnabled();
  });

  test.describe('held sideways', () => {
    // Wider than the 900px breakpoint, like most current phones.
    test.use({ viewport: { width: 915, height: 412 } });

    test('keeps the phone controls', async ({ page }) => {
      await openPhoneCamera(page);
      await expect(page.locator('#btnMobileFaceToggle')).toBeInViewport();
      await expect(page.locator('#btnMobileRecord')).toBeInViewport();
      await expect(page.locator('#btnToggleCamera')).toBeHidden();
    });
  });

  test('a single camera offers no switch button', async ({ page }) => {
    await openPhoneCamera(page);
    await expect(page.locator('#btnMobileMirror')).toBeVisible();
    await expect(page.locator('#btnMobileSwitchCamera')).toHaveCount(0);
  });
});
