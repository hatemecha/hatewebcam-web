import { expect, newContext, test } from './fixtures.mjs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const SUBJECT_VIDEO_FIXTURE = fileURLToPath(
  new URL('../fixtures/subject-init.mp4', import.meta.url),
);

test('video editor shell loads without fatal errors', async ({ page }) => {
  const fatalMessages = [];
  page.on('console', (message) => {
    if (message.type() === 'error') fatalMessages.push(message.text());
  });
  page.on('pageerror', (error) => fatalMessages.push(error.message));

  await page.goto('/');
  await page.getByRole('tab', { name: /video/i }).click();

  await expect(page.locator('#previewCanvas')).toHaveCount(1);
  await expect(page.locator('#btnPreviewImportVideo')).toBeVisible();
  await expect(page.locator('#videoTimelineShell')).toBeHidden();
  await expect(page.locator('#btnChooseVideo')).toBeHidden();
  await expect(page.locator('#btnEditAssistAnalyze')).toBeHidden();
  await expect(page.locator('#btnExportVideo')).toBeDisabled();
  await expect(page.locator('#tabInspectorAdjust')).not.toHaveAttribute(
    'title',
  );
  await expect(page.locator('#videoExportDetails')).toContainText(
    'Importá un video',
  );
  await expect(page.locator('[data-effect-type="visual-fx"]')).toHaveCount(2);
  expect(fatalMessages).toEqual([]);
});

test('webcam boot defers the editor chunk until video mode', async ({
  page,
}) => {
  const editorChunks = [];
  page.on('request', (request) => {
    if (/\/assets\/editor-install-/.test(request.url())) {
      editorChunks.push(request.url());
    }
  });

  await page.goto('/');
  // Observable app readiness: the fake camera is running before any editor
  // request may be asserted.
  await expect(page.locator('#previewPlaceholder')).toHaveClass(/hidden/);
  expect(editorChunks).toEqual([]);

  await page.getByRole('tab', { name: /video/i }).click();
  await expect(page.locator('#btnPreviewImportVideo')).toBeVisible();
  expect(editorChunks.length).toBeGreaterThan(0);

  // Switching back and forth keeps a single mounted editor shell.
  await page.locator('#videoFileInput').setInputFiles(SUBJECT_VIDEO_FIXTURE);
  await expect(page.locator('#videoTimelineShell')).toBeVisible();
  const chunkRequests = editorChunks.length;
  await page.getByRole('tab', { name: /webcam/i }).click();
  await expect(page.locator('#videoTimelineShell')).toBeHidden();
  await page.getByRole('tab', { name: /video/i }).click();
  await expect(page.locator('#btnPreviewImportVideo')).toBeVisible();
  expect(editorChunks.length).toBe(chunkRequests);
  await expect(page.locator('#videoFileInput')).toHaveCount(1);
  await expect(page.locator('#videoTimeline')).toHaveCount(1);
});

test('an import requested while startup reads settings reaches the editor', async ({
  page,
}) => {
  const video = await readFile(SUBJECT_VIDEO_FIXTURE, 'base64');
  await page.addInitScript((encoded) => {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'hatewebcam_config') {
        Storage.prototype.getItem = getItem;
        document.querySelector('#btnVideoMode').click();
        const input = document.querySelector('#videoFileInput');
        const transfer = new DataTransfer();
        const bytes = Uint8Array.from(atob(encoded), (byte) =>
          byte.charCodeAt(0),
        );
        transfer.items.add(
          new File([bytes], 'inicio.mp4', { type: 'video/mp4' }),
        );
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return getItem.call(this, key);
    };
  }, video);
  await page.goto('/');
  // WebKit arm64 can let the FPS probe reach its timeout during startup
  // before the lazy editor finishes mounting.
  await expect(page.locator('#videoTimelineShell')).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.locator('#videoFileMeta')).toContainText('inicio.mp4');
  await expect(page.locator('#videoFileInput')).toHaveValue('');
});

test('a pending editor load honors the most recent mode choice', async ({
  page,
}) => {
  let resolveRequest;
  const requested = new Promise((resolve) => {
    resolveRequest = resolve;
  });
  let release;
  const unblocked = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/assets/editor-install-*.js', async (route) => {
    resolveRequest();
    await unblocked;
    await route.continue();
  });
  await page.goto('/');
  const webcam = page.getByRole('tab', { name: /webcam/i });
  const video = page.getByRole('tab', { name: /video/i });
  await video.click();
  await requested;
  await webcam.click();
  const editorResponse = page.waitForResponse('**/assets/editor-install-*.js');
  release();
  await (await editorResponse).finished();
  await expect(webcam).toHaveAttribute('aria-selected', 'true');
  await video.click();
  await expect(page.locator('#btnPreviewImportVideo')).toBeVisible();
});

test('the editor can retry after its lazy chunk fails to load', async ({
  page,
}) => {
  await page.route('**/assets/editor-install-*.js', (route) => route.abort(), {
    times: 1,
  });
  await page.goto('/');
  const videoTab = page.getByRole('tab', { name: /video/i });
  await videoTab.click();
  await expect(page.locator('#captureStatus')).toContainText(
    'No se pudo abrir el editor',
  );
  await videoTab.click();
  await expect(page.locator('#btnPreviewImportVideo')).toBeVisible();
});

test('video empty state stays usable on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('tab', { name: /video/i }).click();

  await expect(page.locator('#btnPreviewImportVideo')).toBeVisible();
  await expect(page.locator('#videoInspector')).toBeVisible();
  await expect(page.locator('.video-project-resume')).toBeVisible();
  await expect(page.locator('.video-inspector-tabs')).toBeHidden();

  const layout = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    previewTop: document
      .querySelector('#previewWrapper')
      .getBoundingClientRect().top,
    inspectorTop: document
      .querySelector('#videoInspector')
      .getBoundingClientRect().top,
    previewBottom: document
      .querySelector('#previewWrapper')
      .getBoundingClientRect().bottom,
  }));

  expect(layout.scrollWidth).toBe(layout.clientWidth);
  expect(layout.inspectorTop).toBeGreaterThanOrEqual(layout.previewBottom);
});

test('header export follows source mode and video availability', async ({
  page,
}) => {
  await page.goto('/');

  await expect(page.locator('#btnWebcamMode')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('#btnHeaderExportVideo')).toBeHidden();

  await page.getByRole('tab', { name: /video/i }).click();
  await expect(page.locator('#btnVideoMode')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('#btnHeaderExportVideo')).toBeVisible();
  await expect(page.locator('#btnHeaderExportVideo')).toBeDisabled();

  await page.locator('#videoFileInput').setInputFiles(SUBJECT_VIDEO_FIXTURE);
  await expect(page.locator('#videoTimelineShell')).toBeVisible();
  await expect(page.locator('#btnHeaderExportVideo')).toBeEnabled();

  await page.getByRole('tab', { name: /webcam/i }).click();
  await expect(page.locator('#btnHeaderExportVideo')).toBeHidden();
});

test('specific-color detection exposes an editable target color', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('#chkBlobTracking').check();
  await page.locator('#btnToggleAdvancedOptions').click();

  const targetColor = page.locator('#inpTargetColor');
  await expect(targetColor).toBeVisible();
  await targetColor.fill('#2a7fff');
  await expect(targetColor).toHaveValue('#2a7fff');
  await expect(page.locator('#targetColorValue')).toHaveText('#2A7FFF');
  await expect(page.locator('#cfgTargetColorStatus')).toContainText(
    'Color objetivo actualizado.',
  );
  await page.locator('#btnAdvancedHsv').click();
  await page.locator('#sldHMin').fill('20');
  await expect(page.locator('#valHMin')).toHaveText('20');
  await page.locator('input[name="detMode"][value="lights"]').check();
  await expect(targetColor).toBeHidden();
  await page.locator('input[name="detMode"][value="manual"]').check();
  await expect(targetColor).toHaveValue('#2a7fff');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const settings = JSON.parse(localStorage.getItem('hatewebcam_config'));
        return settings?.effectSettings?.blob?.hsvMin?.[0];
      }),
    )
    .toBe(20);
});

test('boot failure shows a visible error', async ({ page }) => {
  // Simulate a broken document contract: the controller cannot start without
  // its base preview elements and must render the recoverable boot error.
  await page.addInitScript(() => {
    const querySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function (selector) {
      if (selector === '#previewCanvas') return null;
      return querySelector.call(this, selector);
    };
  });

  await page.goto('/');

  await expect(page.getByRole('heading')).toContainText(
    'No se pudo iniciar HateWebcam',
  );
});

test('runtime vendor assets are served from dist', async ({ request }) => {
  for (const path of [
    '/vendor/mediabunny/mediabunny.min.mjs',
    '/vendor/mediapipe/face_mesh/face_mesh.js',
    '/vendor/mediapipe/tasks-vision/wasm/vision_wasm_internal.js',
    '/vendor/mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm',
    '/vendor/mediapipe/pose_landmarker/pose_landmarker_lite.task',
    '/vendor/mediapipe/image_segmenter/selfie_segmenter.tflite',
  ]) {
    const response = await request.get(path);
    expect(response.ok()).toBeTruthy();
  }
});

test('Visual FX only initializes person assets when requested', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const failures = [];
  const requestedSubjectAssets = new Set();
  const trackedAssetPatterns = [
    /pose_landmarker_lite\.task$/,
    /vision_wasm(?:_\w+)?_internal\.js(?:\?|$)/,
    /vision_wasm(?:_\w+)?_internal\.wasm(?:\?|$)/,
    /selfie_segmenter\.tflite$/,
  ];

  const classifySubjectAsset = (url) => {
    const path = new URL(url).pathname;
    const file = path.split('/').pop() || '';
    if (file === 'pose_landmarker_lite.task') return 'pose';
    if (/vision_wasm.*_internal\.js$/.test(file)) return 'wasm-js';
    if (/vision_wasm.*_internal\.wasm$/.test(file)) return 'wasm-bin';
    if (file === 'selfie_segmenter.tflite') return 'segmenter';
    return null;
  };

  // Firefox does not report the vision loader script fetched by the subject
  // worker to page or context network events (its WASM and model fetches are
  // reported). The loader is still required for the graph to start, which the
  // Chromium run asserts; Firefox keeps the pose, WASM and failure checks.
  const observesWorkerScriptLoads = test.info().project.name !== 'firefox';
  const subjectAssetsReady = () => {
    const kinds = new Set(
      [...requestedSubjectAssets]
        .map((name) => classifySubjectAsset(`http://local/${name}`))
        .filter(Boolean),
    );
    return (
      kinds.has('pose') &&
      kinds.has('wasm-bin') &&
      (!observesWorkerScriptLoads || kinds.has('wasm-js'))
    );
  };

  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    const knownMediaPipeNoise = [
      'OpenGL error checking is disabled',
      'GPU stall due to ReadPixels',
      'Created TensorFlow Lite XNNPACK delegate for CPU',
      'Feedback manager requires a model with a single signature inference',
      'landmark_projection_calculator.cc',
      'Using NORM_RECT without IMAGE_DIMENSIONS',
      'WebGL: non-portable extension enabled: WEBGL_polygon_mode',
    ];
    if (knownMediaPipeNoise.some((text) => message.text().includes(text))) {
      return;
    }
    if (
      message.type() === 'warning' &&
      message.text().includes('Error starting camera')
    ) {
      return;
    }
    if (message.type() === 'error' || message.type() === 'warning') {
      failures.push(`console.${message.type()}: ${message.text()}`);
    }
  });
  page.on('requestfailed', (request) => {
    failures.push(
      `requestfailed: ${request.url()} ${request.failure()?.errorText || ''}`,
    );
  });
  page.on('response', (response) => {
    const url = response.url();
    if (!trackedAssetPatterns.some((pattern) => pattern.test(url))) return;
    const kind = classifySubjectAsset(url);
    if (!kind) return;
    const label = url.split('/').pop()?.split('?')[0] || kind;
    if (response.ok()) requestedSubjectAssets.add(label);
    else failures.push(`HTTP ${response.status()}: ${url}`);
  });

  await page.goto('/');
  await page.getByRole('tab', { name: /video/i }).click();
  await page.locator('#videoFileInput').setInputFiles(SUBJECT_VIDEO_FIXTURE);
  await expect(page.locator('#videoTimelineShell')).toBeVisible();
  await page
    .locator('.timeline-palette-chip[data-effect-type="visual-fx"]')
    .click();

  await expect(page.locator('.timeline-item-label')).toContainText('Recursive');
  expect([...requestedSubjectAssets]).toEqual([]);
  await page.locator('#visual-target-person').click();
  // The fixture is short: keep a frame inside the effect clip visible while
  // MediaPipe initializes, instead of racing playback against WASM startup.
  await page.locator('#videoSeek').evaluate((seek) => {
    const duration = Number(seek.max) || 1;
    seek.value = String(Math.min(0.1, duration / 2));
    seek.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(() => subjectAssetsReady(), { timeout: 45_000 }).toBe(true);
  await expect(page.locator('#visualFxInlineStatus')).not.toContainText(
    /No se pudo|error/i,
  );
  expect(failures).toEqual([]);
});

test('language follows the browser and a discreet persisted override', async ({
  browser,
}) => {
  const englishContext = await newContext(browser, { locale: 'en-US' });
  const page = await englishContext.newPage();

  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#languageSelect')).toHaveValue('en');
  await expect(page.locator('#languageSelect')).toHaveAttribute(
    'aria-label',
    'Language',
  );
  await expect(page.locator('#performanceModeSelect option')).toHaveText([
    'Automatic',
    'Smoother',
    'Balanced',
    'More detail',
  ]);
  const englishUi = await page.locator('body').textContent();
  expect(englishUi).not.toMatch(/[áéíóúñ¿¡]/i);
  expect(englishUi).not.toMatch(
    /\b(Ajustes|Cámara|Caras|Pestañeos|Temporizador|Guardar|Eliminar|Restablecer|Exportación|Importar|Seleccionar|Recuadro|Desenfoque)\b/i,
  );

  await page.locator('#chkBlobTracking').check();
  await expect(page.locator('#effectConfigBlob')).not.toBeEmpty();
  expect(await page.locator('#effectConfigBlob').textContent()).not.toMatch(
    /[áéíóúñ¿¡]/i,
  );

  await page.locator('#btnToggleAdvancedOptions').click();
  let profilePromptMessage = '';
  page.once('dialog', async (dialog) => {
    profilePromptMessage = dialog.message();
    await dialog.dismiss();
  });
  await page.locator('#btnSaveProfile').click();
  expect(profilePromptMessage).toBe('Name for this preset:');

  await page.locator('#languageSelect').selectOption('es');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.locator('#performanceModeSelect option')).toHaveText([
    'Automático',
    'Más fluido',
    'Balanceado',
    'Más detalle',
  ]);
  await page.reload();
  await expect(page.locator('#languageSelect')).toHaveValue('es');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');

  await englishContext.close();

  const spanishContext = await newContext(browser, { locale: 'es-AR' });
  const spanishPage = await spanishContext.newPage();
  await spanishPage.goto('/');
  await expect(spanishPage.locator('#languageSelect')).toHaveValue('es');
  await expect(spanishPage.locator('html')).toHaveAttribute('lang', 'es');
  await spanishContext.close();
});

test('language can change while the camera is running', async ({ browser }) => {
  const context = await newContext(browser, { locale: 'es-AR' });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('#previewPlaceholder')).toHaveClass(/hidden/);
  await expect(page.locator('#btnMirrorQuick')).toHaveAttribute(
    'title',
    'Espejo horizontal en vista y captura',
  );
  await page.locator('#languageSelect').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#btnMirrorQuick')).toHaveAttribute(
    'title',
    'Horizontal mirror for preview and capture',
  );
  await expect(page.locator('#btnToggleCamera')).toContainText('Turn off');
  await page.locator('#btnRecord').click();
  await expect(page.locator('#captureStatus')).toContainText(
    /Recording started/i,
  );
  await page.locator('#btnRecord').click();
  await expect(page.locator('#captureStatus')).toContainText(
    /Recording stopped|Video ready/i,
  );
  await context.close();
});

test('status messages follow a language change while they are visible', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('#btnRecord').click();
  await page.waitForTimeout(1200);
  await page.locator('#btnRecord').click();
  await expect(page.locator('#captureStatus')).toContainText(
    'Video listo en vista previa',
  );
  await page.locator('#languageSelect').selectOption('en');
  await expect(page.locator('#captureStatus')).toContainText(
    'Video ready in the preview',
  );
});
