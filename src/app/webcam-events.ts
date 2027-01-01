import type { ColorPicker } from '../presentation/color-pick.ts';
import type { Detectors } from '../media/detectors.ts';
import type { WebcamDom } from '../presentation/dom.ts';
import type { PreviewRenderer } from '../presentation/preview-renderer.ts';
import type { VideoEditorSession } from './video-editor/session.ts';
import type { WebcamCamera } from './webcam-camera.ts';
import type { WebcamCapture } from './webcam-capture.ts';
import type { WebcamPreferences } from './webcam-preferences.ts';

interface WebcamEventHost {
  dom: WebcamDom;
  isPageVisible: boolean;
  isRunning: boolean;
  camera: WebcamCamera;
  capture: WebcamCapture;
  colorPicker: ColorPicker;
  detectors: Detectors;
  editor: VideoEditorSession | null;
  preferences: WebcamPreferences;
  renderer: PreviewRenderer;
}

export function bindWebcamEvents(host: WebcamEventHost) {
  const controller = new AbortController();
  const { signal } = controller;
  const { camera, capture, colorPicker, detectors, preferences, renderer } =
    host;
  host.dom.canvas.addEventListener(
    'click',
    (event) => colorPicker.sample(event),
    { signal },
  );
  window.addEventListener(
    'keydown',
    (event) => capture.onGlobalKeyDown(event),
    { signal },
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      host.isPageVisible = document.visibilityState !== 'hidden';
      if (host.editor?.exportSession.active || !host.isRunning) return;
      if (!host.isPageVisible) {
        renderer.cancelRenderLoop();
        return;
      }
      if (!renderer.hasPendingFrame) {
        renderer.resetCadence();
        renderer.scheduleRenderLoop();
      }
      void camera.recover();
    },
    { signal },
  );
  window.addEventListener(
    'resize',
    () => {
      preferences.syncMobileViewportState();
      renderer.requestPreviewRefresh(true);
    },
    { signal },
  );
  const dispose = () => {
    if (signal.aborted) return;
    controller.abort();
    colorPicker.cancel();
    renderer.dispose();
    capture.dispose();
    detectors.dispose();
    camera.stop();
    host.editor?.dispose();
  };
  window.addEventListener('beforeunload', dispose, { signal });
  return { signal, dispose };
}
