import {
  MEDIAPIPE_CONSOLE_NOISE_PATTERNS,
  MEDIAPIPE_FACE_MESH_BASE_URL,
} from '../domain/constants.ts';

let loading: Promise<void> | null = null;
let filterInstalled = false;

export function isFaceMeshLoaded(): boolean {
  return (
    typeof (globalThis as typeof globalThis & { FaceMesh?: unknown })
      .FaceMesh === 'function'
  );
}

// The vendor files stay in memory once downloaded. Mobile browsers often skip
// the HTTP cache for files this large, and then the runtime would download
// every one of them a second time to start.
const assetUrls = new Map<string, string>();

/** URL of a vendor file: the copy in memory, or the original. */
export function faceMeshFileUrl(file: string): string {
  return assetUrls.get(file) ?? `${MEDIAPIPE_FACE_MESH_BASE_URL}/${file}`;
}

export function faceMeshFileUrls(): Record<string, string> {
  return Object.fromEntries(assetUrls);
}

/** Forget the files in memory; the next use downloads them again. */
export function releaseFaceMeshAssets(): void {
  for (const url of assetUrls.values()) URL.revokeObjectURL(url);
  assetUrls.clear();
}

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

/** Load the vendor class into the page, for browsers that need it there. */
export function ensureFaceMeshLoaded(): Promise<void> {
  filterConsoleNoise();
  if (isFaceMeshLoaded()) return Promise.resolve();
  if (loading) return loading;

  const script = document.createElement('script');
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
    script.src = faceMeshFileUrl('face_mesh.js');
    script.async = true;
    document.head.appendChild(script);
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

// Decoded sizes, only used to turn received bytes into a percentage.
const ASSET_BYTES: Readonly<Record<string, number>> = {
  'face_mesh.js': 65_000,
  'face_mesh.binarypb': 1_000,
  'face_mesh_solution_packed_assets_loader.js': 9_000,
  'face_mesh_solution_packed_assets.data': 3_986_256,
  'face_mesh_solution_simd_wasm_bin.js': 330_166,
  'face_mesh_solution_simd_wasm_bin.wasm': 6_161_697,
  'face_mesh_solution_wasm_bin.js': 330_161,
  'face_mesh_solution_wasm_bin.wasm': 6_084_312,
};

function meshAssetFiles(): string[] {
  const wasm = supportsSimd()
    ? 'face_mesh_solution_simd_wasm_bin'
    : 'face_mesh_solution_wasm_bin';
  return [
    'face_mesh.js',
    'face_mesh.binarypb',
    'face_mesh_solution_packed_assets_loader.js',
    'face_mesh_solution_packed_assets.data',
    `${wasm}.js`,
    `${wasm}.wasm`,
  ];
}

/** No bytes for this long means the link is dead, not slow. */
export const MESH_DOWNLOAD_STALL_MS = 25_000;

const MIME_TYPES: Readonly<Record<string, string>> = {
  js: 'text/javascript',
  wasm: 'application/wasm',
};

interface AssetDownload {
  promise: Promise<void>;
  progress: number;
  readonly listeners: Set<(fraction: number) => void>;
  readonly link: AbortController;
  waiting: number;
}
let download: AssetDownload | null = null;

function startDownload(files: readonly string[]): AssetDownload {
  const missing = files.filter((file) => !assetUrls.has(file));
  const total = files.reduce((sum, file) => sum + (ASSET_BYTES[file] ?? 0), 0);
  const base = new URL(`${MEDIAPIPE_FACE_MESH_BASE_URL}/`, document.baseURI);
  const link = new AbortController();
  let received = files
    .filter((file) => assetUrls.has(file))
    .reduce((sum, file) => sum + (ASSET_BYTES[file] ?? 0), 0);
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      link.abort();
    }, MESH_DOWNLOAD_STALL_MS);
  };
  const current: AssetDownload = {
    promise: Promise.resolve(),
    progress: 0,
    listeners: new Set(),
    link,
    waiting: 0,
  };
  const report = (fraction: number) => {
    current.progress = fraction;
    for (const listener of current.listeners) listener(fraction);
  };
  const count = (bytes: number) => {
    received += bytes;
    watch();
    report(Math.min(0.99, received / total));
  };
  const fetchFile = async (file: string) => {
    const response = await fetch(new URL(file, base), { signal: link.signal });
    if (!response.ok) throw new Error(`face_mesh_http_${response.status}`);
    const chunks: BlobPart[] = [];
    const reader = response.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        count(value.byteLength);
      }
    } else {
      const buffer = await response.arrayBuffer();
      chunks.push(buffer);
      count(buffer.byteLength);
    }
    const type = MIME_TYPES[file.slice(file.lastIndexOf('.') + 1)];
    assetUrls.set(file, URL.createObjectURL(new Blob(chunks, { type })));
  };
  watch();
  current.promise = Promise.all(missing.map(fetchFile))
    .then(() => report(1))
    .catch((error: unknown) => {
      // Files that did finish are kept, so a retry only fetches the rest.
      link.abort();
      throw new Error(
        stalled ? 'face_mesh_stalled' : 'face_mesh_download_failed',
        { cause: error },
      );
    })
    .finally(() => {
      clearTimeout(timer);
      if (download === current) download = null;
    });
  return current;
}

/**
 * Download the Face Mesh files once, reporting 0..1 progress. A phone on
 * mobile data takes a while; this makes the wait visible, and gives up when
 * the connection stalls instead of waiting forever. Callers share one
 * download; it only stops when all of them cancelled.
 */
export async function fetchFaceMeshAssets(
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const files = meshAssetFiles();
  if (files.every((file) => assetUrls.has(file))) {
    onProgress?.(1);
    return;
  }
  const current = (download ??= startDownload(files));
  current.waiting += 1;
  if (onProgress) {
    current.listeners.add(onProgress);
    if (current.progress > 0) onProgress(current.progress);
  }
  let cancel: (() => void) | undefined;
  try {
    await Promise.race([
      current.promise,
      new Promise<never>((_, reject) => {
        cancel = () => reject(signal?.reason as Error);
        signal?.addEventListener('abort', cancel, { once: true });
      }),
    ]);
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel);
    if (onProgress) current.listeners.delete(onProgress);
    current.waiting -= 1;
    if (current.waiting === 0 && signal?.aborted) {
      current.promise.catch(() => {});
      if (download === current) download = null;
      current.link.abort();
    }
  }
}

/**
 * Fetch the Face Mesh files in the background, so turning on Caras or
 * Pestañeos later only pays the WASM compile.
 */
export function warmFaceMeshAssets(): void {
  if (warmed) return;
  const connection = (
    navigator as Navigator & { connection?: NetworkInformationLike }
  ).connection;
  if (!canWarmFaceMesh(connection)) return;
  warmed = true;
  // A failed prefetch only means the real load downloads it later.
  void fetchFaceMeshAssets().catch(() => {});
}
