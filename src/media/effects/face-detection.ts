import type { RenderProfile } from '../render-engine.ts';
import {
  faceFlagsFromVisualMode,
  faceVisualModeFromFlags,
  normalizeFaceLabel,
  normalizeFaceLabelMode,
} from '../../domain/webcam-settings.ts';
import type { FaceLandmark } from '../../workers/face-mesh-protocol.ts';
import {
  mapNormToCanvas,
  type VideoDrawMetrics,
} from '../subject/subject-frame-map.ts';
import { FaceAnalyzer, type AnalyzedFrame } from './face-analyzer.ts';

type FaceMeasurement = ReturnType<FaceDetection['_measureFace']>;
type FaceRect = NonNullable<ReturnType<FaceDetection['_getFaceRect']>>;

interface TrackedFace extends FaceMeasurement {
  id: number;
  lastSeenTs: number;
  missedFrames: number;
  /** Measured center, before smoothing, and when its frame was taken. */
  rawX: number;
  rawY: number;
  capturedTs: number;
  /** Normalized units per millisecond. */
  velocityX: number;
  velocityY: number;
}

/** Movement below this share of the face size is jitter, not motion. */
const STILL_RATIO = 0.015;
/** Movement of this share of the face size drops the smoothing entirely. */
const FAST_RATIO = 0.14;
/** Never guess further ahead than this. */
const MAX_LEAD_MS = 120;

type DetectorRenderProfile = Partial<RenderProfile> & { overlayOnly?: boolean };

/**
 * FaceDetection — MediaPipe Face Mesh-based face detection
 * Draws bounding boxes around detected faces, accounting for canvas transforms
 */
export class FaceDetection {
  private readonly analyzer = new FaceAnalyzer(
    (result) => this._onResults(result),
    (error) => this.onFailure?.(error),
  );
  /** Called when a detector that was working cannot continue. */
  onFailure: ((error: unknown) => void) | null = null;
  /** Width / height of the analyzed frame. */
  frameAspect = 1;

  // Visualization
  boxColor = '#ff2222';
  boxThickness = 2;
  labelText = '';
  labelMode: 'none' | 'text' | 'coords' = 'none';
  labelSize = 12;
  showLandmarks = false;
  maxFaces = 2;
  processIntervalMs = 30;
  boxSmoothing = 0.5;
  showBox = true;
  showBlur = false;
  pixelationCellSize = 14;
  censorPaddingPercent = 18;
  detectionHoldMs = 280;
  matchDistanceMultiplier = 1.9;
  sameFaceOverlapRatio = 0.62;
  sameFaceCenterRatio = 0.38;

  // Transform awareness, set by the renderer for every frame. With draw
  // metrics the box follows a cropped (cover) or letterboxed frame; the flags
  // alone assume the frame fills the canvas.
  flipH = false;
  flipV = false;
  rotationDeg = 0;
  frameMetrics: VideoDrawMetrics | null = null;

  // Latest results
  _faces: TrackedFace[] = [];
  _nextFaceId = 1;
  _pixelCanvas = document.createElement('canvas');
  // Only drawn to and from, never read: it has to stay on the GPU, or every
  // blurred frame waits for a copy.
  _pixelCtx = this._pixelCanvas.getContext('2d');

  /** Settles once faces can be analyzed (or the model failed to start). */
  get initPromise(): Promise<void> {
    return this.analyzer.started;
  }

  get initError(): unknown {
    return this.analyzer.error;
  }

  getName() {
    return 'Detector de Caras';
  }

  dispose() {
    this.onFailure = null;
    this._faces = [];
    this.analyzer.dispose();
  }

  /**
   * How long a face survives without being seen. On a slow device one missed
   * result already takes longer than the configured hold.
   */
  _holdMs() {
    return Math.max(this.detectionHoldMs, this.analyzer.resultIntervalMs * 2.5);
  }

  getDetectionSummary(): {
    status: 'error' | 'detected' | 'searching';
    count: number;
  } {
    if (this.initError) return { status: 'error', count: 0 };
    const now = performance.now();
    const count = this._faces.filter(
      (face) => now - (face.lastSeenTs || 0) <= this._holdMs(),
    ).length;
    return { status: count > 0 ? 'detected' : 'searching', count };
  }

  /** Landmarks of the closest (largest) face seen recently. */
  getPrimaryFaceLandmarks(maxAgeMs = this._holdMs() * 2) {
    const now = performance.now();
    let primary: TrackedFace | null = null;
    for (const face of this._faces) {
      if (!face?.landmarks || now - (face.lastSeenTs || 0) > maxAgeMs) continue;
      if (!primary || this._getFaceArea(face) > this._getFaceArea(primary))
        primary = face;
    }
    return primary ? primary.landmarks : null;
  }

  /** Analyze this exact frame (export). Resolves with its faces in place. */
  analyze(video: HTMLVideoElement, profile: DetectorRenderProfile | null) {
    return this.analyzer.analyze(video, profile);
  }

  _onResults({ faces, aspect, capturedTs }: AnalyzedFrame) {
    this.frameAspect = aspect;
    const now = performance.now();
    const previousFaces = this._faces.slice();
    const reusedFaceIds = new Set<number>();
    const nextFaces: TrackedFace[] = [];

    for (const landmarks of faces) {
      const detectedFace = this._measureFace(landmarks);
      const prevFace = this._findMatchingFace(
        detectedFace,
        previousFaces,
        reusedFaceIds,
      );
      if (prevFace) reusedFaceIds.add(prevFace.id);
      nextFaces.push(
        this._stabilizeFace(detectedFace, prevFace, now, capturedTs),
      );
    }

    for (const prevFace of previousFaces) {
      if (reusedFaceIds.has(prevFace.id)) continue;
      if (now - (prevFace.lastSeenTs || 0) > this._holdMs()) continue;
      nextFaces.push({
        ...prevFace,
        velocityX: 0,
        velocityY: 0,
        missedFrames: (prevFace.missedFrames || 0) + 1,
      });
    }

    const dedupedFaces = this._dedupeFaces(nextFaces);

    dedupedFaces.sort((a, b) => {
      const aMissed = a.missedFrames || 0;
      const bMissed = b.missedFrames || 0;
      if (aMissed !== bMissed) return aMissed - bMissed;
      return (a.centerX || 0) - (b.centerX || 0);
    });

    this._faces = dedupedFaces.slice(0, this.maxFaces);
  }

  /**
   * Transform normalized coordinates accounting for flips + rotation.
   */
  _mapPoint(normX: number, normY: number) {
    const x = this.flipH ? 1 - normX : normX;
    const y = this.flipV ? 1 - normY : normY;
    const rot = ((this.rotationDeg % 360) + 360) % 360;

    if (rot === 90) {
      return { x: 1 - y, y: x };
    }
    if (rot === 180) {
      return { x: 1 - x, y: 1 - y };
    }
    if (rot === 270) {
      return { x: y, y: 1 - x };
    }
    return { x, y };
  }

  /** Canvas position of a normalized point, as the frame was drawn. */
  _toCanvas(normX: number, normY: number, width: number, height: number) {
    const metrics = this.frameMetrics;
    if (metrics?.canvasWidth === width && metrics.canvasHeight === height)
      return mapNormToCanvas(normX, normY, metrics);
    const point = this._mapPoint(normX, normY);
    return { x: point.x * width, y: point.y * height };
  }

  _applyVisualMode(value: unknown) {
    const { showBox, showBlur } = faceFlagsFromVisualMode(value);
    this.showBox = showBox;
    this.showBlur = showBlur;
    this._ensureVisualEnabled();
  }

  _getVisualMode() {
    return faceVisualModeFromFlags(this.showBox, this.showBlur);
  }

  _ensureVisualEnabled() {
    if (!this.showBox && !this.showBlur) {
      this.showBox = true;
    }
  }

  _isBoxVisualMode() {
    return this.showBox;
  }

  _isPixelVisualMode() {
    return this.showBlur;
  }

  _measureFace(landmarks: FaceLandmark[]) {
    let minX = 1,
      maxX = 0,
      minY = 1,
      maxY = 0;
    for (const lm of landmarks) {
      if (lm.x < minX) minX = lm.x;
      if (lm.x > maxX) maxX = lm.x;
      if (lm.y < minY) minY = lm.y;
      if (lm.y > maxY) maxY = lm.y;
    }

    const width = Math.max(0.0001, maxX - minX);
    const height = Math.max(0.0001, maxY - minY);
    return {
      minX,
      maxX,
      minY,
      maxY,
      width,
      height,
      centerX: minX + width / 2,
      centerY: minY + height / 2,
      landmarks,
    };
  }

  _findMatchingFace(
    face: FaceMeasurement,
    previousFaces: TrackedFace[],
    reusedFaceIds: Set<number>,
  ) {
    let bestFace: TrackedFace | null = null;
    let bestDistance = Infinity;

    for (const prevFace of previousFaces) {
      if (!prevFace || reusedFaceIds.has(prevFace.id)) continue;

      const dx = (face.centerX || 0) - (prevFace.centerX || 0);
      const dy = (face.centerY || 0) - (prevFace.centerY || 0);
      const distance = Math.hypot(dx, dy);
      const faceSize = Math.max(
        face.width || 0,
        face.height || 0,
        prevFace.width || 0,
        prevFace.height || 0,
      );
      const maxDistance = Math.max(
        0.06,
        faceSize * this.matchDistanceMultiplier,
      );
      if (distance > maxDistance || distance >= bestDistance) continue;

      bestDistance = distance;
      bestFace = prevFace;
    }

    return bestFace;
  }

  /**
   * Smooth the jitter of a still face, follow a moving one. A fixed smoothing
   * made the box trail behind whenever the head moved.
   */
  _stabilizeFace(
    face: FaceMeasurement,
    prevFace: TrackedFace | null,
    now: number,
    capturedTs = now,
  ): TrackedFace {
    const tracked = {
      id: prevFace ? prevFace.id : this._nextFaceId++,
      lastSeenTs: now,
      missedFrames: 0,
      rawX: face.centerX,
      rawY: face.centerY,
      capturedTs,
      velocityX: 0,
      velocityY: 0,
    };
    if (!prevFace) return { ...face, ...tracked };

    const size = Math.max(face.width, face.height);
    const motion =
      Math.max(
        Math.abs(face.minX - prevFace.minX),
        Math.abs(face.maxX - prevFace.maxX),
        Math.abs(face.minY - prevFace.minY),
        Math.abs(face.maxY - prevFace.maxY),
      ) / size;
    const keep = this.boxSmoothing * Math.max(0, 1 - motion / FAST_RATIO);
    const mix = (previous: number, next: number) =>
      previous * keep + next * (1 - keep);

    const elapsed = capturedTs - prevFace.capturedTs;
    if (elapsed > 0 && elapsed < 500) {
      const velocity = (previous: number, from: number, to: number) => {
        const delta = to - from;
        const moved = Math.sign(delta) * Math.max(0, Math.abs(delta) - still);
        return (previous + moved / elapsed) / 2;
      };
      const still = size * STILL_RATIO;
      tracked.velocityX = velocity(
        prevFace.velocityX,
        prevFace.rawX,
        face.centerX,
      );
      tracked.velocityY = velocity(
        prevFace.velocityY,
        prevFace.rawY,
        face.centerY,
      );
    }

    const minX = mix(prevFace.minX, face.minX);
    const maxX = mix(prevFace.maxX, face.maxX);
    const minY = mix(prevFace.minY, face.minY);
    const maxY = mix(prevFace.maxY, face.maxY);
    const width = Math.max(0.0001, maxX - minX);
    const height = Math.max(0.0001, maxY - minY);
    return {
      ...face,
      minX,
      maxX,
      minY,
      maxY,
      width,
      height,
      centerX: minX + width / 2,
      centerY: minY + height / 2,
      ...tracked,
    };
  }

  /**
   * Where the face is by now: results describe a frame from some tens of
   * milliseconds ago, and the preview draws several frames per result.
   */
  _leadFace(face: TrackedFace, now: number): FaceMeasurement {
    const lead = Math.max(0, Math.min(MAX_LEAD_MS, now - face.capturedTs));
    const dx = face.velocityX * lead;
    const dy = face.velocityY * lead;
    if (dx === 0 && dy === 0) return face;
    return {
      ...face,
      minX: face.minX + dx,
      maxX: face.maxX + dx,
      minY: face.minY + dy,
      maxY: face.maxY + dy,
    };
  }

  _getFaceArea(face: FaceMeasurement) {
    return Math.max(0, face.width || 0) * Math.max(0, face.height || 0);
  }

  _getFaceIntersection(faceA: FaceMeasurement, faceB: FaceMeasurement) {
    const minX = Math.max(faceA.minX || 0, faceB.minX || 0);
    const minY = Math.max(faceA.minY || 0, faceB.minY || 0);
    const maxX = Math.min(faceA.maxX || 0, faceB.maxX || 0);
    const maxY = Math.min(faceA.maxY || 0, faceB.maxY || 0);
    const width = Math.max(0, maxX - minX);
    const height = Math.max(0, maxY - minY);
    return width * height;
  }

  _isSameFaceCandidate(faceA: FaceMeasurement, faceB: FaceMeasurement) {
    const areaA = this._getFaceArea(faceA);
    const areaB = this._getFaceArea(faceB);
    if (areaA <= 0 || areaB <= 0) return false;

    const intersection = this._getFaceIntersection(faceA, faceB);
    if (intersection <= 0) return false;

    const smallerArea = Math.max(0.0001, Math.min(areaA, areaB));
    const overlapRatio = intersection / smallerArea;

    const dx = (faceA.centerX || 0) - (faceB.centerX || 0);
    const dy = (faceA.centerY || 0) - (faceB.centerY || 0);
    const centerDistance = Math.hypot(dx, dy);
    const maxSize = Math.max(
      faceA.width || 0,
      faceA.height || 0,
      faceB.width || 0,
      faceB.height || 0,
      0.0001,
    );
    const normalizedCenterDistance = centerDistance / maxSize;

    return (
      overlapRatio >= this.sameFaceOverlapRatio &&
      normalizedCenterDistance <= this.sameFaceCenterRatio
    );
  }

  _pickPreferredFace(faceA: TrackedFace, faceB: TrackedFace) {
    const missedA = faceA.missedFrames || 0;
    const missedB = faceB.missedFrames || 0;
    if (missedA !== missedB) return missedA < missedB ? faceA : faceB;

    const seenA = faceA.lastSeenTs || 0;
    const seenB = faceB.lastSeenTs || 0;
    if (seenA !== seenB) return seenA > seenB ? faceA : faceB;

    const areaA = this._getFaceArea(faceA);
    const areaB = this._getFaceArea(faceB);
    if (areaA !== areaB) return areaA >= areaB ? faceA : faceB;

    return (faceA.id || 0) <= (faceB.id || 0) ? faceA : faceB;
  }

  _dedupeFaces(faces: TrackedFace[]) {
    if (!Array.isArray(faces) || faces.length <= 1)
      return Array.isArray(faces) ? faces.slice() : [];

    const orderedFaces = faces.slice().sort((a, b) => {
      const preferred = this._pickPreferredFace(a, b);
      return preferred === a ? -1 : 1;
    });
    const uniqueFaces: TrackedFace[] = [];

    for (const face of orderedFaces) {
      const duplicateIndex = uniqueFaces.findIndex((candidate) =>
        this._isSameFaceCandidate(face, candidate),
      );
      if (duplicateIndex === -1) {
        uniqueFaces.push(face);
        continue;
      }

      uniqueFaces[duplicateIndex] = this._pickPreferredFace(
        uniqueFaces[duplicateIndex],
        face,
      );
    }

    return uniqueFaces;
  }

  _getFaceRect(
    face: FaceMeasurement,
    canvasWidth: number,
    canvasHeight: number,
    paddingPercent = this.censorPaddingPercent,
  ) {
    const { x: x1, y: y1 } = this._toCanvas(
      face.minX,
      face.minY,
      canvasWidth,
      canvasHeight,
    );
    const { x: x2, y: y2 } = this._toCanvas(
      face.maxX,
      face.maxY,
      canvasWidth,
      canvasHeight,
    );
    const faceWidth = Math.abs(x2 - x1);
    const faceHeight = Math.abs(y2 - y1);
    if (faceWidth < 2 || faceHeight < 2) return null;

    // Pad the whole face first and clip last: a face leaving the frame keeps
    // its real edges instead of sliding back in.
    const padRatio = Math.max(0, paddingPercent) / 100;
    const padX = Math.round(faceWidth * padRatio);
    const padY = Math.round(faceHeight * padRatio * 1.12);
    const left = Math.max(0, Math.min(x1, x2) - padX);
    const top = Math.max(0, Math.min(y1, y2) - padY);
    const right = Math.min(canvasWidth, Math.max(x1, x2) + padX);
    const bottom = Math.min(canvasHeight, Math.max(y1, y2) + padY);
    const width = right - left;
    const height = bottom - top;
    if (width < 2 || height < 2) return null;
    return { x: left, y: top, width, height };
  }

  _pixelateRegion(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    rect: FaceRect | null,
  ) {
    if (!this._pixelCtx || !rect) return;

    const { x, y, width, height } = rect;
    const cellSize = Math.max(4, Math.round(this.pixelationCellSize || 14));
    const sampleWidth = Math.max(1, Math.round(width / cellSize));
    const sampleHeight = Math.max(1, Math.round(height / cellSize));

    if (
      this._pixelCanvas.width !== sampleWidth ||
      this._pixelCanvas.height !== sampleHeight
    ) {
      this._pixelCanvas.width = sampleWidth;
      this._pixelCanvas.height = sampleHeight;
    } else {
      this._pixelCtx.clearRect(0, 0, sampleWidth, sampleHeight);
    }

    this._pixelCtx.imageSmoothingEnabled = true;
    this._pixelCtx.drawImage(
      canvas,
      x,
      y,
      width,
      height,
      0,
      0,
      sampleWidth,
      sampleHeight,
    );

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      this._pixelCanvas,
      0,
      0,
      sampleWidth,
      sampleHeight,
      x,
      y,
      width,
      height,
    );
    ctx.restore();
  }

  _drawFaceBox(ctx: CanvasRenderingContext2D, rect: FaceRect) {
    const { x, y, width, height } = rect;

    ctx.strokeStyle = this.boxColor;
    ctx.lineWidth = this.boxThickness;
    ctx.strokeRect(x, y, width, height);

    const label = this._labelFor(rect);
    if (!label) return;
    const labelSize = this._normalizeLabelSize(this.labelSize);
    const padX = Math.max(4, Math.round(labelSize * 0.42));
    const labelHeight = Math.max(14, Math.round(labelSize * 1.45));
    ctx.font = `600 ${labelSize}px "Cascadia Mono", "Segoe UI Mono", "SFMono-Regular", Menlo, Consolas, monospace`;
    ctx.textBaseline = 'middle';
    const tm = ctx.measureText(label);
    const labelW = tm.width + padX * 2;
    const labelY = Math.max(0, y - labelHeight - 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(x, labelY, labelW, labelHeight);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, x + padX, labelY + labelHeight / 2);
    ctx.textBaseline = 'alphabetic';
  }

  processFrame(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    renderProfile: DetectorRenderProfile | null = null,
  ) {
    // Export analyzes each frame before rendering it.
    const exact = renderProfile?.quality === 'best';
    if (!exact) {
      this.analyzer.offer(
        video,
        renderProfile?.detectorIntervalMs ?? this.processIntervalMs,
        renderProfile,
      );
    }

    const w = canvas.width;
    const h = canvas.height;
    const rectPadding = this._isPixelVisualMode()
      ? this.censorPaddingPercent
      : 8;

    const now = performance.now();
    for (const face of this._faces) {
      const rect = this._getFaceRect(
        exact ? face : this._leadFace(face, now),
        w,
        h,
        rectPadding,
      );
      if (!rect) continue;

      if (this._isPixelVisualMode() && !renderProfile?.overlayOnly) {
        this._pixelateRegion(ctx, canvas, rect);
      }

      if (this._isBoxVisualMode() || renderProfile?.overlayOnly) {
        this._drawFaceBox(ctx, rect);
      }

      // Optional landmarks
      if (this.showLandmarks && face.landmarks) {
        ctx.fillStyle = 'rgba(229,57,53,0.4)';
        for (const lm of face.landmarks) {
          const p = this._toCanvas(lm.x, lm.y, w, h);
          ctx.fillRect(Math.round(p.x), Math.round(p.y), 1, 1);
        }
      }
    }
  }

  getConfig() {
    return {
      boxColor: this.boxColor,
      boxThickness: this.boxThickness,
      labelText: this.labelText,
      labelMode: this.labelMode,
      labelSize: this.labelSize,
      showLandmarks: this.showLandmarks,
      maxFaces: this.maxFaces,
      processIntervalMs: this.processIntervalMs,
      boxSmoothing: this.boxSmoothing,
      rotationDeg: this.rotationDeg,
      showBox: this.showBox,
      showBlur: this.showBlur,
      visualMode: this._getVisualMode(),
      pixelationCellSize: this.pixelationCellSize,
      censorPaddingPercent: this.censorPaddingPercent,
      detectionHoldMs: this.detectionHoldMs,
      sameFaceOverlapRatio: this.sameFaceOverlapRatio,
      sameFaceCenterRatio: this.sameFaceCenterRatio,
    };
  }

  setConfig(config: Partial<FaceDetectionConfig>) {
    if (config.boxColor) this.boxColor = config.boxColor;
    if (config.boxThickness != null) this.boxThickness = config.boxThickness;
    if (config.labelText != null)
      this.labelText = this._normalizeLabel(config.labelText);
    if (config.labelMode != null)
      this.labelMode = normalizeFaceLabelMode(config.labelMode);
    if (config.labelSize != null)
      this.labelSize = this._normalizeLabelSize(config.labelSize);
    if (config.showLandmarks != null) this.showLandmarks = config.showLandmarks;
    if (config.maxFaces != null) {
      this.maxFaces = config.maxFaces;
      this.analyzer.setMaxFaces(this.maxFaces);
    }
    if (config.processIntervalMs != null) {
      this.processIntervalMs = Math.max(
        16,
        Math.min(120, Math.round(config.processIntervalMs)),
      );
    }
    if (config.boxSmoothing != null) {
      this.boxSmoothing = Math.max(
        0,
        Math.min(0.95, Number(config.boxSmoothing)),
      );
    }
    if (config.rotationDeg != null) this.rotationDeg = config.rotationDeg;
    if (config.showBox != null) this.showBox = !!config.showBox;
    if (config.showBlur != null) this.showBlur = !!config.showBlur;
    if (config.visualMode != null) this._applyVisualMode(config.visualMode);
    this._ensureVisualEnabled();
    if (config.pixelationCellSize != null) {
      this.pixelationCellSize = Math.max(
        4,
        Math.min(48, Math.round(config.pixelationCellSize)),
      );
    }
    if (config.censorPaddingPercent != null) {
      this.censorPaddingPercent = Math.max(
        0,
        Math.min(48, Math.round(config.censorPaddingPercent)),
      );
    }
    if (config.detectionHoldMs != null) {
      this.detectionHoldMs = Math.max(
        80,
        Math.min(600, Math.round(config.detectionHoldMs)),
      );
    }
    if (config.sameFaceOverlapRatio != null) {
      this.sameFaceOverlapRatio = Math.max(
        0.2,
        Math.min(0.95, Number(config.sameFaceOverlapRatio)),
      );
    }
    if (config.sameFaceCenterRatio != null) {
      this.sameFaceCenterRatio = Math.max(
        0.08,
        Math.min(0.9, Number(config.sameFaceCenterRatio)),
      );
    }
  }

  _normalizeLabel(value: unknown) {
    return normalizeFaceLabel(value);
  }

  /** Text drawn above a face box, or '' when the box should stay bare. */
  _labelFor(rect: FaceRect) {
    if (this.labelMode === 'text') return this._normalizeLabel(this.labelText);
    if (this.labelMode === 'coords')
      return `X:${Math.round(rect.x + rect.width / 2)} Y:${Math.round(rect.y + rect.height / 2)}`;
    return '';
  }

  _normalizeLabelSize(value: unknown) {
    const size = Math.round(Number(value) || 12);
    return Math.max(8, Math.min(32, size));
  }

  reset() {
    this._faces = [];
  }
}

export type FaceDetectionConfig = ReturnType<FaceDetection['getConfig']>;
