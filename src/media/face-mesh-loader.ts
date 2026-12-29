import { isFaceMeshLoaded } from './effects/face-mesh-client.ts';
import {
  MEDIAPIPE_CONSOLE_NOISE_PATTERNS,
  MEDIAPIPE_FACE_MESH_BASE_URL,
  MEDIAPIPE_FACE_MESH_SRC,
} from '../domain/constants.ts';

let loading: Promise<void> | null = null;
let filterInstalled = false;

function filterConsoleNoise(): void {
  if (filterInstalled) return;
  filterInstalled = true;
  for (const method of ['log', 'info', 'warn'] as const) {
    // The vendor emits routine setup messages through these console methods.
    // eslint-disable-next-line no-console
    const original = console[method].bind(console);
    // eslint-disable-next-line no-console
    console[method] = (...args: unknown[]) => {
      const message = args
        .filter((value) => typeof value === 'string')
        .join(' ');
      const fromMediaPipe =
        message.includes('face_mesh_solution') ||
        message.includes('gl_context');
      if (
        fromMediaPipe &&
        MEDIAPIPE_CONSOLE_NOISE_PATTERNS.some((pattern) =>
          message.includes(pattern),
        )
      )
        return;
      original(...args);
    };
  }
}

export function ensureFaceMeshLoaded(): Promise<void> {
  filterConsoleNoise();
  const environment = globalThis as typeof globalThis & {
    HATEWEBCAM_MEDIAPIPE_FACE_MESH_BASE_URL?: string;
  };
  environment.HATEWEBCAM_MEDIAPIPE_FACE_MESH_BASE_URL =
    MEDIAPIPE_FACE_MESH_BASE_URL;
  if (isFaceMeshLoaded()) return Promise.resolve();
  if (loading) return loading;

  const existing = Array.from(document.scripts).find((script) =>
    script.getAttribute('src')?.endsWith('/face_mesh.js'),
  );
  const script = existing ?? document.createElement('script');
  loading = new Promise<void>((resolve, reject) => {
    const listeners = new AbortController();
    const { signal } = listeners;
    script.addEventListener(
      'load',
      () => {
        listeners.abort();
        if (isFaceMeshLoaded()) resolve();
        else reject(new Error('mediapipe_facemesh_unavailable'));
      },
      { signal },
    );
    script.addEventListener(
      'error',
      () => {
        listeners.abort();
        reject(new Error('mediapipe_facemesh_load_failed'));
      },
      { signal },
    );
    if (!existing) {
      script.src = MEDIAPIPE_FACE_MESH_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
  }).catch((error: unknown) => {
    script.remove();
    loading = null;
    throw error;
  });
  return loading;
}

// Smallest module that uses a v128 instruction; the vendor picks its SIMD
// build with the same kind of check.
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
  0, 65, 0, 253, 15, 253, 98, 11,
]);

interface NetworkInformationLike {
  saveData?: boolean;
  type?: string;
}

/**
 * Prefetching ~10 MB is only fair on a link the browser reports as Wi-Fi or
 * cable (Chrome on Android does); unknown links download on demand.
 */
export function canWarmFaceMesh(
  connection: NetworkInformationLike | undefined,
): boolean {
  if (!connection || connection.saveData) return false;
  return connection.type === 'wifi' || connection.type === 'ethernet';
}

let warmed = false;

function supportsSimd(): boolean {
  try {
    return WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

/**
 * Pull the Face Mesh files into the HTTP cache in the background, so turning
 * on Caras or Pestañeos later only pays the WASM compile.
 */
export function warmFaceMeshAssets(): void {
  if (warmed || isFaceMeshLoaded()) return;
  const connection = (
    navigator as Navigator & { connection?: NetworkInformationLike }
  ).connection;
  if (!canWarmFaceMesh(connection)) return;
  warmed = true;
  const wasm = supportsSimd()
    ? 'face_mesh_solution_simd_wasm_bin'
    : 'face_mesh_solution_wasm_bin';
  const files = [
    'face_mesh.js',
    'face_mesh.binarypb',
    'face_mesh_solution_packed_assets_loader.js',
    'face_mesh_solution_packed_assets.data',
    `${wasm}.js`,
    `${wasm}.wasm`,
  ];
  const base = new URL(`${MEDIAPIPE_FACE_MESH_BASE_URL}/`, document.baseURI);
  void (async () => {
    for (const file of files) {
      try {
        const response = await fetch(new URL(file, base), {
          priority: 'low',
        } as RequestInit);
        await response.arrayBuffer();
      } catch {
        // A failed prefetch only means the real load downloads it later.
        return;
      }
    }
  })();
}
