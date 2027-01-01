export interface FaceLandmark {
  x: number;
  y: number;
  z?: number;
}

export interface FaceMeshSettings {
  maxNumFaces?: number;
  refineLandmarks?: boolean;
  minDetectionConfidence?: number;
  minTrackingConfidence?: number;
  /** Run the models on WASM SIMD instead of WebGL shaders. */
  useCpuInference?: boolean;
}

export interface FaceMeshOptions {
  locateFile(file: string): string;
}

export interface FaceMeshResults {
  multiFaceLandmarks: FaceLandmark[][];
}

export interface FaceMesh<Source, Results = FaceMeshResults> {
  setOptions(settings: FaceMeshSettings): void;
  onResults(callback: (results: Results) => void): void;
  initialize(): Promise<void>;
  send(input: { image: Source }): Promise<void>;
  close(): Promise<void> | void;
  /** False while inference runs in a worker. The vendor class blocks. */
  readonly blocking?: boolean;
}

export type FaceMeshRequest =
  | {
      type: 'init';
      /** Absolute URL of every vendor file, usually blobs already in memory. */
      files: Record<string, string>;
      baseUrl: string;
      settings: FaceMeshSettings;
    }
  | { type: 'analyze'; bitmap: ImageBitmap; settings: FaceMeshSettings };

export type FaceMeshWorkerRequest = FaceMeshRequest & { id: number };

/** Landmarks travel as packed x, y, z triplets: one array per face. */
export type FaceMeshWorkerResponse = { id: number } & (
  | { faces: Float32Array<ArrayBuffer>[] }
  | { error: string }
);

export function unpackLandmarks(
  faces: readonly Float32Array[],
): FaceLandmark[][] {
  return faces.map((packed) => {
    const face: FaceLandmark[] = new Array(packed.length / 3);
    for (let i = 0; i < face.length; i++) {
      face[i] = {
        x: packed[i * 3],
        y: packed[i * 3 + 1],
        z: packed[i * 3 + 2],
      };
    }
    return face;
  });
}
