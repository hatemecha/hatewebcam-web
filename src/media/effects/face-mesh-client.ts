import { MEDIAPIPE_FACE_MESH_BASE_URL } from '../../domain/constants.ts';
import type {
  FaceMesh,
  FaceMeshOptions,
  FaceMeshRequest,
  FaceMeshResults,
  FaceMeshSettings,
  FaceMeshWorkerRequest,
  FaceMeshWorkerResponse,
} from '../../workers/face-mesh-protocol.ts';

type FaceSource = HTMLVideoElement | HTMLCanvasElement;

export interface FaceFrameBuffer {
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
}

const environment = globalThis as typeof globalThis & {
  HATEWEBCAM_FACE_MESH_WORKER?: boolean;
  HATEWEBCAM_MEDIAPIPE_FACE_MESH_BASE_URL?: string;
  FaceMesh?: new (options: FaceMeshOptions) => FaceMesh<FaceSource>;
};

function mainThreadMesh(options: FaceMeshOptions): FaceMesh<FaceSource> {
  if (!environment.FaceMesh) throw new Error('face_mesh_unavailable');
  return new environment.FaceMesh(options);
}

export function isFaceMeshLoaded() {
  return typeof environment.FaceMesh === 'function';
}

function getFrameSize(source: FaceSource) {
  return {
    width: ('videoWidth' in source && source.videoWidth) || source.width || 0,
    height:
      ('videoHeight' in source && source.videoHeight) || source.height || 0,
  };
}

// Shared FaceMesh input prep. Landmarks are normalized, so analysis can run on
// a much smaller frame than the camera/recording canvas.
export function prepareFaceMeshInput(
  source: FaceSource | null,
  state: FaceFrameBuffer,
  { maxEdge = 480, alpha = false } = {},
) {
  if (!source) return null;
  const { width, height } = getFrameSize(source);
  if (width <= 0 || height <= 0) return source;

  const scale = Math.min(1, maxEdge / Math.max(width, height));
  if (scale >= 0.999) return source;

  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  if (!state.canvas) {
    state.canvas = document.createElement('canvas');
    state.ctx = state.canvas.getContext('2d', { alpha });
  }
  if (
    state.canvas.width !== targetWidth ||
    state.canvas.height !== targetHeight
  ) {
    state.canvas.width = targetWidth;
    state.canvas.height = targetHeight;
  }
  if (!state.ctx) return source;
  state.ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  return state.canvas;
}

// FaceMesh.send() returns a Promise, but its WASM work still blocks the thread
// that owns the instance. A classic-worker port exists in face-mesh-worker.ts,
// but this vendored FaceMesh build leaves its GL context undefined in workers
// (`Cannot read properties of undefined (reading 'canvas')`). Keep the API
// seam so we can switch backends later without touching detectors again.
export function createFaceMesh(
  options?: FaceMeshOptions,
): FaceMesh<FaceSource> {
  if (!options) {
    const base =
      environment.HATEWEBCAM_MEDIAPIPE_FACE_MESH_BASE_URL ||
      MEDIAPIPE_FACE_MESH_BASE_URL;
    options = { locateFile: (file) => `${base}/${file}` };
  }
  if (environment.HATEWEBCAM_FACE_MESH_WORKER === true) {
    if (
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap === 'function'
    ) {
      try {
        return new FaceMeshClient(options);
      } catch {
        // Fall through to the main-thread implementation.
      }
    }
  }
  return mainThreadMesh(options);
}

/**
 * Options shared by every detector. Refined landmarks sharpen the eyelids
 * that blink detection measures, and Pestañeos reads them from the face
 * detector when both are on. One option set lets a pooled instance move
 * between detectors without rebuilding its graph.
 */
export const FACE_MESH_SETTINGS: Readonly<FaceMeshSettings> = Object.freeze({
  maxNumFaces: 2,
  refineLandmarks: true,
  minDetectionConfidence: 0.5,
  minTrackingConfidence: 0.5,
});

export interface PooledFaceMesh {
  mesh: FaceMesh<FaceSource>;
  ready: Promise<void>;
}

// Initializing FaceMesh downloads ~10 MB and compiles WASM on the main thread
// (over a second of frozen UI on a phone). A released instance waits here so
// turning a detector off and on again is instant; it is closed after a while
// to give the memory back.
const IDLE_CLOSE_MS = 90_000;
/** A graph that has not come up by now is stuck, not slow. */
export const MESH_INIT_TIMEOUT_MS = 40_000;
let idleMesh: {
  entry: PooledFaceMesh;
  timer: ReturnType<typeof setTimeout>;
} | null = null;
const failedMeshes = new WeakSet<PooledFaceMesh>();

function closeQuietly(mesh: FaceMesh<FaceSource>) {
  try {
    const result = mesh.close();
    result?.catch?.((error: unknown) => {
      console.warn('FaceMesh: no se pudo cerrar.', error);
    });
  } catch (error) {
    console.warn('FaceMesh: no se pudo cerrar.', error);
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function acquireFaceMesh(): PooledFaceMesh {
  if (idleMesh) {
    clearTimeout(idleMesh.timer);
    const { entry } = idleMesh;
    idleMesh = null;
    return entry;
  }
  const mesh = createFaceMesh();
  mesh.setOptions({ ...FACE_MESH_SETTINGS });
  const entry: PooledFaceMesh = { mesh, ready: Promise.resolve() };
  entry.ready = withTimeout(
    mesh.initialize(),
    MESH_INIT_TIMEOUT_MS,
    'face_mesh_init_timeout',
  ).catch((error: unknown) => {
    failedMeshes.add(entry);
    throw error;
  });
  return entry;
}

export function releaseFaceMesh(entry: PooledFaceMesh) {
  entry.mesh.onResults(() => {});
  if (idleMesh || failedMeshes.has(entry)) {
    closeQuietly(entry.mesh);
    return;
  }
  const timer = setTimeout(() => {
    if (idleMesh?.entry !== entry) return;
    idleMesh = null;
    closeQuietly(entry.mesh);
  }, IDLE_CLOSE_MS);
  idleMesh = { entry, timer };
}

/** Close the pooled instance now, e.g. when the page goes away. */
export function disposeIdleFaceMesh() {
  if (!idleMesh) return;
  clearTimeout(idleMesh.timer);
  const { entry } = idleMesh;
  idleMesh = null;
  closeQuietly(entry.mesh);
}

/**
 * Minimum gap between inferences. FaceMesh blocks the main thread while it
 * runs, so a slow device gets at most a third of each frame budget for it;
 * smoothing on the boxes hides the lower detection rate.
 */
export function adaptiveInferenceInterval(
  configuredMs: number,
  lastInferenceMs: number,
) {
  if (configuredMs === 0) return 0;
  return Math.max(configuredMs, Math.min(400, Math.round(lastInferenceMs * 2)));
}

export class FaceMeshClient implements FaceMesh<FaceSource> {
  private readonly settings: FaceMeshSettings = {};
  private callback: (results: FaceMeshResults) => void = () => {};
  private readonly pending = new Map<
    number,
    {
      resolve: (results: FaceMeshResults) => void;
      reject: (error: Error) => void;
    }
  >();
  private sequence = 0;
  private closed = false;
  private sending = false;
  private worker: Worker | null;
  private fallback: FaceMesh<FaceSource> | null = null;
  private initialization: Promise<void> | null = null;

  constructor(private readonly options: FaceMeshOptions) {
    const worker = new Worker(
      new URL('../../workers/face-mesh-worker.ts', import.meta.url),
    );
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<FaceMeshWorkerResponse>) => {
      const request = this.pending.get(data.id);
      if (!request) return;
      this.pending.delete(data.id);
      if ('error' in data) request.reject(new Error(data.error));
      else request.resolve(data.results);
    };
    worker.onerror = (event) => {
      for (const request of this.pending.values()) {
        request.reject(new Error(event.message || 'face_worker_failed'));
      }
      this.pending.clear();
    };
  }

  private request(
    message: FaceMeshRequest,
    transfer: Transferable[] = [],
  ): Promise<FaceMeshResults> {
    const worker = this.worker;
    if (this.closed || !worker)
      return Promise.reject(new Error('face_mesh_closed'));
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      this.pending.set(id, { resolve, reject });
      try {
        worker.postMessage(
          { id, ...message } satisfies FaceMeshWorkerRequest,
          transfer,
        );
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  setOptions(settings: FaceMeshSettings) {
    Object.assign(this.settings, settings);
    this.fallback?.setOptions(settings);
  }

  onResults(callback: (results: FaceMeshResults) => void) {
    this.callback = callback;
    this.fallback?.onResults(callback);
  }

  initialize() {
    if (!this.initialization) {
      const baseUrl = new URL(this.options.locateFile(''), document.baseURI)
        .href;
      this.initialization = this.request({ type: 'init', baseUrl }).then(
        () => {},
        async (error: unknown) => {
          await this.enableFallback(error);
        },
      );
    }
    return this.initialization;
  }

  private async enableFallback(reason: unknown): Promise<FaceMesh<FaceSource>> {
    if (this.closed) throw reason || new Error('face_mesh_closed');
    if (this.fallback) return this.fallback;
    try {
      this.worker?.terminate();
    } catch {
      // Worker may already be dead after a GL/init failure.
    }
    this.worker = null;
    this.fallback = mainThreadMesh(this.options);
    this.fallback.setOptions(this.settings);
    this.fallback.onResults(this.callback);
    await this.fallback.initialize();
    return this.fallback;
  }

  async send({ image }: { image: FaceSource }) {
    if (this.sending || this.closed) return;
    this.sending = true;
    let bitmap: ImageBitmap | null = null;
    try {
      await this.initialize();
      if (this.closed) return;
      if (this.fallback) return await this.fallback.send({ image });
      const maxEdge = 640;
      const { width, height } = getFrameSize(image);
      const scale =
        width > 0 && height > 0
          ? Math.min(1, maxEdge / Math.max(width, height))
          : 1;
      try {
        bitmap =
          scale < 1
            ? await createImageBitmap(image, {
                resizeWidth: Math.max(1, Math.round(width * scale)),
                resizeHeight: Math.max(1, Math.round(height * scale)),
                resizeQuality: 'low',
              })
            : await createImageBitmap(image);
      } catch {
        bitmap = await createImageBitmap(image);
      }
      if (this.closed) return;
      let result: FaceMeshResults;
      try {
        result = await this.request(
          { type: 'analyze', bitmap, settings: { ...this.settings } },
          [bitmap],
        );
      } catch (error) {
        const fallback = await this.enableFallback(error);
        if (this.closed) return;
        return await fallback.send({ image });
      }
      if (!this.closed) this.callback(result);
    } finally {
      bitmap?.close?.();
      this.sending = false;
    }
  }

  close() {
    this.closed = true;
    try {
      this.worker?.terminate();
    } catch {
      // ignore
    }
    this.worker = null;
    for (const request of this.pending.values()) {
      request.reject(new Error('face_mesh_closed'));
    }
    this.pending.clear();
    return this.fallback?.close();
  }
}
