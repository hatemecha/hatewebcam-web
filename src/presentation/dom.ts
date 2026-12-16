export function targetElement(event: Event): Element | null {
  return event.target instanceof Element ? event.target : null;
}

function element<T extends HTMLElement = HTMLElement>(selector: string) {
  return document.querySelector<T>(selector);
}

function required<T extends HTMLElement = HTMLElement>(selector: string): T {
  const reference = element<T>(selector);
  if (!reference) throw new Error('HateWebcam: falta el elemento ' + selector);
  return reference;
}

export interface WebcamDom {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  videoEl: HTMLVideoElement;
  previewWrapper: HTMLElement | null;
}

export function readWebcamDom(): WebcamDom {
  required('#btnToggleCamera');
  required('#cameraSelect');
  const canvas = required<HTMLCanvasElement>('#previewCanvas');
  const ctx =
    canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
  if (!ctx) throw new Error('HateWebcam: no se pudo iniciar el contexto 2D.');
  return {
    canvas,
    ctx,
    videoEl: required<HTMLVideoElement>('#videoElement'),
    previewWrapper: element('#previewWrapper'),
  };
}

export interface EditorDom extends WebcamDom {
  videoTimelineEl: HTMLElement | null;
  timelineTrackArea: HTMLElement | null;
  timelineTrim: HTMLElement;
  timelineTrimStartHandle: HTMLButtonElement;
  timelineTrimEndHandle: HTMLButtonElement;
  timelinePlayhead: HTMLElement;
  timelineSelection: HTMLElement | null;
  timelineItems: HTMLElement | null;
  timelineEffectPalette: HTMLElement | null;
  timelineViewport: HTMLElement | null;
  timelineScroll: HTMLElement | null;
  timelineTimeRuler: HTMLElement | null;
  timelineVideoClip: HTMLElement | null;
  timelineTrimOutsideStart: HTMLElement | null;
  timelineTrimOutsideEnd: HTMLElement | null;
  timelinePlayheadHandle: HTMLButtonElement | null;
  timelineCutGuide: HTMLElement | null;
  videoInspector: HTMLElement | null;
  inspectorSplitter: HTMLElement | null;
  timelineSplitter: HTMLElement | null;
  visualFxInspectorHost: HTMLElement | null;
}

export function readEditorDom(preview: WebcamDom): EditorDom {
  const videoTimelineEl = element('#videoTimeline');
  return {
    ...preview,
    videoTimelineEl,
    timelineTrackArea:
      videoTimelineEl?.querySelector<HTMLElement>('.timeline-track-area') ??
      null,
    timelineTrim: required('#timelineTrim'),
    timelineTrimStartHandle: required<HTMLButtonElement>(
      '#timelineTrimStartHandle',
    ),
    timelineTrimEndHandle: required<HTMLButtonElement>(
      '#timelineTrimEndHandle',
    ),
    timelinePlayhead: required('#timelinePlayhead'),
    timelineSelection: element('#timelineSelection'),
    timelineItems: element('#timelineItems'),
    timelineEffectPalette: element('#timelineEffectPalette'),
    timelineViewport: element('#timelineViewport'),
    timelineScroll: element('#timelineScroll'),
    timelineTimeRuler: element('#timelineTimeRuler'),
    timelineVideoClip: element('#timelineVideoClip'),
    timelineTrimOutsideStart: element('#timelineTrimOutsideStart'),
    timelineTrimOutsideEnd: element('#timelineTrimOutsideEnd'),
    timelinePlayheadHandle: element<HTMLButtonElement>(
      '#timelinePlayheadHandle',
    ),
    timelineCutGuide: element('#timelineCutGuide'),
    videoInspector: element('#videoInspector'),
    inspectorSplitter: element('#inspectorSplitter'),
    timelineSplitter: element('#timelineSplitter'),
    visualFxInspectorHost: element('#visualFxInspectorHost'),
  };
}
