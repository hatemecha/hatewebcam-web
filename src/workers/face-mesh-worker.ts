import type {
  FaceLandmark,
  FaceMesh,
  FaceMeshOptions,
  FaceMeshResults,
  FaceMeshWorkerRequest,
  FaceMeshWorkerResponse,
} from './face-mesh-protocol.ts';

// Classic worker: the vendored FaceMesh loader uses importScripts. Keep the
// imports above type-only, the dev server does not bundle classic workers.
// Three gaps in that build kept it from running outside a page; each is closed
// below without touching vendor/.
type WorkerResults = FaceMeshResults & { image?: { close?(): void } };
type WorkerMesh = FaceMesh<ImageBitmap | OffscreenCanvas, WorkerResults>;

interface WasmModule {
  GL: {
    currentContext?: { GLctx?: WebGLRenderingContext };
    createContext(
      canvas: OffscreenCanvas,
      attributes: Record<string, unknown>,
    ): number;
  };
}
type WasmFactory = (module: unknown) => Promise<WasmModule>;

const worker = self as DedicatedWorkerGlobalScope & {
  FaceMesh?: new (options: FaceMeshOptions) => WorkerMesh;
};
const GLUE_FACTORY = 'createMediapipeSolutionsWasm';
/** A frame that takes longer than this is a stuck graph, not a slow one. */
const RESULTS_TIMEOUT_MS = 8000;

let mesh: WorkerMesh | null = null;
let wasm: WasmModule | null = null;
let contextLost = false;
let settingsKey = '';
let queue = Promise.resolve();
interface ResultWaiter {
  resolve(value: FaceMeshResults): void;
  reject(error: unknown): void;
}
let resultsWaiter: ResultWaiter | null = null;

/**
 * Packed-assets and WASM glue reset the global Module while loading; keep
 * locateFile attached so .wasm/.data resolve to the vendor files.
 */
function installLocateFileGuard(locateFile: FaceMeshOptions['locateFile']) {
  let moduleValue = { locateFile };
  Object.defineProperty(worker, 'Module', {
    configurable: true,
    get() {
      return moduleValue;
    },
    set(value: unknown) {
      moduleValue =
        value && typeof value === 'object'
          ? Object.assign(value, { locateFile })
          : { locateFile };
    },
  });
}

/**
 * The vendor asks for its worker GL context with a minified attribute name,
 * so it silently gets WebGL 1. Ask for WebGL 2 as the page build does, and
 * keep the module to reach that context afterwards.
 */
function installContextGuard() {
  let factory: WasmFactory | undefined;
  Object.defineProperty(worker, GLUE_FACTORY, {
    configurable: true,
    get() {
      const original = factory;
      if (!original) return undefined;
      return async (module: unknown) => {
        const instance = await original(module);
        const createContext = instance.GL.createContext.bind(instance.GL);
        instance.GL.createContext = (canvas, attributes) => {
          canvas.addEventListener('webglcontextlost', () => {
            contextLost = true;
          });
          return (
            createContext(canvas, { ...attributes, majorVersion: 2 }) ||
            createContext(canvas, { ...attributes, majorVersion: 1 })
          );
        };
        wasm = instance;
        return instance;
      };
    },
    set(value: WasmFactory) {
      factory = value;
    },
  });
}

function createMesh(locateFile: FaceMeshOptions['locateFile']): WorkerMesh {
  const FaceMeshClass = worker.FaceMesh;
  if (!FaceMeshClass) throw new Error('face_mesh_unavailable');
  // The constructor reads `document` to tell iPads from Macs. Inference mode
  // is always set explicitly, so the answer does not matter here.
  const scope = worker as unknown as { document?: object };
  if (scope.document) return new FaceMeshClass({ locateFile });
  scope.document = {};
  try {
    return new FaceMeshClass({ locateFile });
  } finally {
    delete scope.document;
  }
}

/**
 * In a worker the vendor creates its GL context but never stores it where
 * send() looks for it. The holder is the only object that owns the
 * `SolutionWasm` canvas, so find it by that instead of by position.
 */
function attachGlContext(target: WorkerMesh) {
  const context = wasm?.GL.currentContext?.GLctx;
  if (!context) throw new Error('face_mesh_gl_unavailable');
  const solution = Object.values(target).find(
    (value): value is Record<string, unknown> =>
      !!value && typeof value === 'object' && 'locateFile' in value,
  );
  if (!solution) throw new Error('face_mesh_runtime_changed');
  // Minified name of the GL context in Face Mesh 0.4.1633559619.
  solution.D ??= context;
}

function applySettings(target: WorkerMesh, settings: object) {
  const key = JSON.stringify(settings);
  if (key === settingsKey) return;
  target.setOptions(settings);
  settingsKey = key;
}

/** One x, y, z array per face: 478 objects per frame are slow to clone. */
function packLandmarks(faces: readonly (readonly FaceLandmark[])[] = []) {
  return faces.map((face) => {
    const packed = new Float32Array(face.length * 3);
    face.forEach((point, index) => {
      packed.set([point.x, point.y, point.z ?? 0], index * 3);
    });
    return packed;
  });
}

function waitForResults() {
  return new Promise<FaceMeshResults>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (resultsWaiter !== waiter) return;
      resultsWaiter = null;
      reject(new Error('face_mesh_results_timeout'));
    }, RESULTS_TIMEOUT_MS);
    const waiter: ResultWaiter = {
      resolve(value) {
        clearTimeout(timer);
        resolve(value);
      },
      reject(error) {
        clearTimeout(timer);
        reject(error);
      },
    };
    resultsWaiter = waiter;
  });
}

async function analyze(image: ImageBitmap | OffscreenCanvas) {
  if (!mesh) throw new Error('face_mesh_not_ready');
  if (contextLost) throw new Error('face_mesh_context_lost');
  const pending = waitForResults();
  // A failing send() rejects first; the timer must not fire unobserved later.
  pending.catch(() => {});
  const [, results] = await Promise.all([mesh.send({ image }), pending]);
  if (contextLost) throw new Error('face_mesh_context_lost');
  return results;
}

function post(response: FaceMeshWorkerResponse, transfer: Transferable[] = []) {
  worker.postMessage(response, transfer);
}

worker.onmessage = ({ data }: MessageEvent<FaceMeshWorkerRequest>) => {
  queue = queue.then(async () => {
    try {
      if (data.type === 'init') {
        const locateFile = (file: string) =>
          data.files[file] ?? new URL(file, data.baseUrl).href;
        installLocateFileGuard(locateFile);
        installContextGuard();
        importScripts(locateFile('face_mesh.js'));
        mesh = createMesh(locateFile);
        applySettings(mesh, data.settings);
        mesh.onResults((value) => {
          value.image?.close?.();
          const waiter = resultsWaiter;
          resultsWaiter = null;
          waiter?.resolve({ multiFaceLandmarks: value.multiFaceLandmarks });
        });
        await mesh.initialize();
        attachGlContext(mesh);
        // The graph only starts with its first frame. Pay for that here, so
        // the detector is not reported as ready while it still has to load.
        const warm = new OffscreenCanvas(64, 64);
        warm.getContext('2d')?.fillRect(0, 0, warm.width, warm.height);
        await analyze(warm);
        post({ id: data.id, faces: [] });
      } else {
        if (mesh) applySettings(mesh, data.settings);
        const faces = packLandmarks(
          (await analyze(data.bitmap)).multiFaceLandmarks,
        );
        post(
          { id: data.id, faces },
          faces.map((face) => face.buffer),
        );
      }
    } catch (error) {
      resultsWaiter?.reject(error);
      resultsWaiter = null;
      post({
        id: data.id,
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      if (data.type === 'analyze') data.bitmap.close();
    }
  });
};
