import assert from 'node:assert/strict';
import { finishPaletteDrag } from '../src/app/video-editor/palette-drag.ts';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getProcessingFrameDimensions,
  getPreviewFrameDimensions,
} from '../src/presentation/preview-metrics.ts';
import {
  calculateExportBitrate,
  calculateFrameDurationUs,
  calculateExportFrameCount,
  calculateFrameRateFromMediaTimes,
  calculateFrameTimestampUs,
  calculateSourceAverageBitrate,
  canCopyAudioCodecToFormat,
  chooseEditorExportFormat,
  diagnoseVideoExportSupport,
  formatExportDebugInfo,
  formatObservedExportProgress,
  getWebmMuxerCodec,
  normalizeFrameRate,
  buildEditorExportPreflight,
  snapFrameRate,
  shouldAppendFinalFrame,
} from '../src/media/video-export.ts';
import { CameraManager } from '../src/media/camera-manager.ts';
import {
  acquireFaceMesh,
  adaptiveInferenceInterval,
  createFaceMesh,
  disposeIdleFaceMesh,
  releaseFaceMesh,
} from '../src/media/effects/face-mesh-client.ts';
import {
  canWarmFaceMesh,
  faceMeshFileUrl,
  fetchFaceMeshAssets,
  releaseFaceMeshAssets,
} from '../src/media/face-mesh-loader.ts';
import {
  classifyCameraError,
  getCameraStatePresentation,
} from '../src/app/camera-state.ts';
import {
  formatBytes,
  formatDuration,
  formatDurationDetailed,
  formatVideoBitrate,
  formatVideoFps,
  getRecommendedVideoBitrate,
  normalizeVideoFps,
  pickSupportedMimeType,
  snapVideoSourceFps,
  timestamp,
} from '../src/domain/media-format.ts';
import { VideoTimeline } from '../src/domain/editor/video-timeline.ts';
import { EditorHistory } from '../src/domain/editor/editor-history.ts';
import { BlobTracking } from '../src/media/effects/blob-tracking.ts';
import { BlinkDetection } from '../src/media/effects/blink-detection.ts';
import { FaceDetection } from '../src/media/effects/face-detection.ts';
import { RENDER_PROFILES } from '../src/media/render-engine.ts';
import { calculateTimelineTickInterval } from '../src/presentation/timeline-view.ts';
import {
  DEFAULT_IMAGE_SETTINGS,
  PERFORMANCE_MODE_PRESETS,
  TIMELINE_TRACK_COUNT,
} from '../src/domain/constants.ts';
import { EditAssistController } from '../src/app/edit-assist-controller.ts';
import {
  getEditorUiState,
  subscribeEditorUiState,
  updateEditorUiState,
} from '../src/lib/editor/editor-state.ts';
import { SettingsStore } from '../src/app/settings-store.ts';
import { initializeWebcam } from '../src/app/init.ts';
import {
  loadWebcamSettings,
  normalizeFaceLabel,
  readFaceLabel,
  readQuickDetectorSettings,
} from '../src/domain/webcam-settings.ts';
import { Detectors } from '../src/media/detectors.ts';
import { WebcamCamera } from '../src/app/webcam-camera.ts';
import {
  TimelineEffects,
  automationIntensity,
  blendLook,
} from '../src/app/video-editor/timeline-effects.ts';
import { normalizeLookClipConfig } from '../src/app/video-editor/look-config.ts';
import { VideoTransport } from '../src/app/video-editor/transport.ts';
import { EditorProjects } from '../src/app/video-editor/projects.ts';
import { PreviewRenderer } from '../src/presentation/preview-renderer.ts';
import { VideoExporter } from '../src/app/video-editor/export.ts';
import { applyEditorExportPreset } from '../src/domain/export-settings.ts';
import { EditorWorkspace } from '../src/app/video-editor/workspace.ts';
import {
  copySelectedVideoEffects,
  pasteVideoEffects,
} from '../src/app/video-editor/timeline-clipboard.ts';
import { TimelineView } from '../src/presentation/timeline-view.ts';
import {
  createDefaultVisualConfig,
  migrateProjectToV2,
  normalizeVisualConfig,
} from '../src/media/visual-fx/config.ts';
import { SubjectMotionAnalyzer } from '../src/media/subject/subject-motion.ts';
import {
  createSeededRandom,
  seededInt,
} from '../src/media/subject/subject-prng.ts';
import { VisualFxSession } from '../src/app/video-editor/visual-fx-session.ts';
import {
  createStatusChannel,
  editorStatusChannel,
} from '../src/presentation/status-channel.ts';
import { showStatus, hideStatusLater } from '../src/presentation/feedback.ts';
import {
  SubjectMask,
  normalizeMaskBuffer,
  smoothMaskTemporal,
} from '../src/media/subject/subject-mask.ts';
import {
  buildLocalMotionRegions,
  getMotionAt,
  getStrongestMotionRegion,
} from '../src/media/subject/subject-local-motion.ts';
import {
  mapNormToCanvas,
  mapNormToSubjectSpace,
  getVideoDrawMetrics,
} from '../src/media/subject/subject-frame-map.ts';
import { SubjectAnalysisCache } from '../src/media/subject/subject-cache.ts';
import {
  SUBJECT_ANALYSIS_STATUS,
  SubjectAnalyzer,
} from '../src/media/subject/subject-analyzer.ts';
import { resolveSubjectAssetUrls } from '../src/media/subject/mediapipe-paths.ts';
import {
  estimateTempoFromSamples,
  extractMediaAudioSamples,
} from '../src/media/audio-tempo-analyzer.ts';
import {
  getShellState,
  subscribeShellState,
  updateShellState,
} from '../src/lib/shell/shell-bridge.ts';
import {
  getDetectorChips,
  subscribeDetectorChips,
  updateDetectorChip,
} from '../src/lib/preview/preview-bridge.ts';
import {
  getCameraSourceState,
  resetCameraSourceState,
  resolveCameraDeviceSelection,
  subscribeCameraSourceState,
  updateCameraSourceState,
} from '../src/lib/webcam/camera-source-bridge.ts';
import { deriveDetectorExtras } from '../src/lib/webcam/panel-state.ts';
import { englishMessages } from '../src/lib/i18n/catalog.ts';
import { setLocale } from '../src/lib/i18n/locale-state.ts';
import { translate } from '../src/lib/i18n/translate.ts';
import {
  PhotoCountdown,
  RecordingSession,
} from '../src/lib/capture/media-sessions.ts';

function mockGlobal(name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
  return () => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  };
}

function checkSettingsStoreRejectsNonObjectState() {
  for (const raw of ['null', '"unexpected"', '[]', '42']) {
    const store = new SettingsStore({
      storage: { getItem: () => raw },
    });
    assert.deepEqual(
      store.loadObject('settings'),
      {},
      `stored ${raw} must fall back to a settings object`,
    );
  }

  const saved = { flipH: true };
  const store = new SettingsStore({
    storage: { getItem: () => JSON.stringify(saved) },
  });
  assert.deepEqual(store.loadObject('settings'), saved);
}

function checkWebcamSettingsMigrateOnce() {
  let saved = {
    flipH: true,
    quickDetectorSettings: {
      faceVisualMode: 'pixelate',
      faceLabelText: 'TEST',
    },
    imageSettings: { previewQuality: 'high', exposure: 12 },
    effectSettings: { blob: { targetColor: '#112233' } },
  };
  let writes = 0;
  const store = new SettingsStore({
    storage: {
      getItem: () => JSON.stringify(saved),
      setItem: (_key, value) => {
        writes += 1;
        saved = JSON.parse(value);
      },
    },
  });
  const migrated = loadWebcamSettings(store);
  assert.equal(migrated.flipH, false);
  assert.equal(migrated.quickDetectorSettings.faceShowBox, true);
  assert.equal(migrated.quickDetectorSettings.faceShowBlur, false);
  assert.equal(migrated.quickDetectorSettings.faceLabelText, 'TEST');
  assert.equal(
    readQuickDetectorSettings(migrated.quickDetectorSettings).faceLabelMode,
    'text',
  );
  assert.deepEqual(migrated.imageSettings, {
    previewQuality: 'balanced',
    exposure: 12,
  });
  assert.equal(migrated.effectSettings.blob.targetColor, '#112233');
  assert.equal(migrated.mirrorPreview, false, 'the phone mirror is opt-in');
  assert.equal(writes, 5);

  saved.flipH = true;
  saved.imageSettings.previewQuality = 'high';
  const restarted = loadWebcamSettings(store);
  assert.equal(restarted.flipH, true);
  assert.equal(restarted.imageSettings.previewQuality, 'high');
  assert.equal(writes, 5);
}

async function checkCameraStreamCleanup() {
  let trackStopped = false;
  const stream = {
    getTracks: () => [
      {
        stop: () => {
          trackStopped = true;
        },
      },
    ],
    getVideoTracks: () => [],
  };
  const navigator = {
    mediaDevices: {
      getUserMedia: async () => stream,
    },
  };
  const restoreNavigator = mockGlobal('navigator', navigator);
  try {
    const camera = new CameraManager();
    const video = {
      srcObject: null,
      play: async () => {
        const error = new Error('play_failed');
        error.name = 'NotAllowedError';
        throw error;
      },
    };

    const started = await camera.start(video);
    assert.equal(started, false);
    assert.equal(
      trackStopped,
      true,
      'failed playback must stop the acquired track',
    );
    assert.equal(camera.stream, null);
    assert.equal(video.srcObject, null);
    assert.equal(camera.isRunning(), false);
  } finally {
    restoreNavigator();
  }
}

function checkCameraPreservesSupportedFps() {
  const restoreNavigator = mockGlobal('navigator', {
    userAgent: '',
    mediaDevices: {},
  });
  let preferred;
  let requested;
  try {
    const camera = new CameraManager();
    preferred = camera._buildVideoConstraints();
    requested = camera._buildVideoConstraints(null, { fps: 30 });
  } finally {
    restoreNavigator();
  }

  assert.equal(
    preferred.video.frameRate.ideal,
    30,
    'camera should default to 30 FPS',
  );
  assert.equal(
    'max' in preferred.video.frameRate,
    false,
    'camera FPS must not be capped',
  );
  assert.equal(
    requested.video.frameRate.ideal,
    30,
    'an explicit camera FPS should be preserved',
  );
}

async function checkFaceMeshFallsBackAfterClassicWorkerFailure() {
  let workerTerminated = false;
  let fallbackInitialized = false;
  let fallbackImage = null;
  class ClassicWorker {
    constructor(url, options) {
      assert.match(url.pathname, /face-mesh-worker\.ts$/);
      assert.equal(options, undefined);
    }
    postMessage(message) {
      assert.equal(message.type, 'init');
      queueMicrotask(() =>
        this.onmessage({
          data: { id: message.id, error: 'worker_init_failed' },
        }),
      );
    }
    terminate() {
      workerTerminated = true;
    }
  }
  class FaceMeshFallback {
    setOptions() {}
    onResults() {}
    async initialize() {
      fallbackInitialized = true;
    }
    async send({ image }) {
      fallbackImage = image;
    }
    async close() {}
  }
  const restore = [
    mockGlobal('document', {
      baseURI: 'http://localhost/',
      createElement: () => ({ getContext: () => ({ fillRect() {} }) }),
    }),
    mockGlobal('console', { ...console, warn() {} }),
    mockGlobal('Worker', ClassicWorker),
    mockGlobal('OffscreenCanvas', class {}),
    mockGlobal('createImageBitmap', () => {
      throw new Error('Fallback should receive the original image');
    }),
    mockGlobal('FaceMesh', FaceMeshFallback),
  ];
  try {
    const mesh = createFaceMesh({
      locateFile: (file) => 'vendor/face_mesh/' + file,
    });
    await mesh.initialize();
    assert.equal(workerTerminated, true);
    assert.equal(fallbackInitialized, true);
    const image = {};
    await mesh.send({ image });
    assert.equal(fallbackImage, image);
    await mesh.close();
  } finally {
    for (const restoreGlobal of restore.reverse()) restoreGlobal();
  }
}

function checkReusableMorphologyBuffers() {
  let now = 0;
  let analysisCount = 0;
  const fakeContext = {
    drawImage() {},
    getImageData: (x, y, width, height) => {
      analysisCount++;
      return { data: new Uint8ClampedArray(width * height * 4) };
    },
  };
  const document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => fakeContext,
    }),
  };
  const restoreDocument = mockGlobal('document', document);
  const restorePerformance = mockGlobal('performance', { now: () => now });
  const effect = new BlobTracking();
  effect._ensureBuffers(3, 3);

  const firstBuffer = effect._morphBufferA;
  const centroids = effect.centroids;
  const input = new Uint8Array(9).fill(255);
  effect._erode(input, firstBuffer, 3, 3);
  assert.deepEqual(Array.from(firstBuffer), [0, 0, 0, 0, 255, 0, 0, 0, 0]);

  effect._ensureBuffers(3, 3);
  assert.equal(
    effect._morphBufferA,
    firstBuffer,
    'same dimensions must reuse buffers',
  );
  effect.reset();
  assert.equal(
    effect.centroids,
    centroids,
    'reset must reuse the centroids array',
  );

  effect.setColorFromPixel(255, 0, 0);
  assert.equal(effect.targetColor, '#ff0000');
  assert.deepEqual(
    Array.from(effect.hsvMin),
    [169, 195, 135],
    'red selection must wrap the hue range',
  );
  assert.deepEqual(Array.from(effect.hsvMax), [11, 255, 255]);
  assert.equal(effect.setColorFromHex('#00c853'), true);
  assert.equal(effect.targetColor, '#00c853');
  assert.equal(effect.setColorFromHex('invalid'), false);

  const blob = { x: 0, y: 0, width: 20, height: 20, area: 400, cx: 10, cy: 10 };
  const moveBy = (distance) => {
    effect._trackedBlobs = [];
    effect._stabilizeBlobs([blob], 0);
    const next = { ...blob, x: distance, cx: 10 + distance };
    return effect._stabilizeBlobs([next], 30)[0].x / distance;
  };
  assert.ok(moveBy(1) < 0.7, 'the jitter of a still object is smoothed');
  assert.ok(moveBy(16) > 0.9, 'the box of a moving object does not trail');
  assert.equal(
    effect._stabilizeBlobs([], 100).length,
    1,
    'short detection gaps must not flicker',
  );
  assert.equal(
    effect._stabilizeBlobs([], 220).length,
    0,
    'stale detections must disappear',
  );
  effect.setConfig({ labelSize: 99 });
  assert.equal(
    effect.getConfig().labelSize,
    32,
    'blob label size must clamp high values',
  );
  effect.setConfig({ labelSize: 2 });
  assert.equal(
    effect.getConfig().labelSize,
    8,
    'blob label size must clamp low values',
  );

  effect.processFrame(fakeContext, { width: 100, height: 100 });
  now = 20;
  effect.processFrame(fakeContext, { width: 100, height: 100 });
  assert.equal(
    analysisCount,
    1,
    'blob analysis must be reused between video frames',
  );
  now = 50;
  effect.processFrame(fakeContext, { width: 100, height: 100 });
  assert.equal(
    analysisCount,
    2,
    'blob analysis must resume at its configured interval',
  );

  now = 100;
  effect.processFrame(fakeContext, { width: 640, height: 360 });
  const workSize = [effect._workW, effect._workH];
  now = 150;
  effect.processFrame(fakeContext, { width: 1600, height: 900 });
  assert.deepEqual(
    [effect._workW, effect._workH],
    workSize,
    'preview quality must not change detector resolution',
  );
  const previewAnalysisCount = analysisCount;
  now = 151;
  effect.processFrame(
    fakeContext,
    { width: 1600, height: 900 },
    null,
    RENDER_PROFILES.preview,
  );
  assert.equal(
    analysisCount,
    previewAnalysisCount,
    'preview profile must keep detector throttling',
  );
  effect.processFrame(
    fakeContext,
    { width: 1600, height: 900 },
    null,
    RENDER_PROFILES.export,
  );
  assert.equal(
    analysisCount,
    previewAnalysisCount + 1,
    'export profile must force per-frame analysis',
  );
  let posted = 0;
  let synchronous = 0;
  effect._worker = {
    postMessage() {
      posted++;
    },
  };
  effect._workerBusy = false;
  effect._analyzeImageData = () => {
    synchronous++;
  };
  now = 260;
  effect.processFrame(
    fakeContext,
    { width: 1600, height: 900 },
    null,
    RENDER_PROFILES.recording,
  );
  assert.equal(posted, 1, 'recording must dispatch detection to its worker');
  const reads = analysisCount;
  for (now = 310; now <= 1000; now += 50) {
    effect.processFrame(
      fakeContext,
      { width: 1600, height: 900 },
      null,
      RENDER_PROFILES.recording,
    );
  }
  assert.equal(
    analysisCount,
    reads,
    'busy worker must not trigger pixel readbacks',
  );
  assert.equal(
    synchronous,
    0,
    'busy worker must not block recording with synchronous analysis',
  );
  effect._workerBusy = false;
  effect.processFrame(
    fakeContext,
    { width: 1600, height: 900 },
    null,
    RENDER_PROFILES.recording,
  );
  assert.equal(
    posted,
    2,
    'recording must resume analysis once the worker is free',
  );
  effect._worker = null;
  effect._workerBusy = false;
  now += 120;
  effect.processFrame(
    fakeContext,
    { width: 1600, height: 900 },
    null,
    RENDER_PROFILES.recording,
  );
  assert.equal(
    synchronous,
    1,
    'unavailable worker must retain synchronous fallback',
  );
  effect._worker = {
    postMessage() {
      posted++;
    },
  };
  effect.processFrame(
    fakeContext,
    { width: 1600, height: 900 },
    null,
    RENDER_PROFILES.export,
  );
  assert.equal(
    synchronous,
    2,
    'export must still analyze the exact frame synchronously',
  );
  restorePerformance();
  restoreDocument();
}

function checkBlinkDetectionUsesRefinedEyeLandmarks() {
  let options;
  let closeCalls = 0;
  class FaceMesh {
    setOptions(value) {
      options = value;
    }
    onResults() {}
    initialize() {
      return Promise.resolve();
    }
    close() {
      closeCalls += 1;
      return Promise.resolve();
    }
  }
  const restoreFaceMesh = mockGlobal('FaceMesh', FaceMesh);
  const effect = new BlinkDetection();
  effect.dispose();
  assert.equal(closeCalls, 0, 'a released FaceMesh waits for reuse');
  disposeIdleFaceMesh();
  restoreFaceMesh();
  assert.equal(
    options.refineLandmarks,
    true,
    'blink detection needs refined eye landmarks',
  );
  assert.equal(
    effect.minClosedFrames,
    1,
    'blink response should not wait for extra frames',
  );
  assert.equal(
    effect._earSmoothing,
    0.35,
    'eye smoothing must prioritize low latency',
  );
  assert.equal(
    closeCalls,
    1,
    'disabled blink detection must close FaceMesh once the pool lets go',
  );
}

async function checkBlinkCallbackClearsWhenBlobDisabled() {
  const detectors = new Detectors({});
  detectors.blob = {};
  detectors.blink = {
    callback: () => {},
    setBlinkCallback(callback) {
      this.callback = callback;
    },
  };
  await detectors.setEnabled('blob', false, { quiet: true });
  assert.equal(detectors.blob, null);
  assert.equal(
    detectors.blink.callback,
    null,
    'blink must stop calling color tracking when color detector is disabled',
  );
}

function checkFaceDetectionUsesRefinedEyeLandmarks() {
  let options;
  let closeCalls = 0;
  class FaceMesh {
    setOptions(value) {
      options = value;
    }
    onResults() {}
    initialize() {
      return Promise.resolve();
    }
    close() {
      closeCalls += 1;
      return Promise.resolve();
    }
  }
  const restoreDocument = mockGlobal('document', {
    createElement: () => ({ getContext: () => ({}) }),
  });
  const restoreFaceMesh = mockGlobal('FaceMesh', FaceMesh);
  const effect = new FaceDetection();
  effect.dispose();
  disposeIdleFaceMesh();
  restoreFaceMesh();
  restoreDocument();
  assert.equal(
    options.refineLandmarks,
    true,
    'shared face landmarks must preserve blink accuracy',
  );
  assert.equal(
    effect.processIntervalMs,
    30,
    'face analysis must refresh near video frame rate',
  );
  assert.equal(
    effect.boxSmoothing,
    0.5,
    'face boxes must respond without excessive lag',
  );
  assert.equal(
    effect.detectionHoldMs,
    280,
    'short gaps may be held without leaving stale boxes',
  );
  assert.equal(effect.showBox, true, 'face boxes must be enabled by default');
  assert.equal(effect.showBlur, false, 'face blur must be opt-in');
  assert.equal(
    closeCalls,
    1,
    'disabled face detection must close FaceMesh once the pool lets go',
  );
  effect.setConfig({ labelSize: 99 });
  assert.equal(
    effect.getConfig().labelSize,
    32,
    'face label size must clamp high values',
  );
  effect.setConfig({ labelSize: 2 });
  assert.equal(
    effect.getConfig().labelSize,
    8,
    'face label size must clamp low values',
  );
  effect.setConfig({ visualMode: 'hybrid' });
  assert.equal(effect.showBox, true, 'hybrid mode must keep box enabled');
  assert.equal(effect.showBlur, true, 'hybrid mode must keep blur enabled');
  assert.equal(
    effect.getConfig().visualMode,
    'hybrid',
    'legacy visualMode must stay compatible',
  );
  effect.setConfig({ showBox: false, showBlur: true });
  assert.equal(
    effect.getConfig().visualMode,
    'pixelate',
    'blur-only mode must map to pixelate',
  );
}

function checkVideoTimelineIntervals() {
  const timeline = new VideoTimeline(20);
  timeline.setTrim(2, 18);
  const look = timeline.add('look', 2, 8, { contrast: 120 });
  const face = timeline.add('face', 6, 10, { visualMode: 'pixelate' });

  assert.deepEqual(
    Array.from(timeline.activeAt(2), (item) => item.type),
    ['look'],
  );
  assert.deepEqual(
    Array.from(timeline.activeAt(6), (item) => item.type),
    ['look', 'face'],
  );
  assert.deepEqual(
    Array.from(timeline.activeAt(8), (item) => item.type),
    ['face'],
    'end boundaries must be exclusive',
  );
  assert.throws(() => timeline.add('look', 7, 9), /superponer/);
  timeline.add('look', 8, 9, { contrast: 90 });
  assert.throws(() => timeline.add('blink', 0, 3), /dentro del recorte/);
  assert.throws(() => timeline.setTrim(4, 16), /fuera del nuevo recorte/);

  timeline.upsert({ ...look, startTime: 3, endTime: 6 });
  timeline.remove(face.id);
  assert.equal(timeline.activeAt(6).length, 0);

  const [left, right] = timeline.split(look.id, 4);
  assert.equal(left.startTime, 3);
  assert.equal(left.endTime, 4);
  assert.equal(right.startTime, 4);
  assert.equal(right.endTime, 6);
  assert.equal(right.config.contrast, 120);
  assert.throws(() => timeline.split(right.id, 4.01), /dentro del clip/);

  const added = timeline.toggleMarker(5.123, 0.08);
  assert.equal(added.action, 'added');
  assert.equal(timeline.markers[0].time, 5.123);
  assert.equal(timeline.markers[0].kind, 'manual');
  assert.equal(timeline.markers[0].source, 'user');
  assert.ok(
    timeline.getSnapPoints().includes(5.123),
    'markers must be timeline snap points',
  );
  timeline.addMarkers([
    {
      time: 6,
      kind: 'beat',
      source: 'edit-assist',
      strength: 0.8,
      label: 'Beat',
    },
    {
      time: 8,
      kind: 'bar',
      source: 'edit-assist',
      strength: 0.9,
      label: 'Compás',
    },
  ]);
  assert.equal(timeline.getMarkersBySource('edit-assist').length, 2);
  const duplicate = timeline.addMarker({
    time: 6.005,
    kind: 'beat',
    source: 'edit-assist',
    strength: 0.3,
  });
  assert.equal(
    timeline.getMarkersBySource('edit-assist').length,
    2,
    'near duplicate edit-assist markers must be ignored',
  );
  assert.equal(duplicate.time, 6);
  const manualSameTime = timeline.addMarker({
    time: 6.005,
    kind: 'manual',
    source: 'user',
  });
  assert.equal(
    manualSameTime.source,
    'user',
    'manual markers are distinct from edit-assist markers',
  );
  assert.equal(timeline.markers.length, 4);
  assert.ok(
    timeline.getSnapPoints().includes(8),
    'edit-assist markers must be timeline snap points',
  );
  timeline.clearMarkersBySource('edit-assist');
  assert.equal(timeline.getMarkersBySource('edit-assist').length, 0);
  assert.equal(
    timeline.getMarkersBySource('user').length,
    2,
    'clearing edit-assist markers must keep user markers',
  );
  const removed = timeline.toggleMarker(5.16, 0.08);
  assert.equal(removed.action, 'removed');
  assert.equal(timeline.markers.length, 1);
}

function checkAudioTempoAnalyzer() {
  const sampleRate = 44100;
  const clickTrack = (bpm, duration = 8) => {
    const samples = new Float32Array(sampleRate * duration);
    const period = 60 / bpm;
    for (let beat = 0; beat < duration / period; beat++) {
      const start = Math.round(beat * period * sampleRate);
      for (
        let index = 0;
        index < 900 && start + index < samples.length;
        index++
      ) {
        samples[start + index] = Math.max(
          samples[start + index] || 0,
          1 - index / 900,
        );
      }
    }
    return samples;
  };

  const samples = clickTrack(120);
  const result = estimateTempoFromSamples(samples, sampleRate);
  assert.ok(
    Math.abs(result.bpm - 120) <= 2,
    `120 BPM pulses should be detected, got ${result.bpm}`,
  );
  assert.ok(
    result.confidence > 0.3,
    'clear pulses should produce usable confidence',
  );
  assert.ok(
    result.beats.length >= 14,
    'clear pulses should produce beat markers',
  );

  const slower = estimateTempoFromSamples(clickTrack(90), sampleRate);
  assert.ok(
    Math.abs(slower.bpm - 90) <= 2,
    `90 BPM pulses should be detected, got ${slower.bpm}`,
  );

  const normalized = estimateTempoFromSamples(clickTrack(45), sampleRate, {
    minBpm: 80,
    maxBpm: 180,
  });
  assert.ok(
    Math.abs(normalized.bpm - 90) <= 2,
    `45 BPM pulses should normalize into range, got ${normalized.bpm}`,
  );

  const silent = estimateTempoFromSamples(
    new Float32Array(sampleRate * 2),
    sampleRate,
  );
  assert.equal(silent.bpm, 0);
  assert.equal(silent.confidence, 0);
  assert.equal(silent.beats.length, 0);

  const empty = estimateTempoFromSamples(new Float32Array(), sampleRate);
  assert.equal(empty.bpm, 0);
  assert.equal(empty.confidence, 0);
  assert.equal(empty.beats.length, 0);
}

function checkEditAssistManualControls() {
  const timeline = new VideoTimeline(10);
  timeline.addMarker({ time: 3, source: 'user' });
  const controller = new EditAssistController({
    getSourceFile: () => ({}),
    getTimeline: () => timeline,
    isExporting: () => false,
    pushHistory() {},
    renderTimeline() {},
    updateTimelineHint() {},
  });
  controller.result = {
    bpm: 120,
    confidence: 0.8,
    beats: [{ time: 0.2, strength: 1 }],
  };
  controller.manualBpm = 120;

  controller.scaleBpm(0.5);
  assert.equal(controller.effectiveBpm, 60, 'half BPM control should apply');
  controller.scaleBpm(2);
  assert.equal(controller.effectiveBpm, 120, 'double BPM control should apply');
  controller.shiftOffset(10);
  controller.applyMarkers(8);

  const generated = timeline.getMarkersBySource('edit-assist');
  assert.equal(controller.markerStep, 8);
  assert.equal(generated[0].time, 0.21, 'offset should move generated grid');
  assert.equal(generated.length, 3, 'density 8 should keep every 8th beat');
  assert.equal(
    timeline.getMarkersBySource('user').length,
    1,
    'Edit Assist must not delete manual markers',
  );

  controller.clearMarkers();
  assert.equal(timeline.getMarkersBySource('edit-assist').length, 0);
  assert.equal(timeline.getMarkersBySource('user').length, 1);
}

async function checkEditAssistDiscardsAnalysisAfterSourceReset() {
  let resolveAnalysis;
  const controller = new EditAssistController(
    { getSourceFile: () => ({}) },
    () => new Promise((resolve) => (resolveAnalysis = resolve)),
  );
  const analysis = controller.analyze();
  assert.equal(controller.isAnalyzing, true);
  controller.reset();
  resolveAnalysis({ bpm: 120, confidence: 0.8, beats: [] });
  await analysis;
  assert.equal(controller.result, null);
  assert.equal(controller.isAnalyzing, false);
}

async function checkMediaAudioExtraction() {
  const sampleRate = 44100;
  const frames = sampleRate;
  const channels = 2;
  const data = new Float32Array(frames * channels);
  for (let beat = 0; beat < 2; beat++) {
    const start = Math.round(beat * 0.5 * sampleRate);
    for (let index = 0; index < 900; index++) {
      const value = 1 - index / 900;
      data[(start + index) * channels] = value;
      data[(start + index) * channels + 1] = value;
    }
  }
  class FakeSample {
    constructor() {
      this.sampleRate = sampleRate;
      this.numberOfFrames = frames;
      this.numberOfChannels = channels;
      this.closed = false;
    }
    allocationSize() {
      return data.byteLength;
    }
    copyTo(destination) {
      destination.set(data);
    }
    close() {
      this.closed = true;
    }
  }
  class BlobSource {
    constructor(file) {
      this.file = file;
    }
  }
  class Input {
    constructor() {
      this.disposed = false;
    }
    async canRead() {
      return true;
    }
    async getPrimaryAudioTrack() {
      return {};
    }
    dispose() {
      this.disposed = true;
    }
  }
  class AudioSampleSink {
    async *samples() {
      yield new FakeSample();
    }
  }
  const extracted = await extractMediaAudioSamples(new Blob(['video']), {
    mediaModule: { Input, BlobSource, ALL_FORMATS: [], AudioSampleSink },
  });
  assert.equal(extracted.sampleRate, sampleRate);
  assert.equal(extracted.samples.length, frames);
  assert.ok(
    extracted.samples.some((value) => value > 0.9),
    'decoded media samples must be mixed to mono',
  );
}

function checkStableExportDefaults() {
  assert.equal(DEFAULT_IMAGE_SETTINGS.editorExportFormat, 'webm');
  assert.equal(DEFAULT_IMAGE_SETTINGS.editorCopyAudio, false);
  assert.equal(DEFAULT_IMAGE_SETTINGS.experimentalExportFeatures, false);
}

function checkEditorExportPresets() {
  const imageSettings = { ...DEFAULT_IMAGE_SETTINGS };
  applyEditorExportPreset(imageSettings, 'experimental-mp4');
  assert.equal(imageSettings.editorExportPreset, 'experimental-mp4');
  assert.equal(imageSettings.experimentalExportFeatures, true);
  assert.equal(imageSettings.editorExportFormat, 'mp4');
  assert.equal(imageSettings.editorCopyAudio, true);

  applyEditorExportPreset(imageSettings, 'chroma');
  assert.equal(imageSettings.editorExportMode, 'effects-chroma');
  assert.equal(imageSettings.editorExportFormat, 'webm');
  assert.equal(imageSettings.editorCopyAudio, false);
}

function checkTimelineClipSnappingHelper() {
  const app = {
    editor: {
      timeline: {
        trimStart: 0,
        trimEnd: 10,
        duration: 10,
        markers: [{ id: 'm1', time: 2.5 }],
        items: [{ id: 'a', type: 'blob', startTime: 1, endTime: 4 }],
        getSnapPoints() {
          return [this.trimStart, this.trimEnd, this.markers[0].time, 1, 4];
        },
      },
    },
    videoEl: { currentTime: 6 },
    chkTimelineSnap: { checked: true },
    timelineZoom: 1,
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
  };
  const workspace = new EditorWorkspace(app.editor, app, app);
  assert.deepEqual(
    workspace.resolveTimelineClipTimes({
      type: 'blob',
      startTime: 4.04,
      endTime: 7.04,
    }),
    { startTime: 4, endTime: 7 },
    'new clips must snap to the nearest same-track edge',
  );
  assert.deepEqual(
    workspace.resolveTimelineClipTimes({
      type: 'face',
      startTime: 5.9,
      endTime: 7.9,
    }),
    { startTime: 6, endTime: 8 },
    'new clips must snap to the playhead when it is closer',
  );
  assert.equal(
    workspace.snapTimelineTime(2.46),
    2.5,
    'timeline cursor must snap to markers',
  );
  assert.equal(
    workspace.getTimelineTrackCount(),
    6,
    'timeline layout must include the video row plus every effect track',
  );
  assert.deepEqual(
    workspace.getTimelineRowStyle(2),
    { top: 'calc(2 * 100% / 6)', height: 'calc(100% / 6)' },
    'timeline clips must fill one of the six track rows',
  );
  assert.deepEqual(
    workspace.getTimelineRowStyle(4),
    { top: 'calc(4 * 100% / 6)', height: 'calc(100% / 6)' },
    'face clips must sit in the faces row, not the eyes row',
  );
}

function checkTimelineClipsMountInTheirTrack() {
  assert.equal(TIMELINE_TRACK_COUNT, 6);
  const app = { editor: { timeline: { duration: 10 } } };
  const workspace = new EditorWorkspace(app.editor, app, app);
  const item = {
    id: 'face-clip',
    type: 'face',
    startTime: 2,
    endTime: 4,
    config: {},
  };
  workspace.selectedVideoEffectIds.add(item.id);
  const face = workspace.getTimelineClipView(item);
  const blob = workspace.getTimelineClipView({
    ...item,
    id: 'color-clip',
    type: 'blob',
  });
  assert.equal(face.type, 'face');
  assert.equal(face.top, 'calc(4 * 100% / 6)');
  assert.equal(blob.type, 'blob');
  assert.equal(blob.top, 'calc(3 * 100% / 6)');
  assert.equal(face.selected, true);
  assert.equal(blob.selected, false);
  assert.equal(face.left, '20%');
  assert.equal(face.width, '20%');
  const ruler = new TimelineView().getRulerPresentation(10, 720);
  assert.equal(ruler.width, '720px');
  assert.equal(ruler.ticks[0].left, '0%');
  assert.equal(ruler.ticks.at(-1).left, '100%');
}

function checkTimelineMarkerIntervalsForInsertion() {
  const timeline = new VideoTimeline(10);
  timeline.addMarkers([
    { time: 1, kind: 'beat', source: 'edit-assist' },
    { time: 1.5, kind: 'beat', source: 'edit-assist' },
    { time: 2, kind: 'beat', source: 'edit-assist' },
  ]);
  const app = {
    editor: {
      timeline: timeline,
    },
    videoEl: { currentTime: 0 },
    chkTimelineSnap: { checked: true },
    timelineZoom: 1,
    DEFAULT_TIMELINE_EFFECT_DURATION: 3,
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
  };
  const workspace = new EditorWorkspace(app.editor, app, app);
  assert.deepEqual(
    workspace.resolveTimelineInsertionTimes({
      type: 'blob',
      anchorTime: 1.2,
      duration: 3,
    }),
    { startTime: 1, endTime: 1.5 },
    'new clips dropped on tempo markers should fill the marker interval',
  );
}

function checkTimelineClipboardBasics() {
  const timeline = new VideoTimeline(10);
  const look = timeline.add('look', 1, 2, { contrast: 120 });
  const app = {
    editor: {
      timeline: timeline,
      source: { file: {} },
      history: { push() {} },
    },
    videoEl: { currentTime: 5 },
    selectedVideoEffectId: look.id,
    selectedVideoEffectIds: new Set([look.id]),
    timelineHistorySuspended: false,
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    updateEditorHistoryButtons() {},
    renderVideoTimeline() {},
    updateVideoEffectInspector() {},
    showStatus() {},
  };
  const workspace = new EditorWorkspace(app.editor, app, app);
  workspace.selectedVideoEffectId = look.id;
  workspace.selectedVideoEffectIds = new Set([look.id]);
  app.editor.timelineEffects = { sync: async () => {} };
  copySelectedVideoEffects(workspace, false);
  pasteVideoEffects(workspace, false);
  assert.equal(timeline.items.length, 2, 'paste should add a copied clip');
  assert.equal(timeline.items[1].startTime, 5);
  assert.equal(timeline.items[1].endTime, 6);
  assert.deepEqual(timeline.items[1].config, { contrast: 120 });
}

function checkTimelineClipboardPasteIsAtomic() {
  const timeline = new VideoTimeline(10);
  const look = timeline.add('look', 0, 1, {});
  const blob = timeline.add('blob', 1, 2, {});
  const editorHistory = new EditorHistory();
  const app = {
    editor: {
      timeline: timeline,
      source: { file: {} },
      history: editorHistory,
    },
    videoEl: { currentTime: 9 },
    selectedVideoEffectId: look.id,
    selectedVideoEffectIds: new Set([look.id, blob.id]),
    timelineHistorySuspended: false,
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    updateEditorHistoryButtons() {},
    renderVideoTimeline() {},
    updateVideoEffectInspector() {},
    updateTimelineClipboardStatus() {},
  };
  editorStatusChannel.set(null);
  const workspace = new EditorWorkspace(app.editor, app, app);
  workspace.selectedVideoEffectId = look.id;
  workspace.selectedVideoEffectIds = new Set([look.id, blob.id]);
  copySelectedVideoEffects(workspace, false);
  // Look fits at 9-10, the blob that follows would end past the trim.
  pasteVideoEffects(workspace, false);
  assert.equal(
    timeline.items.length,
    2,
    'a paste that fails midway must not leave partial clips on the timeline',
  );
  assert.equal(
    editorHistory.undoStack.length,
    0,
    'a paste that fails midway must not push an undo entry',
  );
  assert.match(
    editorStatusChannel.get()?.key ?? '',
    /recorte/i,
    'a paste that fails midway should report the trim error',
  );
}

function checkTimelineRectSelectionUsesEveryTrackRow() {
  const timeline = new VideoTimeline(10);
  const look = timeline.add('look', 0, 10, {});
  const blob = timeline.add('blob', 0, 10, {});
  const app = {
    editor: {
      timeline: timeline,
    },
    TIMELINE_EFFECT_META: { look: { row: 1 }, blob: { row: 3 } },
    selectedVideoEffectIds: new Set(),
    selectedVideoEffectId: '',
  };
  const workspace = new EditorWorkspace(app.editor, app, app);
  workspace.getTimelineTrackCount = () => 6;
  workspace.renderVideoTimeline = () => {};
  workspace.updateVideoEffectInspector = () => {};
  workspace.updateAdjustmentsPanelState = () => {};
  workspace.updateEffectTrackHighlight = () => {};
  workspace.setInspectorTab = () => {};

  const bounds = { width: 100, height: 600 };
  const rowHeight = bounds.height / 6;
  workspace.selectVideoEffectsInRect(
    0,
    100,
    rowHeight + 5,
    rowHeight * 2 - 5,
    bounds,
  );
  assert.deepEqual(
    [...workspace.selectedVideoEffectIds],
    [look.id],
    'rect selection should only hit the LOOK row',
  );
  workspace.selectVideoEffectsInRect(
    0,
    100,
    rowHeight * 3 + 5,
    rowHeight * 4 - 5,
    bounds,
  );
  assert.deepEqual(
    [...workspace.selectedVideoEffectIds],
    [blob.id],
    'rect selection should only hit the COLOR row',
  );
}

function checkProjectJsonRoundTrip() {
  const timeline = new VideoTimeline(12);
  timeline.setTrim(1, 10);
  timeline.add('look', 2, 4, { contrast: 120 });
  timeline.addMarker({ time: 3, kind: 'bar', source: 'edit-assist' });
  const app = {
    editor: {
      source: { file: { name: 'clip.mp4', size: 1234 }, fps: 29.97 },
      timeline: timeline,
      editAssist: {
        toJSON: () => ({
          bpm: 128,
          confidence: 0.72,
          offset: 0.184,
          markerStep: 4,
          generatedAt: 1,
        }),
      },
    },
    videoEl: { videoWidth: 1920, videoHeight: 1080 },
    imageSettings: { ...DEFAULT_IMAGE_SETTINGS, editorExportMode: 'webm' },
  };
  const projects = new EditorProjects(app.editor, {
    video: app.videoEl,
    getImageSettings: () => app.imageSettings,
  });
  const project = JSON.parse(JSON.stringify(projects.build()));
  assert.equal(project.version, 2);
  assert.equal(project.source.name, 'clip.mp4');
  assert.equal(project.trim.start, 1);
  assert.equal(project.timeline.items.length, 1);
  assert.equal(project.editAssist.bpm, 128);

  const restored = VideoTimeline.fromJSON(
    { ...project.timeline, trim: project.trim },
    project.source.duration,
  );
  assert.equal(restored.trimStart, 1);
  assert.equal(restored.trimEnd, 10);
  assert.equal(restored.items[0].config.contrast, 120);
  assert.equal(restored.markers[0].source, 'edit-assist');
  assert.throws(() =>
    VideoTimeline.fromJSON(
      { items: [{ type: 'look', startTime: 4, endTime: 2 }] },
      10,
    ),
  );
}

function checkBeatReactiveAutomation() {
  const timeline = new VideoTimeline(8);
  timeline.addMarkers([
    { time: 1, kind: 'beat', source: 'edit-assist' },
    { time: 2, kind: 'beat', source: 'edit-assist' },
  ]);
  const clip = {
    startTime: 0,
    endTime: 4,
    config: { automation: 'beat-pulse' },
  };
  assert.equal(automationIntensity(timeline, clip, 1), 1);
  assert.ok(automationIntensity(timeline, clip, 1.22) < 0.001);
  assert.equal(
    automationIntensity(
      timeline,
      { ...clip, config: { automation: 'alternate-beat' } },
      2.1,
    ),
    0,
  );
  assert.equal(
    automationIntensity(
      timeline,
      { ...clip, config: { automation: 'fade-in' } },
      2,
    ),
    0.5,
  );
  assert.equal(
    blendLook(
      DEFAULT_IMAGE_SETTINGS,
      normalizeLookClipConfig({ contrast: 180, automation: 'fade-in' }),
      automationIntensity(
        timeline,
        { ...clip, config: { automation: 'fade-in' } },
        2,
      ),
    ).contrast,
    140,
  );
}

function checkSplitAllEffectsAtMarkers() {
  const timeline = new VideoTimeline(10);
  timeline.add('look', 0, 10, { contrast: 120 });
  timeline.add('face', 2, 8, { showBox: true });
  timeline.addMarker({ time: 3 });
  timeline.addMarker({ time: 6 });
  const app = {
    editor: {
      timeline: timeline,
      source: { file: {} },
      exportSession: { active: false },
      history: { push() {} },
    },
    selectedVideoEffectId: '',
    selectedVideoEffectIds: new Set(),
    timelineHistorySuspended: false,
    updateEditorHistoryButtons() {},
    renderVideoTimeline() {},
    updateVideoEffectInspector() {},
    updateAdjustmentsPanelState() {},
    updateEffectTrackHighlight() {},
    showStatus() {},
    hideStatus() {},
  };
  const workspace = new EditorWorkspace(app.editor, app, app);
  app.editor.timelineEffects = { sync: async () => {} };
  workspace.splitAllEffectsAtMarkers();
  assert.equal(timeline.items.length, 6);
  assert.deepEqual(
    Array.from(
      timeline.items,
      (item) => `${item.type}:${item.startTime}-${item.endTime}`,
    ),
    ['look:0-3', 'face:2-3', 'look:3-6', 'face:3-6', 'look:6-10', 'face:6-8'],
  );
}

async function checkSequentialExportAdvance() {
  let pauseCalls = 0;
  const app = {
    videoExportPlayback: { playbackRate: 4 },
    videoEl: {
      currentTime: 0,
      ended: false,
      playbackRate: 4,
      pause() {
        pauseCalls += 1;
      },
    },
    editor: {
      exportSession: { active: true },
    },
    seekCalls: 0,
    playCalls: 0,
    waitCalls: 0,
  };
  const exporter = new VideoExporter(app.editor, app);
  exporter.videoExportPlayback = app.videoExportPlayback;
  exporter.seekVideoForExport = async () => {
    app.seekCalls += 1;
  };
  exporter.waitForExportVideoFrame = async () => {
    app.waitCalls += 1;
  };
  exporter.playVideoUntilExportTime = async () => {
    app.playCalls += 1;
  };
  await exporter.advanceVideoForExport(0, 24, 0);
  await exporter.advanceVideoForExport(1 / 24, 24, 1);
  app.videoEl.currentTime = 1 / 24;
  await exporter.advanceVideoForExport(1 / 24, 24, 2);
  app.videoEl.currentTime = 0.2;
  await exporter.advanceVideoForExport(2 / 24, 24, 3);
  assert.equal(
    app.seekCalls,
    1,
    'only the first export frame should require an absolute seek',
  );
  assert.equal(app.playCalls, 1, 'later frames should advance sequentially');
  assert.equal(
    app.waitCalls,
    0,
    'sequential export should not wait for an extra frame after every step',
  );
  assert.equal(
    app.editor.exportSession.skippedFrames,
    1,
    'overshot frames should be reused instead of forcing a late seek',
  );
  assert.equal(
    exporter.videoExportPlayback.playbackRate,
    4,
    'overshot export playback must keep the accelerated rate for later frames',
  );
  assert.equal(
    app.videoEl.playbackRate,
    4,
    'overshot export playback must not slow the video element down',
  );
  assert.equal(
    pauseCalls,
    1,
    'overshot export playback must pause before reusing the current frame',
  );
}

async function checkExportPlaybackPausesAtTarget() {
  let pauseCalls = 0;
  const app = {
    editor: {
      exportSession: { active: true },
    },
    videoExportPlayback: { playbackRate: 4 },
    videoEl: {
      currentTime: 1,
      ended: false,
      playbackRate: 1,
      pause() {
        pauseCalls += 1;
      },
      play: async () => {},
      addEventListener() {},
      removeEventListener() {},
    },
  };
  const exporter = new VideoExporter(app.editor, app);
  exporter.videoExportPlayback = app.videoExportPlayback;
  await exporter.playVideoUntilExportTime(1, 0.01);
  assert.equal(
    pauseCalls,
    1,
    'export playback must pause as soon as the target frame is reached',
  );
}

async function checkExportSeekFallsBackWhenSeekedIsMissing() {
  let currentTime = 4;
  let waited = false;
  let fastSeekCalled = false;
  const app = {
    editor: {
      timeline: { duration: 10 },
    },
    videoEl: {
      readyState: 2,
      get currentTime() {
        return currentTime;
      },
      set currentTime(value) {
        currentTime = value;
      },
      fastSeek() {
        fastSeekCalled = true;
      },
      addEventListener() {},
      removeEventListener() {},
    },
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
  };
  const exporter = new VideoExporter(app.editor, app);
  exporter.waitForExportVideoFrame = async () => {
    waited = true;
  };
  await exporter.seekVideoForExport(0);
  assert.equal(currentTime, 0);
  assert.equal(
    fastSeekCalled,
    false,
    'export seek must request exact timestamps instead of fastSeek keyframes',
  );
  assert.equal(
    waited,
    true,
    'export seek should continue if the media time lands but seeked is not emitted',
  );
}

async function checkExportPrepareRecoversDecodeFailure() {
  const app = {
    editor: {
      source: { file: {} },
      exportSession: { totalFrames: 10 },
    },
    videoExportRecoveredSource: false,
    videoEl: {
      currentTime: 0,
      muted: false,
      playbackRate: 1,
      pause() {},
    },
    seekCalls: 0,
    recoveredAt: null,
    updateVideoExportProgress() {},
  };
  const exporter = new VideoExporter(app.editor, app);
  exporter.getVideoExportFps = () => 24;
  exporter.seekVideoForExport = async () => {
    app.seekCalls += 1;
    if (app.seekCalls === 1) throw new Error('video_decode_failed');
  };
  exporter.recoverVideoSourceForExport = async (time) => {
    exporter.videoExportRecoveredSource = true;
    app.recoveredAt = time;
  };
  await exporter.prepareSequentialVideoExport(2);
  assert.equal(app.seekCalls, 2);
  assert.equal(app.recoveredAt, 2);
  assert.equal(app.videoEl.playbackRate, 4);
  assert.equal(app.videoEl.muted, true);
}

function checkVideoSeekAvoidsExactDuration() {
  let currentTime = 0;
  let scheduled = 0;
  const app = {
    editor: {
      source: { file: {} },
      exportSession: { active: false },
      timeline: { trimStart: 0, trimEnd: 10, duration: 10 },
    },
    videoEl: {
      duration: 10,
      get currentTime() {
        return currentTime;
      },
      set currentTime(value) {
        currentTime = value;
      },
    },
    animFrameId: null,
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    scheduleRenderLoop() {
      scheduled += 1;
    },
  };
  const transport = new VideoTransport(app.editor, {
    video: app.videoEl,
    inVideoMode: () => true,
    onSeek() {},
    ensureRender: () => app.scheduleRenderLoop(),
  });
  transport.seek(10);
  assert.ok(
    currentTime < 10,
    'timeline-end seeks must avoid the exact media duration',
  );
  assert.ok(
    Math.abs(currentTime - 9.999) < 1e-9,
    'timeline-end seeks should land on the playable final timestamp',
  );
  assert.equal(scheduled, 1);
}

function checkPausedVideoPreviewUsesAnimationFrame() {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
  let rafCalls = 0;
  let cancelled = 0;
  let runFrame;
  globalThis.requestAnimationFrame = (callback) => {
    runFrame = callback;
    rafCalls += 1;
    return 41;
  };
  globalThis.cancelAnimationFrame = (id) => {
    cancelled = id;
  };
  try {
    const app = {
      canvas: { width: 1, height: 1 },
      ctx: {},
      frameCount: 0,
      isPageVisible: true,
      isRunning: true,
      editor: {
        exportSession: { active: false },
        timeline: { trimEnd: 10, duration: 10 },
      },
      lastFpsTime: performance.now(),
      sourceMode: 'video',
      videoEl: {
        currentTime: 0,
        paused: true,
        readyState: 2,
        requestVideoFrameCallback() {
          throw new Error('paused video should not wait for a video frame');
        },
        cancelVideoFrameCallback() {},
      },
      fpsInfo: { textContent: '' },
    };
    const renderer = new PreviewRenderer(app);
    renderer.syncPreviewCanvasMetrics = () => {};
    renderer.renderProcessedFrame = () => {};
    renderer.scheduleRenderLoop();
    assert.equal(renderer.hasPendingFrame, true);
    assert.equal(rafCalls, 1);
    renderer.cancelRenderLoop();
    assert.equal(cancelled, 41);
    renderer.scheduleRenderLoop();
    rafCalls = 0;
    renderer.refreshPausedVideoPreview();
    assert.equal(
      cancelled,
      41,
      'paused preview refresh must cancel stale renders after seeked',
    );
    assert.equal(
      rafCalls,
      1,
      'paused preview refresh must schedule one fresh render after seeked',
    );
    rafCalls = 0;
    app.videoEl.currentTime = 10;
    let pauseCalls = 0;
    app.videoEl.pause = () => {
      pauseCalls += 1;
    };
    runFrame();
    assert.equal(renderer.hasPendingFrame, false);
    assert.equal(
      rafCalls,
      0,
      'paused video preview should render once, not spin forever',
    );
    assert.equal(
      app.videoEl.currentTime,
      10,
      'paused video preview at the end must not re-seek every render',
    );
    assert.equal(
      pauseCalls,
      0,
      'paused video preview at the end must not pause repeatedly',
    );
  } finally {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
  }
}

async function checkVideoPlaybackRestartsFromEnd() {
  let currentTime = 9.999;
  let cancelled = 0;
  let scheduled = 0;
  const app = {
    editor: {
      source: { file: {} },
      exportSession: { active: false },
      timeline: { trimStart: 0, trimEnd: 10, duration: 10 },
    },
    animFrameId: 77,
    videoEl: {
      paused: true,
      duration: 10,
      get currentTime() {
        return currentTime;
      },
      set currentTime(value) {
        currentTime = value;
      },
      play: async () => {},
    },
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    cancelRenderLoop() {
      cancelled += 1;
      this.animFrameId = null;
    },
    scheduleRenderLoop() {
      scheduled += 1;
      this.animFrameId = 78;
    },
    showStatus() {},
  };
  const transport = new VideoTransport(app.editor, {
    video: app.videoEl,
    inVideoMode: () => true,
    cancelRender: () => app.cancelRenderLoop(),
    ensureRender: () => {
      if (app.animFrameId === null) app.scheduleRenderLoop();
    },
  });
  await transport.toggle();
  assert.equal(
    cancelled,
    1,
    'playing from the end must cancel stale preview renders',
  );
  assert.equal(
    currentTime,
    0,
    'playing from the end must return to trim start',
  );
  assert.equal(
    scheduled,
    1,
    'playing from the end must schedule a fresh render',
  );
}

async function checkExportPlaybackRateRestores() {
  const app = {
    videoEl: {
      playbackRate: 1.25,
      muted: false,
      readyState: 2,
      currentTime: 0,
      duration: 10,
      pause() {},
      addEventListener() {},
      removeEventListener() {},
    },
    editor: {
      timeline: { duration: 10 },
      exportSession: {
        stop() {},
        releaseWakeLock: async () => {},
      },
      source: { file: null },
    },
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    videoExportProgress: { value: 0 },
    videoExportModal: { classList: { add() {} } },
    isRunning: false,
    updateVideoEditorUI() {},
    waitForExportVideoFrame: async () => {},
  };
  const exporter = new VideoExporter(app.editor, app);
  exporter.waitForExportVideoFrame = app.waitForExportVideoFrame;
  exporter.updateVideoEditorUI = () => {};
  await exporter.prepareSequentialVideoExport(0);
  assert.equal(
    app.videoEl.playbackRate,
    4,
    'sequential export should decode faster than realtime',
  );
  assert.equal(app.videoEl.muted, true);
  exporter.cleanupVideoExport(false);
  assert.equal(
    app.videoEl.playbackRate,
    1.25,
    'export cleanup must restore original playbackRate',
  );
  assert.equal(
    app.videoEl.muted,
    false,
    'export cleanup must restore muted state',
  );
}

async function checkExportTimelineDetectorToggleIsQuiet() {
  const calls = [];
  const app = {
    editor: {
      exportSession: { active: true },
    },
    settingsStore: new SettingsStore({ storage: null }),
    quickDetectorSettings: { blobBoxColor: '#ff2222' },
    camera: { applyDetectorPerformanceProfile() {} },
    syncQuickDetectorSettingsFromEffects() {
      calls.push('sync-settings');
    },
    saveActiveEffectSettings() {
      calls.push('save-settings');
    },
    updateEffectsInfo() {
      calls.push('effects-info');
    },
  };
  const detectors = new Detectors(app);
  app.detectors = detectors;
  const restoreDocument = mockGlobal('document', {
    createElement: () => ({ getContext: () => null }),
  });
  try {
    await detectors.setEnabled('blob', true, { quiet: true });
  } finally {
    restoreDocument();
  }
  const effect = detectors.blob;
  detectors.manager.removeEffect = (removed) => {
    assert.equal(removed, effect);
    calls.push('remove');
  };
  detectors.blink = { setBlinkCallback: () => calls.push('blink-callback') };
  const timelineEffects = new TimelineEffects(app.editor, app);
  await timelineEffects.setDetector('blob', null);
  assert.equal(detectors.selection.blob, false);
  assert.equal(detectors.blob, null);
  assert.deepEqual(
    calls,
    ['remove', 'blink-callback'],
    'export detector toggles must skip storage and heavy UI refresh',
  );
}

function checkEditorHistoryUndoRedo() {
  const history = new EditorHistory();
  const timeline = new VideoTimeline(12);
  timeline.setTrim(1, 11);
  timeline.add('look', 2, 5, { contrast: 110 });
  timeline.toggleMarker(6, 0.08);
  history.push(timeline);
  timeline.setTrim(2, 10);
  timeline.items[0].startTime = 3;
  timeline.markers[0].time = 7;
  assert.ok(history.undo(timeline));
  assert.equal(timeline.trimStart, 1);
  assert.equal(timeline.items[0].startTime, 2);
  assert.equal(timeline.markers[0].time, 6);
  assert.ok(history.redo(timeline));
  assert.equal(timeline.trimStart, 2);
  assert.equal(timeline.items[0].startTime, 3);
  assert.equal(timeline.markers[0].time, 7);
}

function checkPreviewProcessingResolutionContract() {
  const sourceWidth = 1920;
  const sourceHeight = 1080;
  const processing = getProcessingFrameDimensions(sourceWidth, sourceHeight);
  const draftPreview = getPreviewFrameDimensions(
    sourceWidth,
    sourceHeight,
    'draft',
  );
  const fullPreview = getPreviewFrameDimensions(
    sourceWidth,
    sourceHeight,
    'full',
  );

  assert.equal(
    processing.width,
    sourceWidth,
    'processing width must match source',
  );
  assert.equal(
    processing.height,
    sourceHeight,
    'processing height must match source',
  );
  assert.equal(
    fullPreview.width,
    sourceWidth,
    'full preview must match source',
  );
  assert.equal(
    fullPreview.height,
    sourceHeight,
    'full preview must match source',
  );
  assert.ok(
    draftPreview.width < processing.width,
    'draft preview must downscale display width',
  );
  assert.ok(
    draftPreview.height < processing.height,
    'draft preview must downscale display height',
  );
  assert.notDeepEqual(
    [draftPreview.width, draftPreview.height],
    [fullPreview.width, fullPreview.height],
    'preview quality must still change display resolution',
  );
}

function checkVideoExportTimingAndQuality() {
  for (const fps of [23.976, 24, 25, 29.97, 30, 59.94, 60]) {
    const duration = 10;
    const frameCount = calculateExportFrameCount(duration, fps);
    const encodedDuration =
      calculateFrameTimestampUs(frameCount, fps) / 1_000_000;
    assert.ok(
      Math.abs(encodedDuration - duration) <= 1 / fps,
      `${fps} FPS duration must stay within one frame`,
    );
    assert.equal(
      calculateFrameTimestampUs(1, fps),
      Math.round(1_000_000 / fps),
    );
    assert.ok(
      calculateFrameDurationUs(0, fps) > 0,
      `${fps} FPS frame duration must be positive`,
    );
  }

  assert.equal(calculateSourceAverageBitrate(10_000_000, 10), 8_000_000);
  assert.equal(calculateSourceAverageBitrate(0, 10), 0);
  assert.equal(calculateExportBitrate(12_000_000, 1920, 1080, 30), 12_000_000);
  assert.ok(calculateExportBitrate(1_000_000, 3840, 2160, 60) > 1_000_000);
  assert.equal(getWebmMuxerCodec('vp09.00.10.08'), 'V_VP9');
  assert.equal(getWebmMuxerCodec('vp8'), 'V_VP8');
  assert.equal(normalizeFrameRate('24'), 24);
  assert.equal(normalizeFrameRate(0), null);
  assert.equal(snapFrameRate(23.98), 23.976);
  assert.equal(snapFrameRate(24.04), 24);
  assert.equal(
    calculateFrameRateFromMediaTimes([0, 1 / 24, 2 / 24, 3 / 24]),
    24,
  );
  assert.equal(
    calculateFrameRateFromMediaTimes([0, 1 / 24, 2 / 24, 2 / 24, 3 / 24]),
    24,
  );
  assert.equal(calculateFrameRateFromMediaTimes([0]), null);
  assert.equal(
    shouldAppendFinalFrame(10, 30, 300),
    false,
    'exact frame-grid exports must not append a duplicate final frame',
  );
  assert.equal(
    shouldAppendFinalFrame(10.01, 30, 300),
    true,
    'non-grid durations may append a final duration marker',
  );
  const fast = buildEditorExportPreflight({
    preset: 'fast',
    width: 3840,
    height: 2160,
    sourceFps: 60,
    duration: 10,
  });
  assert.deepEqual([fast.width, fast.height, fast.fps], [1280, 720, 30]);
  assert.equal(fast.format, 'webm');
  assert.equal(fast.copyAudio, false);

  const high = buildEditorExportPreflight({
    preset: 'high',
    width: 3840,
    height: 2160,
    sourceFps: 120,
    duration: 10,
  });
  assert.deepEqual([high.width, high.height, high.fps], [3840, 2160, 60]);
  assert.equal(high.risk.level, 'high');

  const mp4 = buildEditorExportPreflight({
    preset: 'experimental-mp4',
    width: 2560,
    height: 1440,
    sourceFps: 60,
    duration: 10,
  });
  assert.deepEqual([mp4.width, mp4.height, mp4.fps], [1920, 1080, 30]);
  assert.equal(mp4.format, 'mp4');
  assert.equal(mp4.copyAudio, true);

  const blocked = buildEditorExportPreflight({
    preset: 'balanced',
    width: 1920,
    height: 1080,
    sourceFps: 30,
    duration: 1300,
  });
  assert.equal(blocked.blocked, true);
  assert.equal(
    formatExportDebugInfo({
      stage: 'encode',
      done: 3,
      total: 10,
      fps: 30,
      time: 0.1,
      width: 640,
      height: 360,
      queueSize: 2,
    }),
    'stage:encode · frame:3/10 · fps:30 · t:0.100s · 640x360 · queue:2',
  );
  assert.equal(
    formatExportDebugInfo({
      stage: 'seek-fallback',
      done: 579,
      total: 590,
      fps: 30,
      time: 19.3,
      width: 576,
      height: 576,
      note: 'frames_reutilizados:1',
    }),
    'stage:seek-fallback · frame:579/590 · fps:30 · t:19.300s · 576x576 · queue:0 · frames_reutilizados:1',
  );
}

function checkAutoPerformanceDowngrade() {
  const app = {
    sourceMode: 'camera',
    imageSettings: { performanceMode: 'auto', previewQuality: 'balanced' },
    detectors: {
      blob: { processScale: 0.45, processIntervalMs: 33 },
      face: { processIntervalMs: 30 },
      blink: { processIntervalMs: 30 },
    },
    preferences: { updateImageControlsUI() {} },
    renderer: { requestPreviewRefresh() {} },
    showStatus() {},
  };
  const camera = new WebcamCamera(app);
  camera.handlePreviewFpsSample(23);
  camera.handlePreviewFpsSample(23);
  assert.equal(
    camera.getPerformanceModePreset(),
    PERFORMANCE_MODE_PRESETS.normal,
  );
  camera.handlePreviewFpsSample(23);
  assert.equal(
    camera.getPerformanceModePreset(),
    PERFORMANCE_MODE_PRESETS.performance,
  );
  assert.deepEqual(PERFORMANCE_MODE_PRESETS.performance.camera, {
    width: 960,
    height: 540,
    fps: 30,
  });
  assert.equal(app.imageSettings.previewQuality, 'draft');
  assert.equal(app.detectors.blob.processScale, 0.35);
  assert.equal(app.detectors.blob.processIntervalMs, 120);
  assert.equal(app.detectors.face.processIntervalMs, 120);
  assert.equal(app.detectors.blink.processIntervalMs, 120);
}

async function checkVideoExportDiagnostics() {
  const noWebCodecs = await diagnoseVideoExportSupport({
    VideoEncoderImpl: undefined,
    VideoFrameImpl: class VideoFrame {},
  });
  assert.equal(noWebCodecs.supported, false);
  assert.equal(noWebCodecs.reason, 'webcodecs_unavailable');

  const noVideoFrame = await diagnoseVideoExportSupport({
    VideoEncoderImpl: class VideoEncoder {},
    VideoFrameImpl: undefined,
  });
  assert.equal(noVideoFrame.supported, false);
  assert.equal(noVideoFrame.reason, 'videoframe_unavailable');

  class UnsupportedEncoder {
    static async isConfigSupported(config) {
      return { supported: false, config };
    }
  }
  const unsupported = await diagnoseVideoExportSupport({
    VideoEncoderImpl: UnsupportedEncoder,
    VideoFrameImpl: class VideoFrame {},
  });
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.reason, 'webcodecs_codec_unsupported');

  class Vp8Encoder {
    static async isConfigSupported(config) {
      return { supported: config.codec === 'vp8', config };
    }
  }
  const supported = await diagnoseVideoExportSupport({
    width: 1920,
    height: 1080,
    fps: 30,
    bitrate: 12_000_000,
    VideoEncoderImpl: Vp8Encoder,
    VideoFrameImpl: class VideoFrame {},
  });
  assert.equal(supported.supported, true);
  assert.equal(supported.codec, 'vp8');
  assert.equal(supported.muxerCodec, 'V_VP8');
  assert.equal(supported.format, 'webm');

  class AvcEncoder {
    static async isConfigSupported(config) {
      return { supported: config.codec.startsWith('avc1.'), config };
    }
  }
  const mp4 = await diagnoseVideoExportSupport({
    width: 1920,
    height: 1080,
    fps: 30,
    bitrate: 12_000_000,
    requestedFormat: 'auto',
    audioCodec: 'aac',
    copyAudio: true,
    VideoEncoderImpl: AvcEncoder,
    VideoFrameImpl: class VideoFrame {},
  });
  assert.equal(mp4.supported, true);
  assert.equal(
    mp4.format,
    'mp4',
    'auto export may use MP4 when WebM is unavailable',
  );
  assert.equal(mp4.extension, 'mp4');
  assert.equal(mp4.mediaCodec, 'avc');
  assert.equal(mp4.audioCopySupported, true);

  class FastWebmAndMp4Encoder {
    static async isConfigSupported(config) {
      return {
        supported: config.codec === 'vp8' || config.codec.startsWith('avc1.'),
        config,
      };
    }
  }
  const autoFast = await diagnoseVideoExportSupport({
    requestedFormat: 'auto',
    VideoEncoderImpl: FastWebmAndMp4Encoder,
    VideoFrameImpl: class VideoFrame {},
  });
  assert.equal(
    autoFast.format,
    'webm',
    'auto export must prefer fast WebM when both containers are available',
  );

  const forcedMp4Unsupported = await diagnoseVideoExportSupport({
    requestedFormat: 'mp4',
    VideoEncoderImpl: Vp8Encoder,
    VideoFrameImpl: class VideoFrame {},
  });
  assert.equal(
    forcedMp4Unsupported.supported,
    false,
    'forced MP4 must not silently fall back',
  );

  const effectsOnly = await diagnoseVideoExportSupport({
    requestedFormat: 'mp4',
    mode: 'effects-chroma',
    VideoEncoderImpl: Vp8Encoder,
    VideoFrameImpl: class VideoFrame {},
  });
  assert.equal(effectsOnly.supported, true);
  assert.equal(
    effectsOnly.format,
    'webm',
    'effects-only chroma export must force WebM',
  );
  assert.equal(effectsOnly.audioReason, 'effects_export_has_no_audio');
}

function checkEditorExportFormatHelpers() {
  assert.equal(
    chooseEditorExportFormat({
      requestedFormat: 'auto',
      mp4Supported: true,
      webmSupported: true,
    }),
    'webm',
  );
  assert.equal(
    chooseEditorExportFormat({
      requestedFormat: 'auto',
      mp4Supported: false,
      webmSupported: true,
    }),
    'webm',
  );
  assert.equal(
    chooseEditorExportFormat({
      requestedFormat: 'mp4',
      mp4Supported: false,
      webmSupported: true,
    }),
    '',
  );
  assert.equal(
    chooseEditorExportFormat({
      requestedFormat: 'mp4',
      mode: 'effects-chroma',
      mp4Supported: true,
      webmSupported: true,
    }),
    'webm',
  );
  assert.equal(canCopyAudioCodecToFormat('aac', 'mp4'), true);
  assert.equal(canCopyAudioCodecToFormat('mp4a.40.2', 'mp4'), true);
  assert.equal(canCopyAudioCodecToFormat('opus', 'webm'), true);
  assert.equal(canCopyAudioCodecToFormat('aac', 'webm'), false);
  assert.equal(canCopyAudioCodecToFormat('opus', 'mp4'), false);
}

function checkPaletteDropUsesEffectTypeRow() {
  let addedType = '';
  const chip = {
    classList: { remove() {} },
    hasPointerCapture: () => false,
  };
  const app = {
    TIMELINE_EFFECT_META: {
      blob: { label: 'Color', trackLabel: 'COLOR', row: 2 },
      face: { label: 'Caras', trackLabel: 'CARAS', row: 3 },
    },
    editor: {
      source: { file: {} },
      timelineView: { removeDragGhost() {} },
    },
    removeTimelineDragGhost() {},
    clearTimelineDropTargets() {},
    timelineTrackArea: {
      getBoundingClientRect: () => ({ top: 0, bottom: 100, height: 100 }),
    },
    updateEffectTrackHighlight() {},
    showStatus() {},
    hideStatus() {},
  };
  const workspace = new EditorWorkspace(app.editor, app, app);
  workspace.paletteDragState = {
    type: 'blob',
    chip,
    pointerId: 1,
    moved: true,
  };
  workspace.updateEffectTrackHighlight = () => {};
  workspace.getTimelineTrackCount = () => 4;
  workspace.getTimelineTime = () => 4;
  workspace.addTimelineEffectClip = (type, time) => {
    addedType = `${type}:${time}`;
  };
  finishPaletteDrag(workspace, { pointerId: 1, clientX: 100, clientY: 80 });
  assert.equal(
    addedType,
    'blob:4',
    'palette drops must use the dragged effect type, not the row under the pointer',
  );
  addedType = '';
  workspace.paletteDragState = {
    type: 'blob',
    chip,
    pointerId: 1,
    moved: true,
  };
  finishPaletteDrag(workspace, { pointerId: 2, clientX: 100, clientY: 80 });
  assert.ok(workspace.paletteDragState, 'unrelated pointers must be ignored');
  finishPaletteDrag(
    workspace,
    { pointerId: 1, clientX: 100, clientY: 80 },
    false,
  );
  assert.equal(addedType, '', 'cancelled drags must not insert clips');
  assert.equal(workspace.paletteDragState, null);
}

async function checkEffectsOnlyExportSkipsBaseRender() {
  const app = {
    editor: {
      timeline: { trimStart: 2 },
      exportSession: { totalFrames: 1 },
    },
    imageSettings: {
      editorExportMode: 'effects-chroma',
      effectsExportChroma: 'green',
      qualityEnhancer: true,
    },
    renderEngine: {
      getProfile: () => RENDER_PROFILES.export,
      recordingCanvas: { width: 100, height: 100 },
      recordingCtx: {},
    },
    progressCalls: [],
    lookCalls: 0,
    baseRenderCalls: 0,
    effectsOnlyCalls: 0,
    updateVideoExportProgress(done, total, fps, meta) {
      this.progressCalls.push(meta.stage);
    },
    seekVideoForExport: async (time) => {
      assert.equal(
        time,
        2,
        'effects-only export should seek to trim start for frame zero',
      );
    },

    capture: {
      ensureRecordingCanvas() {},
      renderSourceFrameBuffer() {
        app.baseRenderCalls += 1;
      },
    },
    renderer: {
      renderEffectsOnlyFrame(canvas, ctx, chromaColor) {
        assert.equal(chromaColor, '#00ff00');
        app.effectsOnlyCalls += 1;
      },
    },
  };
  const exporter = new VideoExporter(app.editor, app);
  exporter.updateVideoExportProgress = app.updateVideoExportProgress.bind(app);
  app.editor.timelineEffects = {
    applyLook() {
      app.lookCalls += 1;
    },
    syncDetectorsAt: async () => {},
  };
  app.detectors = {
    analyzeFrame: async () => {
      assert.equal(app.effectsOnlyCalls, 0, 'detect before drawing the frame');
      app.analyzedFrames = (app.analyzedFrames ?? 0) + 1;
    },
  };
  exporter.seekVideoForExport = async (time) => {
    assert.equal(
      time,
      2,
      'effects-only export should seek to trim start for frame zero',
    );
  };
  await exporter.renderVideoExportFrame(0, 30, {
    mode: 'effects-chroma',
    chromaColor: '#00ff00',
  });
  assert.equal(
    app.lookCalls,
    0,
    'effects-only export must not render LOOK as a video base transform',
  );
  assert.equal(
    app.baseRenderCalls,
    0,
    'effects-only export must not call the full video-base renderer',
  );
  assert.equal(app.effectsOnlyCalls, 1);
  assert.equal(app.analyzedFrames, 1);
}

async function checkExportFrameProgressThrottlesInnerStages() {
  const calls = [];
  const app = {
    editor: {
      timeline: { trimStart: 0 },
      exportSession: { totalFrames: 10 },
    },
    imageSettings: {
      editorExportMode: 'full',
      qualityEnhancer: false,
    },
    updateVideoExportProgress(done, total, fps, meta) {
      calls.push(meta);
    },

    capture: { renderSourceFrameBuffer() {} },
    renderEngine: { getProfile: () => RENDER_PROFILES.export },
    detectors: { analyzeFrame: async () => {} },
  };
  const exporter = new VideoExporter(app.editor, app);
  exporter.updateVideoExportProgress = (done, total, fps, meta) => {
    calls.push(meta);
  };
  exporter.advanceVideoForExport = async () => {};
  app.editor.timelineEffects = {
    applyLook() {},
    syncDetectorsAt: async () => {},
  };
  await exporter.renderVideoExportFrame(1, 30, { mode: 'full' });
  const byStage = Object.fromEntries(calls.map((meta) => [meta.stage, meta]));
  assert.equal(
    byStage.decode.force,
    true,
    'decode remains the single forced frame progress update',
  );
  assert.equal(
    byStage.look.force,
    undefined,
    'look progress must use throttled UI updates',
  );
  assert.equal(
    byStage.detectors.force,
    undefined,
    'detector progress must use throttled UI updates',
  );
  assert.equal(
    byStage.canvas.force,
    undefined,
    'canvas progress must use throttled UI updates',
  );
}

function checkObservedExportProgressAndTimelineTicks() {
  assert.equal(
    calculateTimelineTickInterval(60, 180),
    30,
    'narrow timelines need sparse labels',
  );
  assert.equal(
    calculateTimelineTickInterval(60, 720),
    10,
    'wide timelines can show denser labels',
  );

  const early = formatObservedExportProgress({
    done: 1,
    total: 100,
    startedAt: 0,
    now: 500,
    fps: 30,
  });
  assert.ok(
    !early.includes('restantes'),
    'early progress must not fake an ETA',
  );
  assert.ok(early.includes('midiendo velocidad real'));

  const observed = formatObservedExportProgress({
    done: 50,
    total: 100,
    startedAt: 0,
    now: 5000,
    fps: 30,
  });
  assert.ok(
    observed.includes('10 fps reales'),
    'progress must show observed export speed',
  );
  assert.ok(
    observed.includes('5s transcurridos'),
    'progress must show elapsed time instead of fake ETA',
  );
}

function checkSubjectTimelineType() {
  const timeline = new VideoTimeline(10);
  timeline.setTrim(0, 10);
  const subject = timeline.add(
    'visual-fx',
    1,
    4,
    createDefaultVisualConfig('anatomy'),
  );
  assert.equal(subject.type, 'visual-fx');
  assert.throws(() => timeline.add('visual-fx', 2, 5), /superponer/);
  assert.deepEqual(
    Array.from(timeline.activeAt(2), (item) => item.type),
    ['visual-fx'],
  );
  const legacy = VideoTimeline.fromJSON(
    {
      items: [
        {
          id: 'legacy',
          type: 'subject',
          startTime: 0,
          endTime: 1,
          config: createDefaultVisualConfig('recursive'),
        },
      ],
    },
    5,
  );
  assert.equal(legacy.items[0].type, 'visual-fx');
}

function checkSubjectConfigNormalization() {
  const config = normalizeVisualConfig({
    system: 'flow',
    macros: { intensity: 2, movement: 0.4 },
    tuning: { palette: 99 },
    seed: 42,
  });
  assert.equal(config.system, 'flow');
  assert.equal(config.macros.intensity, 1);
  assert.equal(config.macros.movement, 0.4);
  assert.equal(config.target, 'all');
  assert.equal(config.tuning.palette, 4, 'palette must clamp to its max');

  // Legacy v3 shape (preset/amount) still resolves to a valid v4 config.
  const legacy = normalizeVisualConfig({
    preset: 'fragment',
    amount: 0.75,
    reactivity: 'motion-beat',
    seed: 7,
  });
  assert.equal(legacy.system, 'flow');
  assert.equal(legacy.macros.intensity, 0.75);
}

function checkSubjectProjectMigration() {
  const v1 = {
    version: 1,
    source: { name: 'a.mp4', duration: 10 },
    timeline: {
      items: [
        {
          id: 's1',
          type: 'visual-fx',
          startTime: 1,
          endTime: 3,
          config: { preset: 'anatomy', amount: 0.5 },
        },
      ],
      markers: [],
    },
    trim: { start: 0, end: 10 },
  };
  const v2 = migrateProjectToV2(v1);
  assert.equal(v2.version, 2);
  assert.equal(v2.timeline.items[0].config.preset, 'anatomy');
}

function checkSubjectDeterministicPrng() {
  const a = seededInt(99, 0, 100, 'clip', 1);
  const b = seededInt(99, 0, 100, 'clip', 1);
  const c = seededInt(100, 0, 100, 'clip', 1);
  assert.equal(a, b);
  assert.notEqual(a, c);
  const rng = createSeededRandom(1234);
  const seq = [rng(), rng(), rng()];
  const rng2 = createSeededRandom(1234);
  assert.deepEqual(seq, [rng2(), rng2(), rng2()]);
}

function checkSubjectMotionEnergy() {
  const analyzer = new SubjectMotionAnalyzer({ smoothing: 1 });
  const landmarks = Array.from({ length: 33 }, (_, index) => ({
    x: 0.5 + (index % 5) * 0.01,
    y: 0.5,
    visibility: 1,
  }));
  const first = analyzer.analyze(landmarks, 0, 1);
  landmarks[15].x += 0.08;
  landmarks[16].x -= 0.08;
  const second = analyzer.analyze(landmarks, 100, 1);
  assert.ok(first);
  assert.ok(second);
  assert.ok(second.motionEnergy >= first.motionEnergy);
}

async function checkSubjectMaskPipeline() {
  const raw = new Uint8Array(16);
  raw.fill(0);
  raw[5] = 255;
  raw[6] = 255;
  raw[9] = 255;
  raw[10] = 255;
  const mask = normalizeMaskBuffer(raw, 4, 4, {
    threshold: 0.3,
    feather: 0,
    dilate: 0,
    erode: 0,
  });
  assert.ok(mask instanceof SubjectMask);
  assert.ok(mask.getMaskCoverage() > 0);
  assert.ok(mask.getSubjectBounds());
  assert.ok(mask.sampleMask(0.5, 0.5) >= 0);

  const prev = new SubjectMask(
    4,
    4,
    new Uint8Array([0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]),
  );
  const next = new SubjectMask(
    4,
    4,
    new Uint8Array([255, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  );
  const blended = smoothMaskTemporal(next, prev, 0.5);
  assert.equal(blended.data[0], 128);
}

async function checkSubjectLocalMotion() {
  const landmarks = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }));
  landmarks[15] = { x: 0.68, y: 0.42, z: 0, visibility: 1 };
  landmarks[16] = { x: 0.72, y: 0.38, z: 0, visibility: 1 };
  landmarks[18] = { x: 0.74, y: 0.4, z: 0, visibility: 1 };
  const frame = {
    landmarks,
    jointVelocities: Array.from({ length: 33 }, () => ({ x: 0, y: 0 })),
  };
  frame.jointVelocities[15] = { x: 0.04, y: -0.01 };
  frame.jointVelocities[16] = { x: 0.05, y: -0.02 };
  frame.jointVelocities[18] = { x: 0.03, y: -0.015 };
  const regions = buildLocalMotionRegions(frame);
  assert.ok(regions.rightHand);
  assert.ok(regions.rightHand.speed > 0);
  const strongest = getStrongestMotionRegion(regions);
  assert.ok(strongest?.speed > 0);
  const motion = getMotionAt(
    regions,
    regions.rightHand.position.x,
    regions.rightHand.position.y,
  );
  assert.ok(motion.speed > 0);
}

function checkSubjectAnalysisCache() {
  const cache = new SubjectAnalysisCache({
    sourceKey: 'clip-a',
    duration: 2,
    sampleHz: 10,
  });
  cache.addSample({ timestamp: 0, motionEnergy: 0.1, landmarks: [] });
  // 40ms < half of 100ms min gap → replace, not append
  cache.addSample({ timestamp: 40, motionEnergy: 0.2, landmarks: [] });
  assert.equal(cache.samples.length, 1);
  assert.equal(cache.samples[0].motionEnergy, 0.2);
  cache.addSample({ timestamp: 120, motionEnergy: 0.9, landmarks: [] });
  assert.equal(cache.samples.length, 2);
  const mid = cache.getAt(0.06);
  assert.ok(mid);
  assert.ok(mid.motionEnergy > 0.2 && mid.motionEnergy < 0.9);
  assert.equal(cache.getProgressLabel(), '');
  cache.running = true;
  cache.progress = 0.42;
  assert.match(cache.getProgressLabel(), /42%/);
  cache.markReady();
  assert.equal(cache.getProgressLabel(), 'Análisis listo');
  cache.invalidate('clip-b');
  assert.equal(cache.samples.length, 0);
}

async function checkSubjectCachedMaskNotStale() {
  const assetUrls = resolveSubjectAssetUrls('http://localhost:4173/');
  const analyzer = new SubjectAnalyzer({ assetUrls });
  analyzer.cache.duration = 2;
  analyzer.cache.addSample({
    timestamp: 0,
    motionEnergy: 0.1,
    landmarks: [],
    center: { x: 0.4, y: 0.4 },
  });
  analyzer.cache.addSample({
    timestamp: 1000,
    motionEnergy: 0.9,
    landmarks: [],
    center: { x: 0.6, y: 0.6 },
  });
  analyzer.cache.markReady();
  analyzer.lastMask = new SubjectMask(4, 4, new Uint8Array(16).fill(255));
  analyzer.ready = false;
  const frame = await analyzer.analyze(
    { videoWidth: 64, videoHeight: 64 },
    500,
  );
  assert.ok(frame);
  assert.equal(
    frame.mask,
    null,
    'cached timestamps must not reuse an unrelated lastMask',
  );
}

function checkSubjectAdaptiveQualityPreserved() {
  const analyzer = new SubjectAnalyzer({
    assetUrls: resolveSubjectAssetUrls('http://localhost:4173/'),
  });
  analyzer.setRuntimeQuality(0.5);
  assert.equal(analyzer.adaptiveQuality, 0.5);
  analyzer.setProfile({ quality: 'best' });
  assert.equal(
    analyzer.adaptiveQuality,
    0.5,
    'setProfile must not overwrite adaptive quality',
  );
  assert.ok(
    Math.abs(analyzer.analysisScale - analyzer.baseAnalysisScale * 0.5) < 1e-9,
  );
}

function checkSubjectFrameMap() {
  const metrics = getVideoDrawMetrics({
    canvasWidth: 640,
    canvasHeight: 360,
    sourceWidth: 1280,
    sourceHeight: 720,
    effectiveRotation: 0,
    flipH: false,
    flipV: false,
    useCover: false,
  });
  assert.equal(metrics.drawWidth, 640);
  assert.equal(metrics.drawHeight, 360);
  const center = mapNormToCanvas(0.5, 0.5, metrics);
  assert.ok(Math.abs(center.x - 320) < 2);
  assert.ok(Math.abs(center.y - 180) < 2);
  const subjectCenter = mapNormToSubjectSpace(0.5, 0.5, metrics);
  assert.ok(Math.abs(subjectCenter.x) < 1);
  assert.ok(Math.abs(subjectCenter.y) < 1);

  const rotated = getVideoDrawMetrics({
    canvasWidth: 360,
    canvasHeight: 640,
    sourceWidth: 1280,
    sourceHeight: 720,
    effectiveRotation: 90,
  });
  assert.deepEqual(mapNormToCanvas(0, 0, rotated), { x: 360, y: 0 });
  assert.deepEqual(mapNormToCanvas(1, 1, rotated), { x: 0, y: 640 });
  assert.deepEqual(mapNormToCanvas(0, 0, { ...rotated, flipH: true }), {
    x: 360,
    y: 640,
  });
}

function checkSubjectBypassToggle() {
  const session = new VisualFxSession({
    getSelection: () => null,
    getTime: () => 0,
    hasSource: () => false,
    publishVisibility() {},
    refreshPreview() {},
  });
  let panel;
  const stop = session.inspector.subscribe((state) => (panel = state));
  assert.equal(panel.bypass, false);
  session.toggleBypass();
  assert.equal(panel.bypass, true);
  stop();
}

function checkSubjectVariationStep() {
  const timeline = new VideoTimeline(8);
  const item = timeline.upsert({
    id: 'subject-1',
    type: 'visual-fx',
    startTime: 0,
    endTime: 8,
    config: createDefaultVisualConfig('fragment'),
  });
  const session = new VisualFxSession({
    getTimeline: () => timeline,
    getSelection: () => timeline.items[0],
    getTime: () => 0,
    hasSource: () => false,
    pushHistory() {},
    publishVisibility() {},
  });
  const before = item.config.seed;
  session.vary();
  const updated = timeline.items.find((entry) => entry.id === 'subject-1');
  assert.notEqual(updated.config.seed, before);
  session.vary();
  const again = timeline.items.find((entry) => entry.id === 'subject-1');
  assert.notEqual(again.config.seed, updated.config.seed);
}

function checkSubjectAssetUrlResolution() {
  assert.deepEqual(resolveSubjectAssetUrls('http://localhost:5173/'), {
    wasmBaseUrl: 'http://localhost:5173/vendor/mediapipe/tasks-vision/wasm',
    poseModelUrl:
      'http://localhost:5173/vendor/mediapipe/pose_landmarker/pose_landmarker_lite.task',
    segmenterModelUrl:
      'http://localhost:5173/vendor/mediapipe/image_segmenter/selfie_segmenter.tflite',
  });
  assert.equal(
    resolveSubjectAssetUrls('https://hatemecha.github.io/hatewebcam-web/')
      .wasmBaseUrl,
    'https://hatemecha.github.io/hatewebcam-web/vendor/mediapipe/tasks-vision/wasm',
  );
}

async function checkSubjectAnalyzerInitRetryLifecycle() {
  class FakeWorker {
    static instances = [];
    static outcomes = ['error', 'ready'];

    constructor() {
      this.listeners = new Map();
      this.messages = [];
      this.terminated = false;
      this.outcome = FakeWorker.outcomes.shift() || 'ready';
      FakeWorker.instances.push(this);
    }

    addEventListener(type, listener) {
      const listeners = this.listeners.get(type) || new Set();
      listeners.add(listener);
      this.listeners.set(type, listeners);
    }

    removeEventListener(type, listener) {
      this.listeners.get(type)?.delete(listener);
    }

    postMessage(message) {
      this.messages.push(message);
      if (message.type !== 'init') return;
      queueMicrotask(() => {
        const data =
          this.outcome === 'ready'
            ? { type: 'ready' }
            : { type: 'error', message: 'first_init_failed' };
        this.listeners
          .get('message')
          ?.forEach((listener) => listener({ data }));
      });
    }

    terminate() {
      this.terminated = true;
    }
  }

  const restoreWorker = mockGlobal('Worker', FakeWorker);
  try {
    const assetUrls = resolveSubjectAssetUrls('http://localhost:4173/');
    const analyzer = new SubjectAnalyzer({ assetUrls });
    await assert.rejects(analyzer.ensureReady(), /first_init_failed/);
    assert.equal(analyzer.ready, false);
    assert.equal(analyzer.status, SUBJECT_ANALYSIS_STATUS.error);
    assert.equal(FakeWorker.instances[0].terminated, true);

    const retryA = analyzer.ensureReady();
    const retryB = analyzer.ensureReady();
    assert.deepEqual(await Promise.all([retryA, retryB]), [true, true]);
    assert.equal(
      FakeWorker.instances.length,
      2,
      'concurrent readiness callers must share one Worker initialization',
    );
    assert.deepEqual(FakeWorker.instances[1].messages[0].assets, assetUrls);

    analyzer.dispose();
    assert.equal(analyzer.ready, false);
    assert.equal(FakeWorker.instances[1].terminated, true);
    await assert.rejects(analyzer.ensureReady(), /subject_analyzer_disposed/);
  } finally {
    restoreWorker();
  }
}

// The analysis image resolution must fold in the adaptive-quality factor
// exactly once. Squaring it (baseScale * quality * quality again at the
// createImageBitmap call) can shrink the image enough that MediaPipe loses
// the person entirely under load - see effect.mjs's adaptPreviewQuality.
async function checkSubjectAnalysisScaleAppliedOnce() {
  class InstantWorker {
    constructor() {
      this.listeners = new Map();
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    postMessage(message) {
      if (message.type === 'init') {
        queueMicrotask(() =>
          this.listeners
            .get('message')
            ?.forEach((fn) => fn({ data: { type: 'ready' } })),
        );
      } else if (message.type === 'analyze') {
        // Resolve immediately so `_busy` clears between quality levels -
        // this test is about the resolution sent, not about scheduling.
        queueMicrotask(() =>
          this.listeners
            .get('message')
            ?.forEach((fn) =>
              fn({ data: { type: 'result', id: message.id, frame: null } }),
            ),
        );
      }
    }
    terminate() {}
  }
  const restoreWorker = mockGlobal('Worker', InstantWorker);
  const requested = [];
  const restoreBitmap = mockGlobal(
    'createImageBitmap',
    async (source, opts) => {
      requested.push({ width: opts.resizeWidth, height: opts.resizeHeight });
      return { width: opts.resizeWidth, height: opts.resizeHeight, close() {} };
    },
  );
  try {
    const analyzer = new SubjectAnalyzer({
      assetUrls: resolveSubjectAssetUrls('http://localhost:4173/'),
    });
    await analyzer.ensureReady();
    // A fresh Node process's performance.now() can itself be under 80ms
    // (the constructor's default inferenceIntervalMs), which would make
    // the interval gate - not the thing under test here - decide whether
    // createImageBitmap runs. Force it open.
    analyzer.inferenceIntervalMs = 0;
    for (const quality of [1, 0.8, 0.6]) {
      requested.length = 0;
      analyzer.setRuntimeQuality(quality);
      analyzer.inferenceIntervalMs = 0;
      await analyzer.analyze({ videoWidth: 640, videoHeight: 480 }, 0);
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(requested.length, 1);
      const expected = Math.round(640 * analyzer.baseAnalysisScale * quality);
      assert.equal(
        requested[0].width,
        expected,
        `quality ${quality} must scale the analysis width exactly once (got ${requested[0].width}, expected ${expected})`,
      );
    }
  } finally {
    restoreWorker();
    restoreBitmap();
  }
}

// Bounded backpressure: while one inference is in flight, any number of
// additional analyze() calls (the video "getting ahead" of a slow detector)
// must not start a second concurrent inference, and must not accumulate an
// unbounded backlog of queued frames.
async function checkSubjectAnalyzerBoundedBackpressure() {
  class ControlledWorker {
    constructor() {
      this.listeners = new Map();
      this.analyzeCount = 0;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    postMessage(message) {
      if (message.type === 'init') {
        queueMicrotask(() => this._emit({ type: 'ready' }));
      } else if (message.type === 'analyze') {
        this.analyzeCount++;
        this.lastId = message.id;
      }
    }
    resolvePending() {
      const id = this.lastId;
      this._emit({ type: 'result', id, frame: null });
    }
    _emit(data) {
      this.listeners.get('message')?.forEach((fn) => fn({ data }));
    }
    terminate() {}
  }
  const restoreWorker = mockGlobal('Worker', ControlledWorker);
  const restoreBitmap = mockGlobal('createImageBitmap', async () => ({
    width: 100,
    height: 100,
    close() {},
  }));
  try {
    const analyzer = new SubjectAnalyzer({
      assetUrls: resolveSubjectAssetUrls('http://localhost:4173/'),
    });
    await analyzer.ensureReady();
    // Force the interval gate open so only the busy-gate is under test.
    analyzer.inferenceIntervalMs = 0;
    const worker = analyzer.worker;

    await analyzer.analyze({ videoWidth: 640, videoHeight: 480 }, 0);
    assert.equal(
      worker.analyzeCount,
      1,
      'the first frame starts one inference',
    );

    // The video "advances" 20 more frames while the worker is still busy.
    for (let i = 1; i <= 20; i++) {
      await analyzer.analyze({ videoWidth: 640, videoHeight: 480 }, i * 16);
    }
    assert.equal(
      worker.analyzeCount,
      1,
      'no additional inference may start while one is already in flight',
    );

    worker.resolvePending();
    await Promise.resolve();
    assert.ok(
      worker.analyzeCount <= 2,
      'resolving one inference must not replay a backlog of the skipped frames',
    );
  } finally {
    restoreWorker();
    restoreBitmap();
  }
}

// A superseded (stale) result must never overwrite a newer one - the
// requestId check in #handleWorkerMessage is what "latest-frame-wins"
// actually depends on.
async function checkSubjectAnalyzerDiscardsSupersededResults() {
  class ManualWorker {
    constructor() {
      this.listeners = new Map();
      this.sent = [];
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    postMessage(message) {
      if (message.type === 'init') {
        queueMicrotask(() => this._emit({ type: 'ready' }));
      } else if (message.type === 'analyze') {
        this.sent.push(message.id);
      }
    }
    respond(id, timestampMs) {
      this._emit({
        type: 'result',
        id,
        frame: { timestamp: timestampMs, landmarks: [], confidence: 1 },
      });
    }
    _emit(data) {
      this.listeners.get('message')?.forEach((fn) => fn({ data }));
    }
    terminate() {}
  }
  const restoreWorker = mockGlobal('Worker', ManualWorker);
  const restoreBitmap = mockGlobal('createImageBitmap', async () => ({
    width: 100,
    height: 100,
    close() {},
  }));
  try {
    const analyzer = new SubjectAnalyzer({
      assetUrls: resolveSubjectAssetUrls('http://localhost:4173/'),
    });
    await analyzer.ensureReady();
    analyzer.inferenceIntervalMs = 0;
    const worker = analyzer.worker;

    await analyzer.analyze({ videoWidth: 640, videoHeight: 480 }, 100);
    const firstId = worker.sent[0];
    // A second, newer request is issued once the first "arrives" late.
    worker.respond(firstId, 100);
    await Promise.resolve();
    await analyzer.analyze({ videoWidth: 640, videoHeight: 480 }, 200);
    const secondId = worker.sent[1];
    worker.respond(secondId, 200);
    await Promise.resolve();
    assert.equal(analyzer.lastFrame.timestamp, 200);

    // Now simulate the *first* request's result arriving late, after the
    // second has already been processed - it must be dropped, not applied.
    worker.respond(firstId, 100);
    await Promise.resolve();
    assert.equal(
      analyzer.lastFrame.timestamp,
      200,
      'a stale/superseded result must never replace a newer one',
    );
  } finally {
    restoreWorker();
    restoreBitmap();
  }
}

async function checkSubjectClipAwaitsEffectBeforeAnalyzer() {
  let effectLoaded = false;
  let readyCalls = 0;
  const saved = {
    id: 'subject-async',
    type: 'visual-fx',
    startTime: 0,
    endTime: 2,
    config: createDefaultVisualConfig('anatomy'),
  };
  const app = {
    editor: {
      source: { file: {} },
      timeline: { upsert: () => saved },
      visualFx: {
        ensureEffect: async () => {
          await Promise.resolve();
          effectLoaded = true;
          return { analyzer: { ensureReady: async () => readyCalls++ } };
        },
      },
    },
    TIMELINE_EFFECT_META: { 'visual-fx': { label: 'Visual FX' } },
    DEFAULT_TIMELINE_EFFECT_DURATION: 3,
    pushTimelineHistory() {},
    snapshotVideoEffectConfig: () => saved.config,
    selectVideoEffect() {
      assert.equal(effectLoaded, true);
    },
    showStatus() {},
    hideStatus() {},
    setInspectorTab() {},
  };
  const workspace = new EditorWorkspace(app.editor, app, app);
  app.editor.timelineEffects = { sync: async () => {} };
  workspace.selectVideoEffect = () => assert.equal(effectLoaded, true);
  workspace.setInspectorTab = () => {};
  workspace.resolveTimelineInsertionTimes = () => ({
    startTime: 0,
    endTime: 2,
  });
  workspace.snapshotVideoEffectConfig = () => saved.config;
  const result = await workspace.addTimelineEffectClip('visual-fx', 0);
  assert.equal(result, saved);
  assert.equal(effectLoaded, true);
  assert.equal(
    readyCalls,
    0,
    'Visual FX activation must not initialize person analysis',
  );
}

await checkCameraStreamCleanup();
await checkFaceMeshFallsBackAfterClassicWorkerFailure();
checkSettingsStoreRejectsNonObjectState();
checkWebcamSettingsMigrateOnce();
checkCameraPreservesSupportedFps();
checkReusableMorphologyBuffers();
checkBlinkDetectionUsesRefinedEyeLandmarks();
await checkBlinkCallbackClearsWhenBlobDisabled();
checkFaceDetectionUsesRefinedEyeLandmarks();
checkVideoTimelineIntervals();
checkSubjectTimelineType();
checkSubjectConfigNormalization();
checkSubjectProjectMigration();
checkSubjectDeterministicPrng();
checkSubjectMotionEnergy();
await checkSubjectMaskPipeline();
await checkSubjectLocalMotion();
checkSubjectAnalysisCache();
await checkSubjectCachedMaskNotStale();
checkSubjectAdaptiveQualityPreserved();
checkSubjectFrameMap();
checkSubjectBypassToggle();
checkSubjectVariationStep();
checkSubjectAssetUrlResolution();
await checkSubjectAnalyzerInitRetryLifecycle();
await checkSubjectAnalysisScaleAppliedOnce();
await checkSubjectAnalyzerBoundedBackpressure();
await checkSubjectAnalyzerDiscardsSupersededResults();
await checkSubjectClipAwaitsEffectBeforeAnalyzer();
checkAudioTempoAnalyzer();
checkEditAssistManualControls();
await checkEditAssistDiscardsAnalysisAfterSourceReset();
await checkMediaAudioExtraction();
checkStableExportDefaults();
checkEditorExportPresets();
checkTimelineClipSnappingHelper();
checkTimelineClipsMountInTheirTrack();
checkTimelineMarkerIntervalsForInsertion();
checkTimelineClipboardBasics();
checkTimelineClipboardPasteIsAtomic();
checkTimelineRectSelectionUsesEveryTrackRow();
checkProjectJsonRoundTrip();
checkBeatReactiveAutomation();
checkSplitAllEffectsAtMarkers();
await checkSequentialExportAdvance();
await checkExportPlaybackPausesAtTarget();
await checkExportSeekFallsBackWhenSeekedIsMissing();
await checkExportPrepareRecoversDecodeFailure();
checkVideoSeekAvoidsExactDuration();
checkPausedVideoPreviewUsesAnimationFrame();
await checkVideoPlaybackRestartsFromEnd();
await checkExportPlaybackRateRestores();
await checkExportTimelineDetectorToggleIsQuiet();
checkEditorHistoryUndoRedo();
checkPreviewProcessingResolutionContract();
checkVideoExportTimingAndQuality();
checkAutoPerformanceDowngrade();
await checkVideoExportDiagnostics();
checkEditorExportFormatHelpers();
checkPaletteDropUsesEffectTypeRow();
await checkEffectsOnlyExportSkipsBaseRender();
await checkExportFrameProgressThrottlesInnerStages();
checkObservedExportProgressAndTimelineTicks();

// Neutral filter stages and duplicate grayscale must not turn every recorded
// frame into four full-resolution Canvas2D filter passes.
{
  const app = { imageSettings: { ...DEFAULT_IMAGE_SETTINGS } };
  const renderer = new PreviewRenderer(app);
  assert.equal(renderer.buildCanvasFilter(), 'none');
  app.imageSettings.blackAndWhite = true;
  assert.equal(renderer.buildCanvasFilter(), 'grayscale(100%)');
  app.imageSettings.exposure = 30;
  assert.equal(
    renderer.buildCanvasFilter(),
    'brightness(124%) grayscale(100%)',
  );
  app.imageSettings.blackAndWhite = false;
  app.imageSettings.saturation = 120;
  app.imageSettings.contrast = 110;
  assert.equal(
    renderer.buildCanvasFilter(),
    'brightness(124%) contrast(110%) saturate(120%)',
  );
  app.imageSettings.shadows = 35;
  app.imageSettings.sharpness = 40;
  const look = renderer.getLookFilterValues();
  assert.equal(look.shadows, 0.35);
  assert.ok(look.sharpen > 0, 'sharpness >= 8 must enable GPU sharpen');
}

function checkMediaFormatting() {
  assert.equal(normalizeVideoFps('29.970'), 29.97);
  assert.equal(normalizeVideoFps(0), null);
  assert.equal(snapVideoSourceFps(29.97, [23.976, 24, 25, 29.97, 30]), 29.97);
  assert.equal(formatVideoFps(29.97), '29.97');
  assert.equal(formatVideoFps(30), '30');
  assert.equal(formatVideoBitrate(12_000_000), '12.0 Mbps');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.50 KB');
  assert.equal(formatDurationDetailed(65), '01:05');
  assert.equal(formatDurationDetailed(3665), '01:01:05');
  assert.equal(formatDuration(65), '01:05');
  assert.equal(
    pickSupportedMimeType(['video/mp4', 'video/webm'], (type) =>
      type.includes('webm'),
    ),
    'video/webm',
  );
  assert.equal(
    getRecommendedVideoBitrate({
      width: 1920,
      height: 1080,
      fps: 30,
      qualityEnhancer: false,
      sourceAverageBitrate: 0,
    }),
    11_197_440,
  );
  const date = new Date(2026, 10, 10, 9, 8, 7);
  assert.equal(timestamp(date), '20261110-090807');
}

function checkCameraStatePresentation() {
  assert.equal(classifyCameraError({ name: 'NotAllowedError' }), 'denied');
  assert.equal(classifyCameraError({ name: 'NotFoundError' }), 'missing');
  assert.equal(classifyCameraError({ name: 'NotReadableError' }), 'busy');
  assert.equal(
    classifyCameraError({ name: 'OverconstrainedError' }),
    'unsupported',
  );

  const denied = getCameraStatePresentation('denied');
  assert.equal(denied.title, 'Permiso de cámara denegado');
  assert.equal(denied.action, 'Reintentar');
  assert.equal(denied.state, 'denied');

  const fallback = getCameraStatePresentation('not-a-state');
  assert.equal(fallback.state, 'unknown');
  assert.equal(fallback.title, 'No se pudo iniciar la cámara');
}

function checkShellStateBridge() {
  const seen = [];
  const unsubscribe = subscribeShellState((state) => {
    seen.push({ ...state });
  });
  updateShellState({ mode: 'video', exportEnabled: true, locale: 'en' });
  assert.deepEqual(getShellState(), {
    mode: 'video',
    exportEnabled: true,
    locale: 'en',
  });
  assert.equal(seen.length, 2, 'subscribers receive initial and updated state');
  unsubscribe();
  updateShellState({ mode: 'camera' });
  assert.equal(seen.length, 2, 'unsubscribed listeners stop receiving updates');
  updateShellState({ mode: 'camera', exportEnabled: false, locale: 'es' });
}

function checkPreviewBridge() {
  const seen = [];
  const unsubscribe = subscribeDetectorChips((chips) => {
    seen.push(chips.blob);
  });
  assert.equal(seen.length, 1, 'subscribers receive initial detector state');
  assert.equal(
    updateDetectorChip('blob', {
      text: 'Color · buscando',
      state: 'searching',
    }),
    true,
  );
  assert.equal(seen.length, 2);
  assert.equal(
    updateDetectorChip('blob', {
      text: 'Color · buscando',
      state: 'searching',
    }),
    false,
    'identical detector state must not notify',
  );
  assert.equal(seen.length, 2);
  assert.deepEqual(getDetectorChips().blob, {
    text: 'Color · buscando',
    state: 'searching',
  });
  unsubscribe();
  updateDetectorChip('blob', { text: 'Color', state: 'off' });
  assert.equal(seen.length, 2, 'unsubscribed listeners stop receiving updates');
}

function checkCameraSourceSelection() {
  assert.deepEqual(resolveCameraDeviceSelection([], 'cam-a', 'cam-b'), {
    devices: [],
    devicesStatus: 'empty',
    selectDisabled: true,
    deviceId: '',
  });
  assert.deepEqual(
    resolveCameraDeviceSelection(
      [
        { deviceId: 'cam-a', label: '' },
        { deviceId: 'cam-b', label: 'Cámara B' },
      ],
      'missing',
      '',
    ),
    {
      devices: [
        { id: 'cam-a', label: '' },
        { id: 'cam-b', label: 'Cámara B' },
      ],
      devicesStatus: 'ready',
      selectDisabled: false,
      deviceId: 'cam-a',
    },
  );
  assert.equal(
    resolveCameraDeviceSelection(
      [{ deviceId: 'cam-b', label: 'Cámara B' }],
      'cam-b',
      'cam-a',
    ).deviceId,
    'cam-b',
  );

  resetCameraSourceState();
  const seen = [];
  const unsubscribe = subscribeCameraSourceState((state) => {
    seen.push(state.performanceMode);
  });
  updateCameraSourceState({ performanceMode: 'quality' });
  assert.equal(getCameraSourceState().performanceMode, 'quality');
  assert.deepEqual(seen, ['normal', 'quality']);
  unsubscribe();
  resetCameraSourceState();
  assert.deepEqual(
    deriveDetectorExtras({
      sourceMode: 'camera',
      blobOn: true,
      faceOn: false,
      selectedEffect: 'face',
      faceShowBox: true,
    }),
    {
      showBlobExtras: true,
      showFaceExtras: false,
      showFaceBoxVisuals: true,
    },
  );
  assert.equal(
    deriveDetectorExtras({
      sourceMode: 'video',
      blobOn: false,
      faceOn: false,
      selectedEffect: 'blob',
      faceShowBox: false,
    }).showBlobExtras,
    true,
  );
}

checkMediaFormatting();
checkCameraStatePresentation();
checkShellStateBridge();
checkPreviewBridge();
checkCameraSourceSelection();
checkCaptureSessions();
checkEditorUiState();
checkMessages();

function checkCaptureSessions() {
  const countdown = new PhotoCountdown();
  let ticks = 0;
  let done = false;
  countdown.start(
    2,
    () => {
      ticks += 1;
    },
    () => {
      done = true;
    },
  );
  assert.equal(countdown.active, true);
  countdown.advance();
  assert.equal(ticks, 1);
  assert.equal(countdown.remaining, 1);
  countdown.advance();
  assert.equal(done, true);
  assert.equal(countdown.active, false);

  let stopped = null;
  const chunks = [];
  const recorder = {
    state: 'inactive',
    start() {
      this.state = 'recording';
    },
    stop() {
      this.state = 'inactive';
      this.onstop?.();
    },
    ondataavailable: null,
    onstop: null,
  };
  const session = new RecordingSession(() => recorder);
  const stream = { getTracks: () => [{ stop() {} }] };
  session.start({
    stream,
    mimeType: 'video/webm',
    extension: 'webm',
    videoBitsPerSecond: 1000,
    tickMs: 60_000,
    onTick() {},
    onStopped(result) {
      stopped = result;
    },
  });
  recorder.ondataavailable?.({ data: new Blob(['demo']) });
  chunks.push('kept');
  session.stop(true);
  assert.equal(stopped?.extension, 'webm');
  assert.ok(stopped?.blob.size > 0);
  assert.equal(chunks.length, 1);

  const discarded = new RecordingSession(() => ({
    state: 'recording',
    start() {},
    stop() {
      this.state = 'inactive';
      this.onstop?.();
    },
    ondataavailable: null,
    onstop: null,
  }));
  let discardedResult = 'pending';
  discarded.start({
    stream,
    mimeType: 'video/webm',
    extension: 'webm',
    videoBitsPerSecond: 1000,
    tickMs: 60_000,
    onTick() {},
    onStopped(result) {
      discardedResult = result;
    },
  });
  discarded.mediaRecorder.ondataavailable?.({ data: new Blob(['no']) });
  discarded.stop(false);
  assert.equal(discardedResult, null);

  let released = 0;
  const failed = new RecordingSession(() => {
    throw new Error('recorder unavailable');
  });
  assert.throws(
    () =>
      failed.start({
        stream: { getTracks: () => [{ stop: () => released++ }] },
        mimeType: 'video/webm',
        extension: 'webm',
        videoBitsPerSecond: 1000,
        onTick() {},
        onStopped() {},
      }),
    /recorder unavailable/,
  );
  assert.equal(released, 1);
  assert.equal(failed.mediaStream, null);
  assert.equal(failed.active, false);
}

function listSvelteFiles(dir) {
  return readdirSync(resolve(dir))
    .flatMap((entry) => {
      const relative = `${dir}/${entry}`;
      return statSync(resolve(relative)).isDirectory()
        ? listSvelteFiles(relative)
        : relative.endsWith('.svelte')
          ? [relative]
          : [];
    })
    .sort();
}

function stripSvelteExpressions(source) {
  let out = '';
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char !== '{') {
      out += char;
      continue;
    }
    let depth = 1;
    let quote = '';
    index += 1;
    for (; index < source.length && depth > 0; index += 1) {
      const next = source[index];
      if (quote) {
        if (next === '\\') index += 1;
        else if (next === quote) quote = '';
        continue;
      }
      if (next === "'" || next === '"' || next === '`') {
        quote = next;
      } else if (next === '{') {
        depth += 1;
      } else if (next === '}') {
        depth -= 1;
      }
    }
    index -= 1;
  }
  return out;
}

function visibleCopy(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .split(/<[^>]+>/)
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter((line) => /[áéíóúñÁÉÍÓÚÑ¿¡]/.test(line));
}

function visibleAttributes(html) {
  return [...html.matchAll(/\b(?:aria-label|title|placeholder)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((line) => /[áéíóúñÁÉÍÓÚÑ¿¡]/.test(line));
}

function checkEditorUiState() {
  updateEditorUiState({
    mode: 'camera',
    hasSource: false,
    exporting: false,
    canExport: false,
    canUndo: false,
    canRedo: false,
    inspectorTab: 'project',
  });
  let notifications = 0;
  const unsubscribe = subscribeEditorUiState(() => {
    notifications += 1;
  });
  assert.equal(notifications, 1);
  updateEditorUiState({ mode: 'camera' });
  assert.equal(notifications, 1);
  updateEditorUiState({ mode: 'video', hasSource: true });
  assert.equal(notifications, 2);
  assert.equal(getEditorUiState().mode, 'video');
  assert.equal(getEditorUiState().hasSource, true);
  unsubscribe();
  updateEditorUiState({ mode: 'camera', hasSource: false });
  assert.equal(notifications, 2);
}

function checkMessages() {
  setLocale('en', { persist: false });
  assert.equal(translate('en', 'Idioma'), 'Language');
  assert.equal(
    translate('en', 'Foto en {seconds} segundos', { seconds: 5 }),
    'Photo in 5 seconds',
  );
  assert.equal(
    translate(
      'en',
      'Exportando {percent}% · salida {fps} FPS · midiendo velocidad real',
      {
        percent: 10,
        fps: '30',
      },
    ),
    'Exporting 10% · output 30 FPS · measuring real speed',
  );
  const decomposed = 'Diagnóstico'.normalize('NFD');
  const composed = 'Diagnóstico'.normalize('NFC');
  setLocale('en', { persist: false });
  assert.equal(translate('en', decomposed), translate('en', composed));
  assert.equal(translate('en', composed), 'Diagnostics');
  setLocale('es', { persist: false });
  assert.equal(translate('es', 'Idioma'), 'Idioma');
  assert.equal(englishMessages.Idioma, 'Language');
  const missing = [];
  const componentFiles = listSvelteFiles('src/lib').map((file) => file);
  for (const file of ['index.html']) {
    const html = readFileSync(file, 'utf8');
    for (const line of [...visibleCopy(html), ...visibleAttributes(html)]) {
      if (!Object.prototype.hasOwnProperty.call(englishMessages, line)) {
        missing.push(`${file}: ${line}`);
      }
    }
  }
  for (const file of componentFiles) {
    const source = readFileSync(file, 'utf8');
    // Every UI string in a Svelte component must go through the typed
    // catalog. Read keys from m('...') and reject any loose accent copy.
    const keys = [...source.matchAll(/\bm\(\s*'((?:[^'\\]|\\.)*)'/g)].map(
      (match) => match[1].replace(/\\'/g, "'"),
    );
    const withoutExpressions = stripSvelteExpressions(source);
    const loose = [
      ...visibleCopy(withoutExpressions),
      ...visibleAttributes(withoutExpressions),
    ];
    for (const line of [...keys, ...loose]) {
      if (!Object.prototype.hasOwnProperty.call(englishMessages, line)) {
        missing.push(`${file}: ${line}`);
      }
    }
  }
  assert.deepEqual(missing, []);
}

async function checkWebcamStartupFailureStartsNoMedia() {
  const storage = new Map();
  const calls = [];
  const preferences = new Proxy({}, { get: () => () => undefined });
  const startup = (failAt) => ({
    settingsStore: new SettingsStore({
      storage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
        removeItem: (key) => storage.delete(key),
      },
    }),
    imageSettings: { performanceMode: false },
    flipH: false,
    flipV: false,
    rotation: 0,
    camera: {
      preferredDeviceId: null,
      applyPerformanceMode: async () => {
        calls.push('performance');
        if (failAt === 'performance') throw new Error('startup failed');
      },
      setCameraState: () => calls.push('camera-state'),
      toggleCamera: async () => calls.push('toggle-camera'),
      refreshCameraDevices: async () => calls.push('refresh-devices'),
    },
    preferences,
    capture: { updateCaptureButtons: () => undefined },
    detectors: { restore: async () => calls.push('restore-detectors') },
  });
  await assert.rejects(
    initializeWebcam(startup('performance')),
    /startup failed/,
    'a failed startup step must surface its error',
  );
  assert.deepEqual(
    calls,
    ['performance'],
    'no camera or detector work may start after an earlier startup step fails',
  );
  calls.length = 0;
  const controller = new AbortController();
  const abortedStartup = startup(null);
  abortedStartup.camera.applyPerformanceMode = async () => {
    calls.push('performance');
    controller.abort();
  };
  await assert.rejects(
    initializeWebcam(abortedStartup, controller.signal),
    { name: 'AbortError' },
    'aborted startup must not resume after an asynchronous step',
  );
  assert.deepEqual(calls, ['performance']);
  calls.length = 0;
  await initializeWebcam(startup(null));
  assert.ok(
    calls.includes('toggle-camera') && calls.includes('restore-detectors'),
    'a successful startup starts camera and detectors',
  );
}

await checkWebcamStartupFailureStartsNoMedia();

async function checkNewerStatusSurvivesOlderHideTimer() {
  const channel = createStatusChannel();
  showStatus(channel, 'primer mensaje', 'info');
  hideStatusLater(channel, 10);
  showStatus(channel, 'segundo mensaje', 'warning');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(
    channel.get()?.key,
    'segundo mensaje',
    'a hide timer must not hide a message shown after it was scheduled',
  );
  showStatus(channel, 'tercer mensaje', 'info');
  hideStatusLater(channel, 10);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(
    channel.get(),
    null,
    'the current message hides when its timer fires',
  );
}

await checkNewerStatusSurvivesOlderHideTimer();

function checkFaceLabelModes() {
  // The old forced default "CARA" means "no label" now.
  assert.deepEqual(readFaceLabel({ labelText: 'CARA' }), {
    text: '',
    mode: 'none',
  });
  assert.deepEqual(readFaceLabel({ labelText: 'cara' }), {
    text: '',
    mode: 'none',
  });
  assert.deepEqual(readFaceLabel({}), { text: '', mode: 'none' });
  assert.deepEqual(readFaceLabel({ labelText: 'INVITADO' }), {
    text: 'INVITADO',
    mode: 'text',
  });
  assert.deepEqual(readFaceLabel({ labelText: '', labelMode: 'coords' }), {
    text: '',
    mode: 'coords',
  });
  assert.equal(readFaceLabel({ labelMode: 'nonsense' }).mode, 'none');
  assert.equal(normalizeFaceLabel('   '), '');

  const restoreDocument = mockGlobal('document', {
    createElement: () => ({ getContext: () => ({}) }),
  });
  const face = new FaceDetection();
  restoreDocument();
  const rect = { x: 100, y: 40, width: 60, height: 80 };
  assert.equal(face.labelMode, 'none');
  assert.equal(face._labelFor(rect), '', 'default draws a bare box');
  face.setConfig({ labelMode: 'text', labelText: 'Ana' });
  assert.equal(face._labelFor(rect), 'Ana');
  face.setConfig({ labelMode: 'text', labelText: '' });
  assert.equal(face._labelFor(rect), '', 'empty text draws nothing');
  face.setConfig({ labelMode: 'coords' });
  assert.equal(face._labelFor(rect), 'X:130 Y:80');
  assert.equal(face.getConfig().labelMode, 'coords');
}

checkFaceLabelModes();

function checkPreviewMirrorOnlyFlipsThePreview() {
  const make = (flipH, previewMirror) =>
    new PreviewRenderer({ flipH, previewMirror, rotation: 0 });
  const mirrored = make(false, true);
  assert.equal(mirrored.getFrameFlipH('preview'), true);
  assert.equal(
    mirrored.getFrameFlipH('recording'),
    false,
    'recordings must not carry the front-camera preview mirror',
  );
  assert.equal(mirrored.getFrameFlipH('capture'), false);
  const both = make(true, true);
  assert.equal(
    both.getFrameFlipH('preview'),
    false,
    'a mirrored capture still looks like a mirror on screen',
  );
  assert.equal(both.getFrameFlipH('capture'), true);
  assert.equal(make(false, false).getFrameFlipH('preview'), false);
}

function checkCameraFramesAreNeverAutoRotated() {
  const renderer = new PreviewRenderer({
    rotation: 0,
    sourceMode: 'camera',
  });
  assert.deepEqual(
    renderer.getEffectiveFrameDimensions(1280, 720),
    { width: 1280, height: 720, effectiveRotation: 0 },
    'a landscape frame on a narrow screen is cropped, never turned sideways',
  );
}

function checkFaceBoxFollowsCroppedPreview() {
  const restoreDocument = mockGlobal('document', {
    createElement: () => ({ getContext: () => ({}) }),
  });
  const restoreFaceMesh = mockGlobal('FaceMesh', undefined);
  const restoreConsole = mockGlobal('console', { ...console, warn() {} });
  const face = new FaceDetection();
  restoreConsole();
  restoreFaceMesh();
  restoreDocument();
  const measured = face._measureFace([
    { x: 0.45, y: 0.4 },
    { x: 0.55, y: 0.6 },
  ]);
  face.frameMetrics = getVideoDrawMetrics({
    canvasWidth: 400,
    canvasHeight: 800,
    sourceWidth: 1280,
    sourceHeight: 720,
    useCover: true,
  });
  const rect = face._getFaceRect(measured, 400, 800, 0);
  const drawWidth = face.frameMetrics.drawWidth;
  assert.ok(
    Math.abs(rect.width - drawWidth * 0.1) <= 2,
    'the box must use the cropped frame scale, not the canvas width',
  );
  assert.ok(Math.abs(rect.x + rect.width / 2 - 200) <= 2);
  face.frameMetrics = getVideoDrawMetrics({
    canvasWidth: 400,
    canvasHeight: 800,
    sourceWidth: 1280,
    sourceHeight: 720,
    useCover: true,
    flipH: true,
  });
  const offCenter = face._measureFace([
    { x: 0.6, y: 0.4 },
    { x: 0.7, y: 0.6 },
  ]);
  const flipped = face._getFaceRect(offCenter, 400, 800, 0);
  assert.ok(
    flipped.x + flipped.width / 2 < 200,
    'a mirrored preview moves the box to the mirrored side',
  );
}

async function checkFaceMeshPoolReusesAndCloses() {
  let created = 0;
  let initialized = 0;
  let closed = 0;
  class FaceMesh {
    constructor() {
      created += 1;
    }
    setOptions() {}
    onResults() {}
    initialize() {
      initialized += 1;
      return Promise.resolve();
    }
    close() {
      closed += 1;
    }
  }
  const restore = mockGlobal('FaceMesh', FaceMesh);
  try {
    const first = acquireFaceMesh();
    await first.ready;
    releaseFaceMesh(first);
    const second = acquireFaceMesh();
    assert.equal(second.mesh, first.mesh, 'turning a detector back on reuses');
    assert.equal(created, 1);
    assert.equal(initialized, 1, 'a reused FaceMesh is not initialized again');
    const third = acquireFaceMesh();
    assert.notEqual(third.mesh, second.mesh, 'two detectors get two meshes');
    releaseFaceMesh(second);
    releaseFaceMesh(third);
    assert.equal(closed, 1, 'only one released mesh waits for reuse');
    disposeIdleFaceMesh();
    assert.equal(closed, 2);
  } finally {
    disposeIdleFaceMesh();
    restore();
  }

  class BrokenFaceMesh extends FaceMesh {
    initialize() {
      return Promise.reject(new Error('no_gl'));
    }
  }
  const restoreBroken = mockGlobal('FaceMesh', BrokenFaceMesh);
  try {
    closed = 0;
    const broken = acquireFaceMesh();
    await broken.ready.catch(() => {});
    releaseFaceMesh(broken);
    assert.equal(closed, 1, 'a mesh that failed to start is never pooled');
  } finally {
    disposeIdleFaceMesh();
    restoreBroken();
  }
}

function checkAdaptiveInferenceInterval() {
  assert.equal(adaptiveInferenceInterval(33, 10), 33, 'fast devices keep up');
  assert.equal(
    adaptiveInferenceInterval(66, 80),
    160,
    'slow devices leave two thirds of the time to rendering',
  );
  assert.equal(adaptiveInferenceInterval(66, 1000), 400, 'never stalls');
  assert.equal(
    adaptiveInferenceInterval(0, 80),
    0,
    'export analyzes every frame',
  );
}

async function checkFaceMeshDownloadReportsProgressAndFailsLoudly() {
  const restoreDocument = mockGlobal('document', {
    baseURI: 'http://localhost/',
  });
  const stream = (size) =>
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(size));
        controller.close();
      },
    });
  const restoreFetch = mockGlobal('fetch', async () => ({
    ok: true,
    body: stream(2_000_000),
  }));
  try {
    const seen = [];
    await fetchFaceMeshAssets((fraction) => seen.push(fraction));
    assert.ok(seen.length > 1, 'progress is reported while downloading');
    assert.equal(seen.at(-1), 1, 'progress ends complete');
    assert.ok(
      seen.every((value, index) => index === 0 || value >= seen[index - 1]),
      'progress never goes backwards',
    );

    assert.match(faceMeshFileUrl('face_mesh.js'), /^blob:/);
    let requests = 0;
    mockGlobal('fetch', async () => {
      requests += 1;
      return { ok: true, body: stream(1000) };
    });
    await fetchFaceMeshAssets();
    assert.equal(requests, 0, 'files in memory are not requested again');

    releaseFaceMeshAssets();
    await Promise.all([fetchFaceMeshAssets(), fetchFaceMeshAssets()]);
    const fileCount = requests;
    assert.equal(fileCount, 6, 'two detectors share one download');

    // One file fails: a retry only asks for what is missing.
    releaseFaceMeshAssets();
    requests = 0;
    let broken = true;
    mockGlobal('fetch', async (url) => {
      requests += 1;
      if (broken && url.pathname.endsWith('.wasm')) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { ok: false, status: 503 };
      }
      return { ok: true, body: stream(1000) };
    });
    await assert.rejects(fetchFaceMeshAssets(), /face_mesh_download_failed/);
    broken = false;
    requests = 0;
    await fetchFaceMeshAssets();
    assert.equal(requests, 1, 'a retry resumes');

    // Cancelling one detector leaves the download to the other.
    releaseFaceMeshAssets();
    const first = new AbortController();
    const cancelled = fetchFaceMeshAssets(undefined, first.signal);
    const kept = fetchFaceMeshAssets();
    first.abort();
    await assert.rejects(cancelled);
    await kept;

    releaseFaceMeshAssets();
    mockGlobal('fetch', async () => ({ ok: false, status: 404 }));
    await assert.rejects(
      fetchFaceMeshAssets(),
      /face_mesh_download_failed/,
      'a missing file is an error, not an endless wait',
    );

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      fetchFaceMeshAssets(undefined, controller.signal),
      'a cancelled download stops at once',
    );
  } finally {
    releaseFaceMeshAssets();
    restoreFetch();
    restoreDocument();
  }
}

function checkFaceMeshWarmupOnlyOnUnmeteredLinks() {
  assert.equal(canWarmFaceMesh(undefined), false);
  assert.equal(canWarmFaceMesh({ type: 'wifi' }), true);
  assert.equal(canWarmFaceMesh({ type: 'ethernet' }), true);
  assert.equal(canWarmFaceMesh({ type: 'cellular' }), false);
  assert.equal(canWarmFaceMesh({ type: 'wifi', saveData: true }), false);
  assert.equal(canWarmFaceMesh({ effectiveType: '4g' }), false);
}

/** Runs `body` with a Face Mesh whose results the test decides. */
async function withFakeFaceMesh(body) {
  const meshes = [];
  class FaceMesh {
    sent = 0;
    faces = [];
    constructor() {
      meshes.push(this);
    }
    setOptions() {}
    onResults(listener) {
      this.listener = listener;
    }
    async initialize() {}
    async send() {
      this.sent += 1;
      if (this.failure) throw this.failure;
      await Promise.resolve();
      this.listener({ multiFaceLandmarks: this.faces });
    }
    async close() {}
  }
  let now = 1000;
  const context = new Proxy({}, { get: () => () => {}, set: () => true });
  const restore = [
    mockGlobal('document', {
      createElement: () => ({ getContext: () => context }),
    }),
    mockGlobal('FaceMesh', FaceMesh),
    mockGlobal('performance', { now: () => now }),
    mockGlobal('console', { ...console, warn() {}, error() {} }),
  ];
  try {
    await body({ meshes, advance: (ms) => (now += ms), now: () => now });
  } finally {
    disposeIdleFaceMesh();
    for (const restoreGlobal of restore.reverse()) restoreGlobal();
  }
}

/** Landmarks with both eyes open by `ear` in a frame of that aspect. */
function faceWithEyes(ear, aspect, { x = 0.5, width = 0.2 } = {}) {
  const landmarks = Array.from({ length: 478 }, () => ({ x, y: 0.5, z: 0 }));
  const eyeWidth = width / 4;
  const eye = ([inner, outer, top, bottom], center) => {
    const lid = (ear * eyeWidth * aspect) / 2;
    landmarks[inner] = { x: center - eyeWidth / 2, y: 0.5, z: 0 };
    landmarks[outer] = { x: center + eyeWidth / 2, y: 0.5, z: 0 };
    landmarks[top] = { x: center, y: 0.5 - lid, z: 0 };
    landmarks[bottom] = { x: center, y: 0.5 + lid, z: 0 };
  };
  eye([33, 133, 159, 145], x - width / 4);
  eye([362, 263, 386, 374], x + width / 4);
  landmarks[10] = { x: x - width / 2, y: 0.5 - width / 2, z: 0 };
  landmarks[152] = { x: x + width / 2, y: 0.5 + width / 2, z: 0 };
  return landmarks;
}

async function checkBlinksInAnyOrientationAndEyeShape() {
  await withFakeFaceMesh(async ({ advance }) => {
    for (const aspect of [16 / 9, 9 / 16]) {
      // A wide eye and a narrow one, which used to count as always closed.
      for (const open of [0.34, 0.21]) {
        const blink = new BlinkDetection();
        let blinks = 0;
        let closed = false;
        blink.setBlinkCallback((eye) => {
          if (eye !== 'none' && !closed) blinks += 1;
          closed = eye !== 'none';
        });
        const show = (ear, times) => {
          for (let i = 0; i < times; i += 1) {
            advance(33);
            blink._onLandmarks(faceWithEyes(ear, aspect), aspect);
          }
        };
        show(open, 120);
        assert.equal(blinks, 0, `open eyes (${open}, ${aspect})`);
        for (let i = 0; i < 3; i += 1) {
          show(open * 0.3, 4);
          show(open, 20);
        }
        assert.equal(blinks, 3, `each blink counts once (${open}, ${aspect})`);
        blink.dispose();
      }
    }
  });
}

async function checkFaceBoxFollowsMovement() {
  await withFakeFaceMesh(async ({ advance, now }) => {
    const face = new FaceDetection();
    const see = (x) => {
      advance(33);
      face._onResults({
        faces: [faceWithEyes(0.3, 1, { x })],
        aspect: 1,
        capturedTs: now() - 30,
      });
      return face._faces[0];
    };
    see(0.5);
    const still = see(0.502);
    assert.ok(still.centerX < 0.5015, 'the jitter of a still face is smoothed');
    assert.equal(still.velocityX, 0, 'jitter is not movement');

    let x = 0.5;
    let tracked;
    for (let i = 0; i < 8; i += 1) tracked = see((x += 0.02));
    // 30 ms passed since that frame: the face is about 0.018 further.
    const shown = face._leadFace(tracked, now());
    const center = (shown.minX + shown.maxX) / 2;
    assert.ok(
      Math.abs(center - (x + 0.018)) < 0.012,
      `the box is drawn where the face is by now (${center} vs ${x})`,
    );
    assert.equal(face._faces.length, 1);

    face._onResults({ faces: [], aspect: 1, capturedTs: now() });
    assert.equal(face._faces.length, 1, 'one missed result does not flicker');
    advance(2000);
    face._onResults({ faces: [], aspect: 1, capturedTs: now() });
    assert.equal(face._faces.length, 0, 'a face that left is forgotten');
    face.dispose();
  });
}

async function checkFaceAnalyzerPaceAndFailure() {
  await withFakeFaceMesh(async ({ meshes, advance }) => {
    const face = new FaceDetection();
    let failure = null;
    face.onFailure = (error) => (failure = error);
    await face.initPromise;
    const video = { readyState: 4, videoWidth: 540, videoHeight: 960 };
    const [mesh] = meshes;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    // 30 FPS frames arrive a hair before the 33 ms interval: analyze them all.
    face.processIntervalMs = 33;
    for (let i = 0; i < 6; i += 1) {
      advance(32.5);
      face.analyzer.offer(video, 33, null);
      await settle();
    }
    assert.equal(mesh.sent, 6, 'no frame is skipped at the camera rate');
    assert.equal(face.frameAspect, 540 / 960);
    face.analyzer.offer(video, 33, null);
    await settle();
    assert.equal(mesh.sent, 6, 'the same frame is not analyzed twice');

    mesh.failure = new Error('context_lost');
    for (let i = 0; i < 3; i += 1) {
      advance(500);
      await face.analyze(video, null);
    }
    assert.equal(failure, mesh.failure, 'a broken detector says so');
    assert.equal(face.getDetectionSummary().status, 'error');
    face.dispose();
  });
}

async function checkFaceTakesOverTheBlinkMesh() {
  await withFakeFaceMesh(async ({ meshes }) => {
    const detectors = new Detectors({
      settingsStore: { loadObject: () => ({}) },
      quickDetectorSettings: {},
      preferences: { applyQuickDetectorSettingsToEffects() {} },
      camera: { applyDetectorPerformanceProfile() {} },
    });
    detectors.enableFaceEffect('blink');
    await detectors.blink.initPromise;
    detectors.enableFaceEffect('face');
    await detectors.face.initPromise;
    assert.equal(meshes.length, 1, 'both detectors run on one model');
    assert.equal(detectors.blink.initPromise, null);
    detectors.dispose();
  });
}

function checkColorWindow() {
  const restoreDocument = mockGlobal('document', {
    createElement: () => ({ getContext: () => ({}) }),
  });
  try {
    const color = new BlobTracking();
    assert.equal(color.matchesAnyColor, true);
    const matches = (r, g, b) => {
      const pixel = color.rgbToHsv(r, g, b);
      const { hsvMin: min, hsvMax: max } = color;
      const hue =
        min[0] <= max[0]
          ? pixel[0] >= min[0] && pixel[0] <= max[0]
          : pixel[0] >= min[0] || pixel[0] <= max[0];
      return (
        hue &&
        pixel[1] >= min[1] &&
        pixel[1] <= max[1] &&
        pixel[2] >= min[2] &&
        pixel[2] <= max[2]
      );
    };
    color.setColorFromPixel(190, 40, 45);
    assert.equal(color.matchesAnyColor, false);
    assert.equal(matches(190, 40, 45), true);
    assert.equal(matches(110, 22, 26), true, 'the same object in shadow');
    assert.equal(matches(235, 60, 62), true, 'and in full light');
    assert.equal(matches(205, 150, 125), false, 'skin is not red');
    assert.equal(matches(200, 120, 30), false, 'orange is not red');

    // A swatch stands for real objects, which are duller than a pure color.
    color.setColorFromHex('#ff2222');
    assert.equal(matches(170, 45, 48), true);
    assert.equal(matches(205, 150, 125), false);
    color.setColorFromHex('#00c853');
    assert.equal(matches(40, 120, 70), true);

    color.setColorFromPixel(240, 240, 238);
    assert.equal(matches(228, 230, 235), true, 'white has no hue to match');
    assert.equal(matches(190, 40, 45), false);
    assert.equal(matches(40, 40, 42), false);
  } finally {
    restoreDocument();
  }
}

async function checkCameraRecoversAfterBackground() {
  const makeStream = () => {
    const track = {
      readyState: 'live',
      listeners: {},
      addEventListener(type, listener) {
        this.listeners[type] = listener;
      },
      getSettings: () => ({}),
      stop() {
        this.readyState = 'ended';
      },
    };
    return {
      track,
      getTracks: () => [track],
      getVideoTracks: () => [track],
    };
  };
  const streams = [];
  const restoreNavigator = mockGlobal('navigator', {
    userAgent: '',
    mediaDevices: {
      getUserMedia: async () => {
        streams.push(makeStream());
        return streams.at(-1);
      },
    },
  });
  try {
    const manager = new CameraManager();
    let lost = 0;
    let plays = 0;
    manager.onLost = () => (lost += 1);
    const video = {
      paused: false,
      srcObject: null,
      async play() {
        plays += 1;
        this.paused = false;
      },
    };
    await manager.start(video);
    video.paused = true;
    assert.equal(manager.resume(), true, 'a paused camera only has to play');
    assert.equal(plays, 2);
    streams[0].track.readyState = 'ended';
    streams[0].track.listeners.ended();
    assert.equal(lost, 1);
    assert.equal(manager.resume(), false, 'a closed camera has to reopen');
    await manager.start(video);
    streams[0].track.listeners.ended();
    assert.equal(lost, 1, 'an older camera ending changes nothing');
  } finally {
    restoreNavigator();
  }
}

async function checkPreviewSurvivesMissingFrameCallbacks() {
  let animationFrames = 0;
  const timers = [];
  const restore = [
    mockGlobal('requestAnimationFrame', () => (animationFrames += 1)),
    mockGlobal('cancelAnimationFrame', () => {}),
    mockGlobal('setTimeout', (callback) => timers.push(callback)),
    mockGlobal('clearTimeout', () => {}),
  ];
  try {
    const renderer = new PreviewRenderer({
      isPageVisible: true,
      sourceMode: 'camera',
      editor: null,
      videoEl: {
        paused: false,
        readyState: 4,
        requestVideoFrameCallback: () => 7,
        cancelVideoFrameCallback() {},
      },
    });
    renderer.scheduleRenderLoop();
    assert.equal(animationFrames, 0);
    timers.at(-1)();
    assert.equal(animationFrames, 1, 'the picture must not stay frozen');
  } finally {
    for (const restoreGlobal of restore.reverse()) restoreGlobal();
  }
}

checkPreviewMirrorOnlyFlipsThePreview();
checkCameraFramesAreNeverAutoRotated();
checkFaceBoxFollowsCroppedPreview();
await checkFaceMeshPoolReusesAndCloses();
checkAdaptiveInferenceInterval();
checkFaceMeshWarmupOnlyOnUnmeteredLinks();
await checkFaceMeshDownloadReportsProgressAndFailsLoudly();
await checkBlinksInAnyOrientationAndEyeShape();
await checkFaceBoxFollowsMovement();
await checkFaceAnalyzerPaceAndFailure();
await checkFaceTakesOverTheBlinkMesh();
checkColorWindow();
await checkCameraRecoversAfterBackground();
await checkPreviewSurvivesMissingFrameCallbacks();
console.log('Unit check passed.');
