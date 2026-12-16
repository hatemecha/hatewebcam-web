/** Render-ready timeline state, kept independent of Svelte for Node tests. */
export interface TimelineClipView {
  id: string;
  type: string;
  label: string;
  selected: boolean;
  left: string;
  width: string;
  top: string;
  height: string;
}

export interface TimelineMarkerView {
  id: string;
  time: number;
  kind: string;
  source: string;
  left: string;
  title: string;
}

export interface TimelineRulerView {
  width: string | null;
  ticks: { time: number; left: string; label: string; end: boolean }[];
}

interface TimelinePresentation {
  clips: TimelineClipView[];
  markers: TimelineMarkerView[];
  ruler: TimelineRulerView;
  draggingId: string | null;
}

let state: TimelinePresentation = {
  clips: [],
  markers: [],
  ruler: { width: null, ticks: [] },
  draggingId: null,
};

const listeners = new Set<(value: TimelinePresentation) => void>();

export function getTimelinePresentation(): TimelinePresentation {
  return state;
}

export function updateTimelinePresentation(
  patch: Partial<TimelinePresentation>,
): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener(state);
}

export function subscribeTimelinePresentation(
  listener: (value: TimelinePresentation) => void,
): () => void {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}
