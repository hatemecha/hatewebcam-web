import { perfDev } from '../../app/perf-dev.ts';
import type { RenderProfile } from '../render-engine.ts';
import type { FaceLandmark } from '../../workers/face-mesh-protocol.ts';
import {
  acquireFaceMesh,
  adaptiveInferenceInterval,
  FACE_MESH_SETTINGS,
  isFaceMeshAvailable,
  prepareFaceMeshInput,
  releaseFaceMesh,
  type FaceFrameBuffer,
  type PooledFaceMesh,
} from './face-mesh-client.ts';

export interface AnalyzedFrame {
  faces: FaceLandmark[][];
  /** Width / height. Landmarks are normalized per axis. */
  aspect: number;
  /** When the frame was taken; the result arrives later. */
  capturedTs: number;
}

/** Frames never land exactly on the interval; being this early is on time. */
const INTERVAL_TOLERANCE_MS = 8;
/** In a row, before a mesh that used to work is considered broken. */
const MAX_FAILURES = 3;

/**
 * Feeds video frames to a pooled Face Mesh, one at a time, and keeps track of
 * how long results take. Caras and Pestañeos build on it.
 */
export class FaceAnalyzer {
  ready = false;
  error: unknown = null;
  /** Settles once frames can be analyzed, or the mesh failed to start. */
  readonly started: Promise<void>;
  /** Smoothed time between results, 0 until there are two. */
  resultIntervalMs = 0;
  private inferenceMs = 0;
  private pooled: PooledFaceMesh | null = null;
  private running: Promise<void> | null = null;
  private frame: Omit<AnalyzedFrame, 'faces'> = { aspect: 1, capturedTs: 0 };
  private lastStartTs = -Infinity;
  private lastResultTs = 0;
  private failures = 0;
  private expandedFaces = false;
  private readonly buffer: FaceFrameBuffer = { canvas: null, ctx: null };

  constructor(
    private readonly onResult: (result: AnalyzedFrame) => void,
    private readonly onFailure: (error: unknown) => void,
  ) {
    this.started = this.start();
  }

  private start(): Promise<void> {
    try {
      if (!isFaceMeshAvailable()) throw new Error('face_mesh_unavailable');
      const pooled = acquireFaceMesh();
      this.pooled = pooled;
      pooled.mesh.onResults((results) => {
        if (this.pooled === pooled) this.receive(results.multiFaceLandmarks);
      });
      return pooled.ready.then(
        () => {
          if (this.pooled === pooled) this.ready = true;
        },
        (error: unknown) => {
          if (this.pooled === pooled) this.error = error;
        },
      );
    } catch (error) {
      this.error = error;
      return Promise.resolve();
    }
  }

  /** The shared option set covers two faces; more needs a graph rebuild. */
  setMaxFaces(count: number): void {
    const shared = FACE_MESH_SETTINGS.maxNumFaces!;
    if (count <= shared && !this.expandedFaces) return;
    this.expandedFaces = count > shared;
    this.pooled?.mesh.setOptions({ maxNumFaces: Math.max(shared, count) });
  }

  private receive(faces: FaceLandmark[][] | undefined): void {
    const now = performance.now();
    const elapsed = now - this.frame.capturedTs;
    perfDev.record('faceInferenceLatencyMs', elapsed);
    const smooth = (previous: number, next: number) =>
      previous ? previous * 0.7 + next * 0.3 : next;
    this.inferenceMs = smooth(this.inferenceMs, elapsed);
    if (this.lastResultTs) {
      this.resultIntervalMs = smooth(
        this.resultIntervalMs,
        // A pause is not a slow result.
        Math.min(1000, now - this.lastResultTs),
      );
    }
    this.lastResultTs = now;
    this.failures = 0;
    this.onResult({ faces: faces ?? [], ...this.frame });
  }

  /** Live preview: analyze this frame if the previous one is done and due. */
  offer(
    video: HTMLVideoElement,
    intervalMs: number,
    profile: Partial<RenderProfile> | null,
  ): void {
    if (!this.pooled || this.running) return;
    const gap = adaptiveInferenceInterval(
      intervalMs,
      this.inferenceMs,
      this.pooled.mesh.blocking !== false,
    );
    if (performance.now() - this.lastStartTs < gap - INTERVAL_TOLERANCE_MS)
      return;
    void this.analyze(video, profile);
  }

  /** Analyze exactly this frame; settles after its result was delivered. */
  async analyze(
    video: HTMLVideoElement,
    profile: Partial<RenderProfile> | null,
  ): Promise<void> {
    await this.running;
    const { pooled } = this;
    if (!this.ready || !pooled || !video || video.readyState < 2) return;
    this.lastStartTs = performance.now();
    this.frame = {
      aspect:
        video.videoWidth > 0 && video.videoHeight > 0
          ? video.videoWidth / video.videoHeight
          : 1,
      capturedTs: this.lastStartTs,
    };
    perfDev.count('faceInferences');
    const image =
      prepareFaceMeshInput(video, this.buffer, {
        maxEdge: profile?.faceAnalysisMaxEdge || 640,
      }) ?? video;
    this.running = pooled.mesh
      .send({ image })
      .catch((error: unknown) => {
        if (this.pooled !== pooled) return;
        console.warn('FaceMesh: no se pudo analizar el cuadro.', error);
        if (++this.failures < MAX_FAILURES) return;
        this.ready = false;
        this.error = error;
        this.onFailure(error);
      })
      .finally(() => {
        this.running = null;
      });
    await this.running;
  }

  dispose(): void {
    const { pooled } = this;
    this.pooled = null;
    this.ready = false;
    if (!pooled) return;
    if (this.expandedFaces) pooled.mesh.setOptions({ ...FACE_MESH_SETTINGS });
    releaseFaceMesh(pooled);
  }
}
