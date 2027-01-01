import { perfDev } from '../../app/perf-dev.ts';
import type { RenderProfile } from '../render-engine.ts';
import type {
  BlobDetectionMode,
  BlobWorkerRequest,
  BlobWorkerResponse,
  DetectedBlob,
} from '../../workers/blob-tracking-protocol.ts';

interface TrackedBlob extends DetectedBlob {
  lastSeen: number;
}

/** Below this saturation or brightness the hue of a pixel is noise. */
const NEUTRAL_LIMIT = 45;

/**
 * BlobTracking — Canvas-based HSV color detection
 * Optimized for lower CPU usage and more stable detections.
 */
export class BlobTracking {
  // HSV ranges
  hsvMin = [0, 50, 50];
  hsvMax = [180, 255, 255];

  // Area filters
  minArea = 100;
  maxArea = 100000;
  maxObjects = 10;

  // Morphology
  erodeIterations = 0;
  dilateIterations = 0;

  // Visualization
  boxColor = '#ff2222';
  boxThickness = 2;
  showCoordinates = true;
  showCentroid = false;
  labelSize = 12;

  // Detection mode
  detectionMode: BlobDetectionMode = 'manual'; // 'manual', 'lights', 'shadows'

  // Connection state (from blink detection)
  leftActive = false;
  rightActive = false;
  connectionColor = '#ff2222';
  connectionThickness = 1;

  // Centroids for connections
  centroids: { x: number; y: number }[] = [];

  // Tolerance for color picking
  _tolerance = 30;
  targetColor = '#00c853';

  // Process on a downscaled copy for better performance
  processScale = 0.45;
  processIntervalMs = 33;
  detectionHoldMs = 110;
  detectionSmoothing = 0.35;
  _trackedBlobs: TrackedBlob[] = [];
  _lastProcessTs = -Infinity;

  // Internal processing buffers
  _tempCanvas = document.createElement('canvas');
  _tempCtx = this._tempCanvas.getContext('2d', {
    willReadFrequently: true,
  });
  _workW = 0;
  _workH = 0;
  _mask = new Uint8Array(0);
  _morphBufferA = new Uint8Array(0);
  _morphBufferB = new Uint8Array(0);
  _visited = new Uint8Array(0);
  _queue = new Int32Array(0);
  _worker = this._createWorker();
  _workerBusy = false;
  _workerSeq = 0;
  _workerDispatchTs = 0;
  /** GPU-side copy of the frame, handed to the worker without reading it. */
  private _frameCtx: CanvasRenderingContext2D | null = null;
  private _sendsBitmaps =
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function';

  getName() {
    return 'Detector de Objetos';
  }

  dispose() {
    if (this._worker) {
      this._worker.onmessage = null;
      this._worker.onerror = null;
      this._worker.terminate();
      this._worker = null;
    }
    this._workerBusy = false;
  }

  getDetectionSummary(): { status: 'detected' | 'searching'; count: number } {
    const count = this._trackedBlobs.length;
    return { status: count > 0 ? 'detected' : 'searching', count };
  }

  triggerConnection(eye: string) {
    if (eye === 'left') {
      this.leftActive = true;
      this.rightActive = false;
    } else if (eye === 'right') {
      this.leftActive = false;
      this.rightActive = true;
    } else if (eye === 'both') {
      this.leftActive = true;
      this.rightActive = true;
    } else {
      this.leftActive = false;
      this.rightActive = false;
    }
  }

  /**
   * Convert RGB to HSV (H: 0-180, S: 0-255, V: 0-255) to match OpenCV convention
   */
  rgbToHsv(r: number, g: number, b: number) {
    r /= 255;
    g /= 255;
    b /= 255;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;

    let h = 0;
    let s = 0;
    const v = max;

    if (d !== 0) {
      s = d / max;
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 30;
      if (h < 0) h += 180;
    }

    return [Math.round(h), Math.round(s * 255), Math.round(v * 255)];
  }

  _ensureBuffers(w: number, h: number) {
    const size = w * h;
    if (this._mask.length !== size) {
      this._mask = new Uint8Array(size);
      this._morphBufferA = new Uint8Array(size);
      this._morphBufferB = new Uint8Array(size);
      this._visited = new Uint8Array(size);
      this._queue = new Int32Array(size);
    }

    if (this._workW !== w || this._workH !== h) {
      this._trackedBlobs.length = 0;
      this._workW = w;
      this._workH = h;
      this._tempCanvas.width = w;
      this._tempCanvas.height = h;
    }
  }

  _stabilizeBlobs(blobs: DetectedBlob[], now = performance.now()) {
    const usedPrevious = new Set();
    const next = blobs.map((blob) => {
      let bestIndex = -1;
      let bestDistance = Infinity;

      for (let i = 0; i < this._trackedBlobs.length; i++) {
        if (usedPrevious.has(i)) continue;
        const previous = this._trackedBlobs[i];
        const distance = Math.hypot(
          blob.cx - previous.cx,
          blob.cy - previous.cy,
        );
        const maxDistance =
          Math.max(
            12,
            blob.width,
            blob.height,
            previous.width,
            previous.height,
          ) * 1.5;
        if (distance <= maxDistance && distance < bestDistance) {
          bestIndex = i;
          bestDistance = distance;
        }
      }

      if (bestIndex < 0) return { ...blob, lastSeen: now };

      usedPrevious.add(bestIndex);
      const previous = this._trackedBlobs[bestIndex];
      // Smooth a still object, follow a moving one.
      const size = Math.max(blob.width, blob.height, 1);
      const keep =
        this.detectionSmoothing * Math.max(0, 1 - bestDistance / size);
      const smooth = (key: keyof DetectedBlob) =>
        previous[key] * keep + blob[key] * (1 - keep);
      return {
        ...blob,
        x: smooth('x'),
        y: smooth('y'),
        width: smooth('width'),
        height: smooth('height'),
        cx: smooth('cx'),
        cy: smooth('cy'),
        lastSeen: now,
      };
    });

    for (let i = 0; i < this._trackedBlobs.length; i++) {
      const previous = this._trackedBlobs[i];
      if (
        !usedPrevious.has(i) &&
        now - previous.lastSeen <= this.detectionHoldMs
      )
        next.push(previous);
    }

    this._trackedBlobs = next.slice(0, this.maxObjects);
    return this._trackedBlobs;
  }

  _createWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    try {
      const worker = new Worker(
        new URL('../../workers/blob-tracking-worker.ts', import.meta.url),
        { type: 'module' },
      );
      worker.onmessage = (event: MessageEvent<BlobWorkerResponse>) => {
        this._workerBusy = false;
        if (this._workerDispatchTs) {
          perfDev.record(
            'blobAnalysisLatencyMs',
            performance.now() - this._workerDispatchTs,
          );
          this._workerDispatchTs = 0;
        }
        if (event.data?.needsPixels) {
          this._sendsBitmaps = false;
          return;
        }
        if (event.data?.seq !== this._workerSeq) return;
        this._stabilizeBlobs(event.data.blobs || []);
      };
      worker.onerror = () => {
        this.dispose();
      };
      return worker;
    } catch {
      return null;
    }
  }

  /** Copy the frame on the GPU and let the worker read it. */
  private _postFrame(
    canvas: HTMLCanvasElement,
    sw: number,
    sh: number,
    scale: number,
  ): boolean {
    if (!this._sendsBitmaps || !this._worker || this._workerBusy) return false;
    this._frameCtx ??= document.createElement('canvas').getContext('2d');
    const ctx = this._frameCtx;
    if (!ctx) return false;
    if (ctx.canvas.width !== sw) ctx.canvas.width = sw;
    if (ctx.canvas.height !== sh) ctx.canvas.height = sh;
    ctx.drawImage(canvas, 0, 0, sw, sh);
    const worker = this._worker;
    this._workerBusy = true;
    createImageBitmap(ctx.canvas).then(
      (bitmap) => {
        this._workerBusy = false;
        if (this._worker !== worker) bitmap.close();
        else this._postWorkerAnalysis(bitmap, sw, sh, scale);
      },
      () => {
        this._workerBusy = false;
        this._sendsBitmaps = false;
      },
    );
    return true;
  }

  _postWorkerAnalysis(
    source: ImageData | ImageBitmap,
    sw: number,
    sh: number,
    scale: number,
  ) {
    if (!this._worker || this._workerBusy) return false;
    const pixels = 'data' in source ? source.data.buffer : source;
    this._workerBusy = true;
    this._workerSeq += 1;
    this._workerDispatchTs = perfDev.mark();
    perfDev.count('blobAnalyses');
    const areaScale = scale * scale;
    try {
      this._worker.postMessage(
        {
          seq: this._workerSeq,
          width: sw,
          height: sh,
          pixels,
          hsvMin: this.hsvMin,
          hsvMax: this.hsvMax,
          detectionMode: this.detectionMode,
          erodeIterations: this.erodeIterations,
          dilateIterations: this.dilateIterations,
          minAreaScaled: this.minArea * areaScale,
          maxAreaScaled: this.maxArea * areaScale,
          maxObjects: this.maxObjects,
        } satisfies BlobWorkerRequest,
        [pixels],
      );
      return true;
    } catch {
      this.dispose();
      return false;
    }
  }

  _analyzeImageData(
    imageData: ImageData,
    sw: number,
    sh: number,
    scale: number,
    now: number,
  ) {
    const data = imageData.data;
    const mask = this._mask;

    const hMin = this.hsvMin[0];
    const hMax = this.hsvMax[0];
    const sMin = this.hsvMin[1];
    const sMax = this.hsvMax[1];
    const vMin = this.hsvMin[2];
    const vMax = this.hsvMax[2];

    for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;

      const max = r > g ? (r > b ? r : b) : g > b ? g : b;
      const min = r < g ? (r < b ? r : b) : g < b ? g : b;
      const d = max - min;

      let hue = 0;
      let sat = 0;
      const val = Math.round(max * 255);

      if (d !== 0) {
        sat = Math.round((d / max) * 255);
        if (max === r) hue = ((g - b) / d) % 6;
        else if (max === g) hue = (b - r) / d + 2;
        else hue = (r - g) / d + 4;
        hue = Math.round(hue * 30);
        if (hue < 0) hue += 180;
      }

      let match;
      if (this.detectionMode === 'lights') {
        match = val >= 200 && sat <= 50;
      } else if (this.detectionMode === 'shadows') {
        match = val <= 60;
      } else {
        const hueOk =
          hMin <= hMax
            ? hue >= hMin && hue <= hMax
            : hue >= hMin || hue <= hMax;
        match =
          hueOk && sat >= sMin && sat <= sMax && val >= vMin && val <= vMax;
      }

      mask[p] = match ? 255 : 0;
    }

    let processedMask = mask;
    let outputMask = this._morphBufferA;
    if (this.erodeIterations > 0) {
      for (let i = 0; i < this.erodeIterations; i++) {
        this._erode(processedMask, outputMask, sw, sh);
        processedMask = outputMask;
        outputMask =
          outputMask === this._morphBufferA
            ? this._morphBufferB
            : this._morphBufferA;
      }
    }
    if (this.dilateIterations > 0) {
      for (let i = 0; i < this.dilateIterations; i++) {
        this._dilate(processedMask, outputMask, sw, sh);
        processedMask = outputMask;
        outputMask =
          outputMask === this._morphBufferA
            ? this._morphBufferB
            : this._morphBufferA;
      }
    }

    const areaScale = scale * scale;
    const minAreaScaled = this.minArea * areaScale;
    const maxAreaScaled = this.maxArea * areaScale;
    const blobs = this._findBlobs(processedMask, sw, sh);
    this._stabilizeBlobs(
      blobs
        .filter(
          (bObj) => bObj.area >= minAreaScaled && bObj.area <= maxAreaScaled,
        )
        .sort((a, bObj) => bObj.area - a.area)
        .slice(0, this.maxObjects),
      now,
    );
  }

  /**
   * Process frame — detect blobs and draw overlays
   */
  processFrame(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    _video: HTMLVideoElement,
    renderProfile: RenderProfile | null = null,
  ) {
    const w = canvas.width;
    const h = canvas.height;
    if (w === 0 || h === 0) return;

    const requestedScale = Math.max(0.1, Math.min(1, this.processScale || 1));
    // Preview quality must not change detection. processScale targets a canonical 640×360 frame.
    const targetPixels = 640 * 360 * requestedScale * requestedScale;
    const scale = Math.min(1, Math.sqrt(targetPixels / (w * h)));
    const sw = Math.max(48, Math.round(w * scale));
    const sh = Math.max(48, Math.round(h * scale));
    const now = performance.now();
    const processIntervalMs = Math.max(
      0,
      Math.round(
        renderProfile?.detectorIntervalMs ??
          renderProfile?.detectorInterval ??
          this.processIntervalMs,
      ),
    );
    const dimensionsChanged = this._workW !== sw || this._workH !== sh;

    const useWorker = renderProfile?.quality !== 'best';
    // Keep drawing the latest detection while analysis is in flight. Falling
    // back to synchronous analysis here defeats the worker under load.
    const analysisBusy = useWorker && this._worker && this._workerBusy;
    if (
      this._tempCtx &&
      !analysisBusy &&
      (dimensionsChanged ||
        processIntervalMs === 0 ||
        now - this._lastProcessTs >= processIntervalMs)
    ) {
      this._lastProcessTs = now;
      this._ensureBuffers(sw, sh);

      if (!useWorker || !this._postFrame(canvas, sw, sh, scale)) {
        // Downscaled frame read to reduce per-pixel workload
        this._tempCtx.drawImage(canvas, 0, 0, sw, sh);
        const imageData = this._tempCtx.getImageData(0, 0, sw, sh);
        if (!useWorker || !this._postWorkerAnalysis(imageData, sw, sh, scale)) {
          this._analyzeImageData(imageData, sw, sh, scale, now);
        }
      }
    }

    const filtered = this._trackedBlobs;

    this.centroids.length = 0;

    const scaleX = w / sw;
    const scaleY = h / sh;

    ctx.strokeStyle = this.boxColor;
    ctx.lineWidth = this.boxThickness;

    for (const blob of filtered) {
      const x = Math.max(0, Math.round(blob.x * scaleX));
      const y = Math.max(0, Math.round(blob.y * scaleY));
      const bw = Math.max(1, Math.round(blob.width * scaleX));
      const bh = Math.max(1, Math.round(blob.height * scaleY));
      const cx = Math.max(0, Math.min(w - 1, Math.round(blob.cx * scaleX)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(blob.cy * scaleY)));

      ctx.strokeRect(x, y, bw, bh);

      this.centroids.push({ x: cx, y: cy });

      if (this.showCoordinates) {
        const text = `X:${cx} Y:${cy}`;
        const labelSize = this._normalizeLabelSize(this.labelSize);
        const padX = Math.max(4, Math.round(labelSize * 0.42));
        const labelHeight = Math.max(14, Math.round(labelSize * 1.45));
        ctx.font = `600 ${labelSize}px "Cascadia Mono", "Segoe UI Mono", "SFMono-Regular", Menlo, Consolas, monospace`;
        ctx.textBaseline = 'middle';
        const tm = ctx.measureText(text);
        const labelW = tm.width + padX * 2;
        const labelY = Math.max(0, y - labelHeight - 2);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(x, labelY, labelW, labelHeight);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(text, x + padX, labelY + labelHeight / 2);
        ctx.textBaseline = 'alphabetic';
      }

      if (this.showCentroid) {
        ctx.beginPath();
        ctx.arc(cx, cy, 4, 0, Math.PI * 2);
        ctx.fillStyle = this.boxColor;
        ctx.fill();
      }
    }

    const numCentroids = this.centroids.length;
    if ((this.leftActive || this.rightActive) && numCentroids > 1) {
      const pairs: [
        (typeof this.centroids)[number],
        (typeof this.centroids)[number],
      ][] = [];
      for (let i = 0; i < numCentroids; i++) {
        for (let j = i + 1; j < numCentroids; j++) {
          pairs.push([this.centroids[i], this.centroids[j]]);
        }
      }

      const mid = Math.floor(pairs.length / 2);
      let pairsToDraw: typeof pairs = [];

      if (this.leftActive && this.rightActive) {
        pairsToDraw = pairs;
      } else if (this.leftActive) {
        pairsToDraw = mid > 0 ? pairs.slice(0, mid) : pairs;
      } else if (this.rightActive) {
        pairsToDraw = mid > 0 ? pairs.slice(mid) : pairs;
      }

      ctx.strokeStyle = this.connectionColor;
      ctx.lineWidth = this.connectionThickness;

      for (const [p1, p2] of pairsToDraw) {
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }
  }

  /**
   * Simple 3x3 erode (shrink white regions)
   */
  _erode(mask: Uint8Array, out: Uint8Array, w: number, h: number) {
    out.fill(0);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        let allWhite = true;
        for (let dy = -1; dy <= 1 && allWhite; dy++) {
          const row = (y + dy) * w;
          for (let dx = -1; dx <= 1 && allWhite; dx++) {
            if (mask[row + (x + dx)] === 0) allWhite = false;
          }
        }
        out[y * w + x] = allWhite ? 255 : 0;
      }
    }
  }

  /**
   * Simple 3x3 dilate (grow white regions)
   */
  _dilate(mask: Uint8Array, out: Uint8Array, w: number, h: number) {
    out.fill(0);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        let anyWhite = false;
        for (let dy = -1; dy <= 1 && !anyWhite; dy++) {
          const row = (y + dy) * w;
          for (let dx = -1; dx <= 1 && !anyWhite; dx++) {
            if (mask[row + (x + dx)] === 255) anyWhite = true;
          }
        }
        out[y * w + x] = anyWhite ? 255 : 0;
      }
    }
  }

  /**
   * Connected-component labeling using BFS flood fill.
   * Returns array of blob objects: { x, y, width, height, area, cx, cy }
   */
  _findBlobs(mask: Uint8Array, w: number, h: number): DetectedBlob[] {
    const visited = this._visited;
    visited.fill(0);

    const queue = this._queue;
    const blobs = [];

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (mask[idx] !== 255 || visited[idx] === 1) continue;

        let qHead = 0;
        let qTail = 0;
        queue[qTail++] = idx;
        visited[idx] = 1;

        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;
        let sumX = 0;
        let sumY = 0;
        let area = 0;

        while (qHead < qTail) {
          const cur = queue[qHead++];
          const cx = cur % w;
          const cy = Math.floor(cur / w);

          area++;
          sumX += cx;
          sumY += cy;

          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          const up = cy > 0 ? cur - w : -1;
          const down = cy < h - 1 ? cur + w : -1;
          const left = cx > 0 ? cur - 1 : -1;
          const right = cx < w - 1 ? cur + 1 : -1;

          if (up >= 0 && mask[up] === 255 && visited[up] === 0) {
            visited[up] = 1;
            queue[qTail++] = up;
          }
          if (down >= 0 && mask[down] === 255 && visited[down] === 0) {
            visited[down] = 1;
            queue[qTail++] = down;
          }
          if (left >= 0 && mask[left] === 255 && visited[left] === 0) {
            visited[left] = 1;
            queue[qTail++] = left;
          }
          if (right >= 0 && mask[right] === 255 && visited[right] === 0) {
            visited[right] = 1;
            queue[qTail++] = right;
          }
        }

        if (area >= 10) {
          blobs.push({
            x: minX,
            y: minY,
            width: maxX - minX + 1,
            height: maxY - minY + 1,
            area,
            cx: Math.round(sumX / area),
            cy: Math.round(sumY / area),
          });
        }
      }
    }

    return blobs;
  }

  /**
   * Set color from a picked pixel (RGB)
   */
  setColorFromPixel(r: number, g: number, b: number) {
    const channels = [r, g, b].map((value) =>
      Math.max(0, Math.min(255, Math.round(Number(value) || 0))),
    );
    this.targetColor = `#${channels
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')}`;
    const [h, s, v] = this.rgbToHsv(channels[0], channels[1], channels[2]);
    const tol = this._tolerance;

    if (s < NEUTRAL_LIMIT || v < NEUTRAL_LIMIT) {
      // Whites, greys and blacks have no usable hue: match by brightness.
      this.hsvMin = [0, 0, Math.max(0, v - tol * 2)];
      this.hsvMax = [
        180,
        Math.max(NEUTRAL_LIMIT, s + tol),
        Math.min(255, v + tol * 2),
      ];
    } else {
      // Light and shadow move brightness a lot, saturation some and hue very
      // little, so the window is narrow in hue and wide in brightness.
      const hueTolerance = Math.round(tol * 0.35);
      const low = h - hueTolerance;
      const high = h + hueTolerance;
      this.hsvMin = [
        low < 0 ? low + 180 : low,
        Math.max(40, s - tol * 2),
        Math.max(35, v - tol * 4),
      ];
      this.hsvMax = [high > 180 ? high - 180 : high, 255, 255];
    }
    this.detectionMode = 'manual';
  }

  setColorFromHex(value: unknown) {
    const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(
      String(value || ''),
    );
    if (!match) return false;
    this.setColorFromPixel(
      parseInt(match[1], 16),
      parseInt(match[2], 16),
      parseInt(match[3], 16),
    );
    // A swatch names a pure color; real objects of that color are duller.
    if (this.hsvMax[2] === 255 && this.hsvMax[1] === 255) {
      this.hsvMin[1] = Math.min(this.hsvMin[1], 130);
      this.hsvMin[2] = Math.min(this.hsvMin[2], 70);
    }
    return true;
  }

  /** Still on the initial range, which accepts any saturated color. */
  get matchesAnyColor(): boolean {
    return (
      this.detectionMode === 'manual' &&
      this.hsvMin.join() === '0,50,50' &&
      this.hsvMax.join() === '180,255,255'
    );
  }

  getConfig() {
    return {
      hsvMin: this.hsvMin,
      hsvMax: this.hsvMax,
      minArea: this.minArea,
      maxArea: this.maxArea,
      maxObjects: this.maxObjects,
      erodeIterations: this.erodeIterations,
      dilateIterations: this.dilateIterations,
      boxColor: this.boxColor,
      boxThickness: this.boxThickness,
      showCoordinates: this.showCoordinates,
      showCentroid: this.showCentroid,
      labelSize: this.labelSize,
      tolerance: this._tolerance,
      targetColor: this.targetColor,
      detectionMode: this.detectionMode,
      processScale: this.processScale,
      processIntervalMs: this.processIntervalMs,
    };
  }

  setConfig(config: Partial<BlobTrackingConfig>) {
    if (config.hsvMin) this.hsvMin = config.hsvMin;
    if (config.hsvMax) this.hsvMax = config.hsvMax;
    if (config.minArea != null) this.minArea = config.minArea;
    if (config.maxArea != null) this.maxArea = config.maxArea;
    if (config.maxObjects != null) this.maxObjects = config.maxObjects;
    if (config.erodeIterations != null)
      this.erodeIterations = config.erodeIterations;
    if (config.dilateIterations != null)
      this.dilateIterations = config.dilateIterations;
    if (config.boxColor) this.boxColor = config.boxColor;
    if (config.boxThickness != null) this.boxThickness = config.boxThickness;
    if (config.showCoordinates != null)
      this.showCoordinates = config.showCoordinates;
    if (config.showCentroid != null) this.showCentroid = config.showCentroid;
    if (config.labelSize != null)
      this.labelSize = this._normalizeLabelSize(config.labelSize);
    if (config.tolerance != null) this._tolerance = config.tolerance;
    if (config.targetColor && /^#[\da-f]{6}$/i.test(config.targetColor))
      this.targetColor = config.targetColor.toLowerCase();
    if (config.detectionMode) this.detectionMode = config.detectionMode;
    if (config.processScale != null) this.processScale = config.processScale;
    if (config.processIntervalMs != null) {
      this.processIntervalMs = Math.max(
        16,
        Math.min(120, Math.round(config.processIntervalMs)),
      );
    }
  }

  reset() {
    this.leftActive = false;
    this.rightActive = false;
    this.centroids.length = 0;
    this._trackedBlobs.length = 0;
    this._lastProcessTs = -Infinity;
  }

  _normalizeLabelSize(value: unknown) {
    const size = Math.round(Number(value) || 12);
    return Math.max(8, Math.min(32, size));
  }
}

export type BlobTrackingConfig = ReturnType<BlobTracking['getConfig']>;
