import {
  unpackLandmarks,
  type FaceMesh,
  type FaceMeshOptions,
  type FaceMeshRequest,
  type FaceMeshResults,
  type FaceMeshSettings,
  type FaceMeshWorkerRequest,
  type FaceMeshWorkerResponse,
} from '../../workers/face-mesh-protocol.ts';
import { MEDIAPIPE_FACE_MESH_BASE_URL } from '../../domain/constants.ts';
import {
  ensureFaceMeshLoaded,
  faceMeshFileUrl,
  faceMeshFileUrls,
  isFaceMeshLoaded,
} from '../face-mesh-loader.ts';

type FaceSource = HTMLVideoElement | HTMLCanvasElement;

export interface FaceFrameBuffer {
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
}

const environment = globalThis as typeof globalThis & {
  /** Set to false to keep inference on the page, e.g. to compare both. */
  HATEWEBCAM_FACE_MESH_WORKER?: boolean;
  FaceMesh?: new (options: FaceMeshOptions) => FaceMesh<FaceSource>;
};

function mainThreadMesh(options: FaceMeshOptions): FaceMesh<FaceSource> {
  if (!environment.FaceMesh) throw new Error('face_mesh_unavailable');
  return new environment.FaceMesh(options);
}

function canUseWorker(): boolean {
  return (
    environment.HATEWEBCAM_FACE_MESH_WORKER !== false &&
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function'
  );
}

/** Load whatever this browser needs before a mesh can be created. */
export async function prepareFaceMeshRuntime(): Promise<void> {
  if (!canUseWorker()) await ensureFaceMeshLoaded();
}

export function isFaceMeshAvailable(): boolean {
  return canUseWorker() || isFaceMeshLoaded();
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

// FaceMesh.send() returns a Promise, but its WASM work blocks the thread that
// owns the instance, so it runs in a worker wherever the browser allows it.
export function createFaceMesh(
  options: FaceMeshOptions = { locateFile: faceMeshFileUrl },
): FaceMesh<FaceSource> {
  return canUseWorker() ? new FaceMeshClient(options) : mainThreadMesh(options);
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
  // WASM SIMD instead of WebGL shaders. It starts in a fraction of the time
  // (shaders take seconds to compile on phones, and some GPU drivers never
  // return a result), is as fast once running, and leaves the GPU to the
  // preview. See PERF.md.
  useCpuInference: true,
});

export interface PooledFaceMesh {
  mesh: FaceMesh<FaceSource>;
  ready: Promise<void>;
}

// Initializing FaceMesh compiles ~6 MB of WASM. A released instance waits here
// so turning a detector off and on again is instant; it is closed after a while
// to give the memory back.
const IDLE_CLOSE_MS = 90_000;
/** A graph that has not come up by now is stuck, not slow. */
export const MESH_INIT_TIMEOUT_MS = 60_000;
/** Limit for each way of starting, so a stuck one leaves time for the next. */
const WORKER_INIT_TIMEOUT_MS = 20_000;
/** The worker reports its own stuck frames; this covers a dead worker. */
const WORKER_REPLY_TIMEOUT_MS = 12_000;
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
 * Minimum gap between inferences. On the page FaceMesh blocks rendering while
 * it runs, so a slow device gives it at most a third of the time. In a worker
 * it costs the preview nothing and only waits for the previous result.
 */
export function adaptiveInferenceInterval(
  configuredMs: number,
  lastInferenceMs: number,
  blocking = true,
) {
  if (configuredMs === 0 || !blocking) return configuredMs;
  return Math.max(configuredMs, Math.min(400, Math.round(lastInferenceMs * 2)));
}

/** Where the model runs. Tried in order until one works. */
type MeshHost = 'worker' | 'page';

/**
 * FaceMesh in a worker, or on the page where that fails. send() recovers from
 * later failures (GL context lost while the phone slept, a stuck graph) and
 * only rejects when nothing is left to try.
 */
export class FaceMeshClient implements FaceMesh<FaceSource> {
  private readonly settings: FaceMeshSettings = {};
  private callback: (results: FaceMeshResults) => void = () => {};
  private readonly pending = new Map<
    number,
    { resolve(faces: Float32Array[]): void; reject(error: Error): void }
  >();
  private sequence = 0;
  private closed = false;
  private sending = false;
  private worker: Worker | null = null;
  private page: FaceMesh<FaceSource> | null = null;
  private readonly hosts: MeshHost[] = ['worker', 'page'];
  private initialization: Promise<void> | null = null;
  private contextRestarts = 0;

  constructor(private readonly options: FaceMeshOptions) {}

  get blocking() {
    return this.page !== null;
  }

  private openWorker(): Worker {
    const worker = new Worker(
      new URL('../../workers/face-mesh-worker.ts', import.meta.url),
    );
    worker.onmessage = ({ data }: MessageEvent<FaceMeshWorkerResponse>) => {
      const request = this.pending.get(data.id);
      if (!request) return;
      this.pending.delete(data.id);
      if ('error' in data) request.reject(new Error(data.error));
      else request.resolve(data.faces);
    };
    worker.onerror = (event) =>
      this.rejectPending(event.message || 'face_worker_failed');
    return worker;
  }

  private rejectPending(message: string) {
    for (const request of this.pending.values())
      request.reject(new Error(message));
    this.pending.clear();
  }

  private stopWorker(reason: string) {
    try {
      this.worker?.terminate();
    } catch {
      // Worker may already be dead after a GL/init failure.
    }
    this.worker = null;
    this.rejectPending(reason);
  }

  private request(
    message: FaceMeshRequest,
    timeoutMs: number,
    transfer: Transferable[] = [],
  ): Promise<Float32Array[]> {
    const worker = this.worker;
    if (this.closed || !worker)
      return Promise.reject(new Error('face_mesh_closed'));
    const id = ++this.sequence;
    return withTimeout(
      new Promise<Float32Array[]>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage(
          { id, ...message } satisfies FaceMeshWorkerRequest,
          transfer,
        );
      }),
      timeoutMs,
      'face_worker_timeout',
    ).finally(() => this.pending.delete(id));
  }

  setOptions(settings: FaceMeshSettings) {
    Object.assign(this.settings, settings);
    this.page?.setOptions(settings);
  }

  onResults(callback: (results: FaceMeshResults) => void) {
    this.callback = callback;
    this.page?.onResults(callback);
  }

  initialize() {
    return (this.initialization ??= this.start());
  }

  private async start(): Promise<void> {
    let failure: unknown = new Error('face_mesh_unavailable');
    while (this.hosts.length > 0) {
      if (this.closed) throw new Error('face_mesh_closed');
      const host = this.hosts[0];
      try {
        if (host === 'worker') await this.startWorker();
        else await this.startPage();
        return;
      } catch (error) {
        if (this.closed) throw error;
        failure = error;
        console.warn(`FaceMesh: no funciona en ${host}.`, error);
        this.stopWorker('face_worker_failed');
        this.hosts.shift();
      }
    }
    throw failure;
  }

  private async startWorker() {
    this.worker = this.openWorker();
    const absolute = (url: string) => new URL(url, document.baseURI).href;
    await this.request(
      {
        type: 'init',
        files: faceMeshFileUrls(),
        baseUrl: absolute(`${MEDIAPIPE_FACE_MESH_BASE_URL}/`),
        settings: this.settings,
      },
      WORKER_INIT_TIMEOUT_MS,
    );
  }

  private async startPage() {
    await ensureFaceMeshLoaded();
    const mesh = mainThreadMesh(this.options);
    mesh.setOptions(this.settings);
    await mesh.initialize();
    // The graph only starts with its first frame; see the worker.
    const warm = document.createElement('canvas');
    warm.width = warm.height = 64;
    warm.getContext('2d')?.fillRect(0, 0, 64, 64);
    mesh.onResults(() => {});
    await mesh.send({ image: warm });
    mesh.onResults(this.callback);
    if (this.closed) {
      closeQuietly(mesh);
      throw new Error('face_mesh_closed');
    }
    this.page = mesh;
  }

  private recover(error: unknown) {
    const contextLost =
      error instanceof Error && error.message === 'face_mesh_context_lost';
    console.warn('FaceMesh: se reinicia el detector.', error);
    this.stopWorker('face_worker_failed');
    // A phone drops GL contexts in the background: the worker works again
    // on return. Repeated losses mean it does not.
    if (!contextLost || ++this.contextRestarts > 3) this.hosts.shift();
    this.initialization = null;
    return this.initialize();
  }

  async send({ image }: { image: FaceSource }) {
    if (this.sending || this.closed) return;
    this.sending = true;
    try {
      await this.initialize();
      while (!this.closed) {
        if (this.page) return await this.page.send({ image });
        const bitmap = await createImageBitmap(image);
        try {
          const faces = await this.request(
            {
              type: 'analyze',
              bitmap,
              settings: { ...this.settings },
            },
            WORKER_REPLY_TIMEOUT_MS,
            [bitmap],
          );
          if (!this.closed)
            this.callback({ multiFaceLandmarks: unpackLandmarks(faces) });
          return;
        } catch (error) {
          if (this.closed) return;
          await this.recover(error);
        } finally {
          bitmap.close();
        }
      }
    } catch (error) {
      if (!this.closed) throw error;
    } finally {
      this.sending = false;
    }
  }

  close() {
    this.closed = true;
    this.stopWorker('face_mesh_closed');
    const page = this.page;
    this.page = null;
    return page?.close();
  }
}
