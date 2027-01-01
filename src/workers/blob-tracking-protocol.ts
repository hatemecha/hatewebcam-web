export type BlobDetectionMode = 'manual' | 'lights' | 'shadows';

export interface DetectedBlob {
  x: number;
  y: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
  area: number;
}

export interface BlobWorkerRequest {
  seq: number;
  width: number;
  height: number;
  /** RGBA pixels, or a frame the worker reads back itself. */
  pixels: ArrayBuffer | ImageBitmap;
  hsvMin: number[];
  hsvMax: number[];
  detectionMode: BlobDetectionMode;
  erodeIterations: number;
  dilateIterations: number;
  minAreaScaled: number;
  maxAreaScaled: number;
  maxObjects: number;
}

export interface BlobWorkerResponse {
  seq: number;
  blobs: DetectedBlob[];
  /** This worker cannot read bitmaps; send pixels instead. */
  needsPixels?: boolean;
}
