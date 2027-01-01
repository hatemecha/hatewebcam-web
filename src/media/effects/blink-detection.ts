import type { RenderProfile } from '../render-engine.ts';
import type { FaceLandmark } from '../../workers/face-mesh-protocol.ts';
import { FaceAnalyzer } from './face-analyzer.ts';
import type { FaceDetection } from './face-detection.ts';

type LandmarkSource = Pick<
  FaceDetection,
  'getPrimaryFaceLandmarks' | 'frameAspect' | 'initError'
>;
type BlinkCallback = (eye: 'left' | 'right' | 'both' | 'none') => void;

/** Eye opening the sensitivity setting is expressed against. */
const NOMINAL_OPEN_EYE = 0.3;
const OPEN_EYE_RANGE = [0.16, 0.45] as const;
/** An eye reopens a bit above the closing point, so it cannot flicker. */
const REOPEN_RATIO = 1.12;
/** A blink is over long before this; later the reference is what is wrong. */
const LONG_CLOSED_MS = 1000;
/** Without landmarks for this long the face is gone, not between results. */
const LOST_FACE_MS = 1500;

interface EyeState {
  /** Smoothed opening, null before the first measurement. */
  ear: number | null;
  /** What this eye measures while open. People differ a lot. */
  open: number;
  closed: boolean;
  closedFrames: number;
  closedSince: number;
}

const newEye = (): EyeState => ({
  ear: null,
  open: NOMINAL_OPEN_EYE,
  closed: false,
  closedFrames: 0,
  closedSince: 0,
});

function faceSize(landmarks: readonly FaceLandmark[]) {
  // Cheek to cheek and forehead to chin.
  const [left, right, top, bottom] = [234, 454, 10, 152].map(
    (index) => landmarks[index],
  );
  if (!left || !right || !top || !bottom) return 0;
  return (
    Math.hypot(right.x - left.x, right.y - left.y) +
    Math.hypot(bottom.x - top.x, bottom.y - top.y)
  );
}

/**
 * BlinkDetection — MediaPipe Face Mesh blink detection
 * Port of the Python BlinkDetection effect
 */
export class BlinkDetection {
  /** Own mesh, only while there is no face detector to share. */
  private analyzer: FaceAnalyzer | null = null;
  landmarkSource: LandmarkSource | null;
  /** Called when a detector that was working cannot continue. */
  onFailure: ((error: unknown) => void) | null = null;

  // EAR landmark indices (same as Python version)
  LEFT_EYE_EAR = [33, 133, 159, 145];
  RIGHT_EYE_EAR = [362, 263, 386, 374];

  // State
  eyeArThreshold = 0.22;
  leftBlinkDetected = false;
  rightBlinkDetected = false;
  showDebug = true;
  feedbackColor = '#ff2222';
  processIntervalMs = 30;
  minClosedFrames = 1;
  _earSmoothing = 0.35;

  // Callback
  blinkCallback: BlinkCallback | null = null;

  // Latest landmarks for overlay drawing
  _latestLandmarks: FaceLandmark[] | null = null;
  _lastLandmarksTs = 0;
  _left = newEye();
  _right = newEye();
  _lastBlinkTs = 0;

  constructor(options: { landmarkSource?: LandmarkSource | null } = {}) {
    this.landmarkSource = options.landmarkSource || null;

    if (!this.landmarkSource) this._startAnalyzer();
  }

  get initPromise(): Promise<void> | null {
    return this.analyzer?.started ?? null;
  }

  get initError(): unknown {
    return this.analyzer ? this.analyzer.error : this.landmarkSource?.initError;
  }

  getName() {
    return 'Detección de Pestañeos';
  }

  dispose() {
    this.onFailure = null;
    this.releaseMesh();
    this.landmarkSource = null;
    this.blinkCallback = null;
    this.reset();
  }

  getDetectionSummary(): {
    status: 'error' | 'detected' | 'active';
    detected: boolean;
  } {
    if (this.initError) return { status: 'error', detected: false };
    const detected = performance.now() - this._lastBlinkTs < 900;
    return { status: detected ? 'detected' : 'active', detected };
  }

  private _startAnalyzer() {
    this.analyzer = new FaceAnalyzer(
      ({ faces, aspect }) => {
        const closest = faces.reduce<FaceLandmark[] | null>(
          (best, face) =>
            !best || faceSize(face) > faceSize(best) ? face : best,
          null,
        );
        this._onLandmarks(closest, aspect);
      },
      (error) => this.onFailure?.(error),
    );
  }

  /** Give the mesh back, so a face detector can take it over as is. */
  releaseMesh() {
    this.analyzer?.dispose();
    this.analyzer = null;
  }

  _onLandmarks(landmarks: FaceLandmark[] | null, aspect: number) {
    const now = performance.now();
    if (!landmarks) {
      this._latestLandmarks = null;
      this.leftBlinkDetected = false;
      this.rightBlinkDetected = false;
      this._left.closed = this._right.closed = false;
      this._left.closedFrames = this._right.closedFrames = 0;
      this.blinkCallback?.('none');
      return;
    }

    this._latestLandmarks = landmarks;
    this._lastLandmarksTs = now;
    this.leftBlinkDetected = this._updateEye(
      this._left,
      this._calculateEar(this.LEFT_EYE_EAR, landmarks, aspect),
      now,
    );
    this.rightBlinkDetected = this._updateEye(
      this._right,
      this._calculateEar(this.RIGHT_EYE_EAR, landmarks, aspect),
      now,
    );
    if (this.leftBlinkDetected || this.rightBlinkDetected)
      this._lastBlinkTs = now;

    this.blinkCallback?.(
      this.leftBlinkDetected
        ? this.rightBlinkDetected
          ? 'both'
          : 'left'
        : this.rightBlinkDetected
          ? 'right'
          : 'none',
    );
  }

  /** Smooths the opening and compares it with this eye's own open size. */
  _updateEye(eye: EyeState, ear: number, now: number): boolean {
    const [low, high] = OPEN_EYE_RANGE;
    const fit = (value: number) => Math.min(high, Math.max(low, value));
    const keep = eye.ear === null ? 0 : this._earSmoothing;
    // Start from the eye as it is: a narrow one must not open with a blink.
    if (eye.ear === null) eye.open = Math.min(eye.open, fit(ear));
    eye.ear = (eye.ear ?? 0) * keep + ear * (1 - keep);

    const closeAt = eye.open * (this.eyeArThreshold / NOMINAL_OPEN_EYE);
    const closed = eye.ear < (eye.closed ? closeAt * REOPEN_RATIO : closeAt);
    if (closed && !eye.closed) eye.closedSince = now;
    eye.closed = closed;
    eye.closedFrames = closed ? eye.closedFrames + 1 : 0;

    // Learn the open size: quickly upwards, slowly downwards, and not from a
    // blink. An eye "closed" for long is a narrow one measured too strictly.
    let rate = eye.ear > eye.open ? 0.2 : 0.03;
    if (closed) rate = now - eye.closedSince > LONG_CLOSED_MS ? 0.05 : 0;
    eye.open = fit(eye.open + (eye.ear - eye.open) * rate);
    return eye.closedFrames >= this.minClosedFrames;
  }

  /**
   * Eye opening: lid distance over corner distance. Landmarks are normalized
   * per axis, so x (and z, which shares its scale) has to be brought to the
   * scale of y; otherwise a portrait frame halves the result.
   */
  _calculateEar(
    eyeIndices: readonly number[],
    landmarks: readonly FaceLandmark[],
    aspect = 1,
  ) {
    const [inner, outer, top, bottom] = eyeIndices.map((i) => landmarks[i]);
    if (!inner || !outer || !top || !bottom) return 1.0;
    const distance = (a: FaceLandmark, b: FaceLandmark) =>
      Math.hypot(
        (a.x - b.x) * aspect,
        a.y - b.y,
        ((a.z ?? 0) - (b.z ?? 0)) * aspect,
      );
    const width = distance(inner, outer);
    return width === 0 ? 0 : distance(top, bottom) / width;
  }

  setLandmarkSource(source: LandmarkSource | null) {
    this.landmarkSource = source || null;
    if (this.landmarkSource) this.releaseMesh();
    else if (!this.analyzer) this._startAnalyzer();
  }

  /** Analyze this exact frame (export). */
  async analyze(
    video: HTMLVideoElement,
    renderProfile: Partial<RenderProfile> | null,
  ) {
    if (this.landmarkSource) this._readSharedLandmarks();
    else await this.analyzer?.analyze(video, renderProfile);
  }

  _readSharedLandmarks() {
    const landmarks = this.landmarkSource?.getPrimaryFaceLandmarks() ?? null;
    if (landmarks) {
      // Each result counts once, however often the preview draws it.
      if (landmarks !== this._latestLandmarks)
        this._onLandmarks(landmarks, this.landmarkSource?.frameAspect ?? 1);
    } else if (
      this._latestLandmarks &&
      performance.now() - this._lastLandmarksTs > LOST_FACE_MS
    ) {
      this._onLandmarks(null, 1);
    }
  }

  /** Nothing to draw here: results reach the color detector's connections. */
  processFrame(
    _ctx: CanvasRenderingContext2D,
    _canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    renderProfile: Partial<RenderProfile> | null = null,
  ) {
    if (renderProfile?.quality === 'best') return;
    if (this.landmarkSource) this._readSharedLandmarks();
    else
      this.analyzer?.offer(
        video,
        renderProfile?.detectorIntervalMs ?? this.processIntervalMs,
        renderProfile,
      );
  }

  setBlinkCallback(callback: BlinkCallback | null) {
    this.blinkCallback = callback;
  }

  setFeedbackColor(hexColor: string) {
    this.feedbackColor = hexColor;
  }

  getConfig() {
    return {
      eyeArThreshold: this.eyeArThreshold,
      showDebug: this.showDebug,
      processIntervalMs: this.processIntervalMs,
      minClosedFrames: this.minClosedFrames,
      earSmoothing: this._earSmoothing,
    };
  }

  setConfig(config: Partial<BlinkDetectionConfig>) {
    if (config.eyeArThreshold != null)
      this.eyeArThreshold = config.eyeArThreshold;
    if (config.showDebug != null) this.showDebug = config.showDebug;
    if (config.processIntervalMs != null) {
      this.processIntervalMs = Math.max(
        16,
        Math.min(120, Math.round(config.processIntervalMs)),
      );
    }
    if (config.minClosedFrames != null) {
      this.minClosedFrames = Math.max(
        1,
        Math.min(5, Math.round(config.minClosedFrames)),
      );
    }
    if (config.earSmoothing != null) {
      this._earSmoothing = Math.max(
        0,
        Math.min(0.95, Number(config.earSmoothing)),
      );
    }
  }

  reset() {
    this.leftBlinkDetected = false;
    this.rightBlinkDetected = false;
    this._latestLandmarks = null;
    this._left = newEye();
    this._right = newEye();
    this._lastBlinkTs = 0;
  }
}

export type BlinkDetectionConfig = ReturnType<BlinkDetection['getConfig']>;
