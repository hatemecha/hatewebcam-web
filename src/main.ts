import { flushSync, mount, unmount } from 'svelte';
import App from './App.svelte';
import BootError from './lib/shell/BootError.svelte';
import type { AppAdapters } from './lib/app-adapters';
import { WebcamApplication } from './app/application.ts';
import {
  getLocale,
  initializeI18n,
  setLocale,
  subscribeLocale,
} from './lib/i18n/locale-state.ts';
import { updateShellState } from './lib/shell/shell-bridge.ts';

initializeI18n();
let app: WebcamApplication;
let appReady = false;
const pendingActions: (() => void)[] = [];

/**
 * Run a controller action now, or as soon as startup finishes. Interactions
 * that land while settings load must not be silently discarded.
 */
function whenAppReady(action: () => void) {
  if (appReady) {
    action();
    return;
  }
  pendingActions.push(action);
}

function markAppReady() {
  appReady = true;
  for (const action of pendingActions.splice(0)) action();
}

let disposeRoot: (() => Promise<void>) | undefined;
let disposeApplication: (() => void) | undefined;

function disposeMountedRoot() {
  const dispose = disposeRoot;
  disposeRoot = undefined;
  return dispose?.();
}

try {
  const projects: AppAdapters['projects'] = {
    loadVideo: (file) => whenAppReady(() => void app.importVideoFile(file)),
    loadProject: (file) =>
      whenAppReady(() => void app.importEditorProjectFile(file)),
    saveProject: () => whenAppReady(() => app.editor?.projects.save()),
    startExport: () =>
      whenAppReady(() => void app.editor?.exporter.startVideoExport()),
    setExportSetting: (setting, value) =>
      whenAppReady(() => app.preferences.setExportSetting(setting, value)),
  };

  const placeholder: AppAdapters['placeholder'] = {
    startCamera: () => whenAppReady(() => void app.camera.toggleCamera(true)),
    chooseVideo: () =>
      document.querySelector<HTMLInputElement>('#videoFileInput')?.click(),
  };

  const capture: AppAdapters['capture'] = {
    takePhoto: () => {
      whenAppReady(() => app.capture.requestPhotoCapture());
    },
    toggleRecording: () => {
      whenAppReady(() => app.capture.toggleRecording());
    },
    setCaptureTimer: (seconds) => {
      whenAppReady(() => app.preferences.setCaptureTimerSeconds(seconds));
    },
  };

  const shell: AppAdapters['shell'] = {
    setSourceMode: (mode) => {
      whenAppReady(() => app.setSourceMode(mode));
    },
    startVideoExport: () => {
      whenAppReady(() => void app.editor?.exporter.startVideoExport());
    },
    setLocale: (locale) => {
      setLocale(locale);
      updateShellState({ locale });
    },
  };

  const camera: AppAdapters['camera'] = {
    toggleCamera: () => {
      whenAppReady(() => void app.camera.toggleCamera());
    },
    selectCamera: (deviceId) => {
      whenAppReady(() => void app.camera.selectCamera(deviceId));
    },
    setPerformanceMode: (mode) => {
      whenAppReady(() => {
        void app.camera.applyPerformanceMode(mode, {
          restartCamera: true,
          notify: true,
        });
      });
    },
    toggleMirror: () => {
      whenAppReady(() => app.preferences.toggleMirrorQuick());
    },
  };

  const effects: AppAdapters['effects'] = {
    toggleDetector: (type, checked) => {
      whenAppReady(() => {
        app.handleDetectorToggle(type, checked);
      });
    },
    setBlobColor: (color) => {
      whenAppReady(() => app.preferences.setQuickBlobColor(color));
    },
    setFaceColor: (color) => {
      whenAppReady(() => app.preferences.setQuickFaceColor(color));
    },
    setFaceLabel: (value) => {
      whenAppReady(() => app.preferences.setQuickFaceLabel(value));
    },
    commitFaceLabel: (value) => {
      whenAppReady(() => app.preferences.commitQuickFaceLabel(value));
    },
    setFaceLabelMode: (value) => {
      whenAppReady(() => app.preferences.setQuickFaceLabelMode(value));
    },
    setFaceVisual: (kind, checked) => {
      whenAppReady(() => app.preferences.setFaceVisualChecked(kind, checked));
    },
    pickColor: (target) => {
      whenAppReady(() => app.colorPicker.start(target));
    },
    setDetectorOptions: (...update) =>
      whenAppReady(() => app.preferences.setDetectorOptions(...update)),
    setTargetColor: (color) =>
      whenAppReady(() => app.preferences.setTargetColor(color)),
    toggleAdvanced: () => {
      whenAppReady(() => app.preferences.toggleAdvancedOptions());
    },
    setImageNumber: (key, value) => {
      whenAppReady(() => app.preferences.setPanelImageNumber(key, value));
    },
    setBlackAndWhite: (checked) => {
      whenAppReady(() => app.preferences.setPanelBlackAndWhite(checked));
    },
    setVideoFormat: (format) => {
      whenAppReady(() => app.preferences.setPanelVideoFormat(format));
    },
    setQualityEnhancer: (checked) => {
      whenAppReady(() => app.preferences.setPanelQualityEnhancer(checked));
    },
    setShutterSound: (checked) => {
      whenAppReady(() => app.preferences.setPanelShutterSound(checked));
    },
    setFlipH: (flipH) => whenAppReady(() => app.camera.setTransform({ flipH })),
    setFlipV: (flipV) => whenAppReady(() => app.camera.setTransform({ flipV })),
    setRotation: (rotation) =>
      whenAppReady(() => app.camera.setTransform({ rotation })),
    applyPreset: (name) => {
      whenAppReady(() => app.preferences.applyImagePreset(name));
    },
    resetImage: () => {
      whenAppReady(() => app.preferences.resetImageAdjustments());
    },
    saveProfile: () => {
      whenAppReady(() => app.profiles.saveCurrent());
    },
    deleteProfile: () => {
      whenAppReady(() => app.profiles.deleteSelected());
    },
    deleteAllProfiles: () => {
      whenAppReady(() => app.profiles.deleteAll());
    },
    selectProfile: (name) => {
      whenAppReady(() => void app.profiles.select(name));
    },
    resetWebcam: () => {
      whenAppReady(() => void app.preferences.resetWebcamConfiguration());
    },
    openAdjustContext: (context) => {
      whenAppReady(() =>
        app.editor?.workspace.openAdjustmentsForContext(context),
      );
    },
  };

  const mobile: AppAdapters['mobile'] = {
    toggleEffects: () => {
      whenAppReady(() =>
        app.preferences.setMobileFxPanelVisible(
          !app.preferences.isMobileFxPanelVisible(),
        ),
      );
    },
    closeEffects: () => {
      whenAppReady(() => app.preferences.setMobileFxPanelVisible(false));
    },
    toggleMirror: () => {
      whenAppReady(() => app.preferences.toggleMirrorPreview());
    },
    switchCamera: () => {
      whenAppReady(() => void app.camera.switchFacing());
    },
    setImageNumber: (key, value) => {
      whenAppReady(() => app.preferences.setPanelImageNumber(key, value));
    },
    resetImage: () => {
      whenAppReady(() => app.preferences.resetImageAdjustments());
    },
    setShutterSound: (checked) => {
      whenAppReady(() => app.preferences.setPanelShutterSound(checked));
    },
    takePhoto: () => {
      whenAppReady(() => {
        app.preferences.setMobileFxPanelVisible(false);
        app.capture.requestPhotoCapture();
      });
    },
    toggleRecording: () => {
      whenAppReady(() => {
        app.preferences.setMobileFxPanelVisible(false);
        app.capture.toggleRecording();
      });
    },
    toggleDetector: (type, checked) => {
      whenAppReady(() => {
        app.handleDetectorToggle(type, checked);
      });
    },
    pickColor: () => {
      whenAppReady(() => {
        app.colorPicker.start();
        app.preferences.setMobileFxPanelVisible(false);
      });
    },
    setTargetColor: (color) => {
      whenAppReady(() => {
        app.colorPicker.cancel();
        app.preferences.setTargetColor(color);
      });
    },
    setBlobColor: (color) => {
      whenAppReady(() => app.preferences.setQuickBlobColor(color));
    },
    setFaceColor: (color) => {
      whenAppReady(() => app.preferences.setQuickFaceColor(color));
    },
    setFaceVisual: (kind, checked) => {
      whenAppReady(() => app.preferences.setFaceVisualChecked(kind, checked));
    },
    setFaceLabel: (value) => {
      whenAppReady(() => app.preferences.setQuickFaceLabel(value));
    },
    commitFaceLabel: (value) => {
      whenAppReady(() => app.preferences.commitQuickFaceLabel(value));
    },
    setFaceLabelMode: (value) => {
      whenAppReady(() => app.preferences.setQuickFaceLabelMode(value));
    },
    applyPreset: (name) => {
      whenAppReady(() => app.preferences.applyImagePreset(name));
    },
    setCaptureTimer: (seconds) => {
      whenAppReady(() => app.preferences.setCaptureTimerSeconds(seconds));
    },
  };

  const captureModal: AppAdapters['captureModal'] = {
    download: () => {
      whenAppReady(() => app.capture.downloadPendingCapture());
    },
    discard: () => {
      whenAppReady(() => app.capture.closeCapturePreview(true));
    },
    setEnhancer: (enabled) => {
      whenAppReady(() => app.capture.onPreviewPhotoEnhancerToggle(enabled));
    },
    setEnhancerStrength: (strength) => {
      whenAppReady(() =>
        app.capture.onPreviewPhotoEnhancerStrengthInput(strength),
      );
    },
  };

  const exportModal: AppAdapters['exportModal'] = {
    cancel: () => {
      whenAppReady(() => void app.editor?.exporter.cancelVideoExport());
    },
    close: () => {
      whenAppReady(() => app.editor?.exporter.closeVideoExportModal());
    },
  };
  updateShellState({
    mode: 'camera',
    exportEnabled: false,
    locale: getLocale(),
  });
  const root = mount(App, {
    target: document.body,
    props: {
      adapters: {
        projects,
        placeholder,
        capture,
        shell,
        camera,
        effects,
        mobile,
        captureModal,
        exportModal,
      },
    },
  });
  disposeRoot = () => unmount(root);
  flushSync();
  app = new WebcamApplication();
  const lifecycle = await app.start();
  disposeApplication = lifecycle.dispose;
  const cleanup: { unsubscribeLocale?: () => void } = {};
  lifecycle.signal.addEventListener(
    'abort',
    () => {
      appReady = false;
      pendingActions.length = 0;
      cleanup.unsubscribeLocale?.();
      queueMicrotask(() => void disposeMountedRoot());
    },
    { once: true },
  );
  lifecycle.signal.throwIfAborted();
  markAppReady();
  const refreshLocalizedUi = () => {
    if (lifecycle.signal.aborted) return;
    app.detectors.updateInfo(true);
    app.editor?.exporter.updateVideoEditorUI();
    app.editor?.workspace.refreshLocale();
    app.preferences.publishWebcamPanel();
    app.capture.updateCaptureButtons();
    app.capture.publishCapturePreview();
    app.capture.publishCaptureChrome();
    updateShellState({ locale: getLocale() });
  };
  cleanup.unsubscribeLocale = subscribeLocale(() => {
    refreshLocalizedUi();
    requestAnimationFrame(refreshLocalizedUi);
  });
} catch (err) {
  console.error(err);
  disposeApplication?.();
  appReady = false;
  pendingActions.length = 0;
  await disposeMountedRoot();
  mount(BootError, { target: document.body });
}
