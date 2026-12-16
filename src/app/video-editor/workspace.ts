import { effectMeta } from './effect-meta.ts';
import {
  pushTimelineHistory,
  pushTimelineHistorySnapshot,
  updateEditorHistoryButtons,
} from './timeline-history.ts';
import {
  updateAdjustmentsClipStatus,
  updateAdjustmentsPanelState,
  setAdjustmentsContext,
  updateAdjustmentsContext,
  snapshotVideoEffectConfig,
  applyVideoEffectItemConfig,
  syncLookClipConfigNow,
} from './adjustments-panel.ts';

import { editorStatusChannel } from '../../presentation/status-channel.ts';
import { handleVideoEditorKeydown } from './editor-keyboard.ts';

import {
  clearTimelineDropTargets,
  removeTimelineDragGhost,
} from './palette-drag.ts';
import {
  updateEditorUiState,
  type EditorTool,
  type InspectorTab,
  type SourceMode,
} from '../../lib/editor/editor-state.ts';
import {
  getTimelinePresentation,
  updateTimelinePresentation,
  type TimelineClipView,
} from '../../lib/editor/timeline-presentation.ts';
import { translateCurrent } from '../../lib/i18n/translate.ts';
import type { TimelineSnapshot } from '../../domain/editor/editor-history.ts';
import { isVisualFxClipType } from '../../domain/editor/timeline-clip-types.ts';
import type { TimelineItem } from '../../domain/editor/video-timeline.ts';
import { VISUAL_SYSTEM_LABELS } from '../../media/visual-fx/config.ts';
import {
  DEFAULT_TIMELINE_EFFECT_DURATION,
  TIMELINE_TRACK_COUNT,
  type ImageSettings,
} from '../../domain/constants.ts';
import type { Detectors } from '../../media/detectors.ts';
import type { EditorDom } from '../../presentation/dom.ts';
import { ensureFaceMeshLoaded } from '../../media/face-mesh-loader.ts';
import { hideStatusLater, showStatus } from '../../presentation/feedback.ts';
import { formatDurationDetailed } from '../../domain/media-format.ts';
import type { WebcamPreferences } from '../webcam-preferences.ts';
import {
  clamp,
  type QuickDetectorSettings,
} from '../../domain/webcam-settings.ts';
import { normalizeClipAutomation } from './look-config.ts';
import type { VideoEditorSession } from './session.ts';
import { TimelineInteraction } from './timeline-interaction.ts';

export type SplitterAxis = 'horizontal' | 'vertical';
export type TimelineBounds = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;
interface ClipPlacement {
  type: string;
  startTime: number;
  endTime: number;
  edge?: 'move' | 'start' | 'end';
  itemId?: string;
}
interface ClipInsertion {
  type: string;
  anchorTime: number;
  duration?: number;
}
export interface AdjustmentOptions {
  syncTool?: boolean;
  tool?: 'trim' | 'effect';
}

export interface EditorWorkspaceHost {
  sourceMode: SourceMode;
  imageSettings: ImageSettings;
  quickDetectorSettings: QuickDetectorSettings;
  detectors: Detectors;
  preferences: WebcamPreferences;
}

function visualEffectLabel(system: unknown): string {
  return typeof system === 'string' &&
    Object.hasOwn(VISUAL_SYSTEM_LABELS, system)
    ? VISUAL_SYSTEM_LABELS[system]
    : 'VISUAL FX';
}

export class EditorWorkspace {
  readonly lifetime = new AbortController();
  readonly interaction: TimelineInteraction;
  selectedVideoEffectId = '';
  selectedVideoEffectIds = new Set<string>();
  timelineZoom = 1;
  snapEnabled = true;
  timelineHistorySuspended = false;
  timelineClipboard: {
    origin: number;
    items: Pick<TimelineItem, 'type' | 'config' | 'startTime' | 'endTime'>[];
  } | null = null;
  paletteDragState: {
    type: string;
    chip: HTMLButtonElement;
    pointerId: number;
    moved: boolean;
  } | null = null;
  timelineDragGhost: HTMLElement | null = null;
  suppressPaletteClick = false;
  editorTool: EditorTool = 'select';
  inspectorTab: InspectorTab = 'project';
  adjustmentsContext = 'look';
  _adjustClipStatusKey = '';
  adjustClipStatusText = '';
  adjustClipVisible = false;
  adjustClipLive = false;
  adjustHelp = '';

  constructor(
    readonly editor: VideoEditorSession,
    readonly dom: EditorDom,
    readonly host: EditorWorkspaceHost,
  ) {
    this.interaction = new TimelineInteraction(editor, dom, this);
  }

  pushTimelineHistorySnapshot(snapshot: TimelineSnapshot | null) {
    pushTimelineHistorySnapshot(this, snapshot);
  }

  dispose() {
    this.lifetime.abort();
    this.cancelInteraction();
    this.clearTimelinePresentation();
    removeTimelineDragGhost(this);
  }

  resolveTimelineClipTimes({
    type,
    startTime,
    endTime,
    edge = 'move',
    itemId = '',
  }: ClipPlacement) {
    const minSpan = 0.05;
    let start = this.roundTimelineTime(startTime);
    let end = this.roundTimelineTime(endTime);
    const span = Math.max(minSpan, end - start);

    if (edge === 'move') {
      start = clamp(
        start,
        this.editor.timeline.trimStart,
        this.editor.timeline.trimEnd - span,
      );
      end = start + span;
    } else if (edge === 'start') {
      start = clamp(start, this.editor.timeline.trimStart, end - minSpan);
    } else {
      end = clamp(end, start + minSpan, this.editor.timeline.trimEnd);
    }

    if (this.snapEnabled) {
      const threshold = 0.12 / Math.max(1, this.timelineZoom);
      const points = [
        this.editor.timeline.trimStart,
        this.editor.timeline.trimEnd,
        this.dom.videoEl.currentTime || 0,
      ];
      this.editor.timeline.items.forEach((item) => {
        if (item.id === itemId || item.type !== type) return;
        points.push(item.startTime, item.endTime);
      });
      this.editor.timeline.markers?.forEach((marker) =>
        points.push(marker.time),
      );
      let bestDelta = threshold;
      let bestShift = 0;
      for (const point of points) {
        for (const time of edge === 'move'
          ? [start, end]
          : [edge === 'start' ? start : end]) {
          const delta = Math.abs(point - time);
          if (delta < bestDelta) {
            bestDelta = delta;
            bestShift = point - time;
          }
        }
      }
      if (bestShift) {
        if (edge === 'move') {
          start += bestShift;
          end += bestShift;
        } else if (edge === 'start') {
          start += bestShift;
        } else {
          end += bestShift;
        }
      }
    }

    if (edge === 'move') {
      start = clamp(
        start,
        this.editor.timeline.trimStart,
        this.editor.timeline.trimEnd - span,
      );
      end = start + span;
    } else {
      start = clamp(
        start,
        this.editor.timeline.trimStart,
        this.editor.timeline.trimEnd - minSpan,
      );
      end = clamp(end, start + minSpan, this.editor.timeline.trimEnd);
    }
    return {
      startTime: this.roundTimelineTime(start),
      endTime: this.roundTimelineTime(end),
    };
  }

  getTimelineIntervalPoints() {
    const points = [
      this.editor.timeline.trimStart,
      this.editor.timeline.trimEnd,
      ...(this.editor.timeline.markers || []).map((marker) => marker.time),
    ]
      .filter(
        (time) =>
          Number.isFinite(Number(time)) &&
          time >= this.editor.timeline.trimStart &&
          time <= this.editor.timeline.trimEnd,
      )
      .sort((a, b) => a - b);
    return [...new Set(points.map((time) => this.roundTimelineTime(time)))];
  }

  resolveTimelineInsertionTimes({
    type,
    anchorTime,
    duration = DEFAULT_TIMELINE_EFFECT_DURATION,
  }: ClipInsertion) {
    const minSpan = 0.05;
    const points = this.getTimelineIntervalPoints();
    if (points.length >= 3) {
      const time = this.snapTimelineTime(anchorTime);
      const index = points.findIndex(
        (point, pointIndex) => time >= point && time < points[pointIndex + 1],
      );
      const startIndex = index === -1 ? points.length - 2 : index;
      const startTime = points[startIndex];
      const endTime = points[startIndex + 1];
      if (endTime - startTime >= minSpan) return { startTime, endTime };
    }
    const span = Math.max(
      minSpan,
      Math.min(
        duration,
        this.editor.timeline.trimEnd - this.editor.timeline.trimStart,
      ),
    );
    return this.resolveTimelineClipTimes({
      type,
      startTime: anchorTime,
      endTime: anchorTime + span,
      edge: 'move',
    });
  }

  async addTimelineEffectClip(
    type: string | undefined,
    anchorTime: number,
    duration = DEFAULT_TIMELINE_EFFECT_DURATION,
  ) {
    const meta = effectMeta(type);
    if (!type || !this.editor.source?.file || !meta) return null;
    const placed = this.resolveTimelineInsertionTimes({
      type,
      anchorTime,
      duration,
    });
    const { startTime, endTime } = placed;
    if (endTime <= startTime) {
      showStatus(
        editorStatusChannel,
        translateCurrent('No hay espacio libre en esa pista.'),
        'error',
      );
      return null;
    }
    try {
      pushTimelineHistory(this);
      const saved = this.editor.timeline.upsert({
        id: crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`,
        type,
        startTime,
        endTime,
        config: snapshotVideoEffectConfig(this, type),
      });
      if (type === 'face' || type === 'blink') {
        try {
          await ensureFaceMeshLoaded();
        } catch (err) {
          console.warn('Detector preload failed:', err);
        }
      }
      if (isVisualFxClipType(type)) await this.editor.visualFx?.ensureEffect();
      this.selectVideoEffect(saved.id);
      void this.editor?.timelineEffects.sync(true);
      showStatus(
        editorStatusChannel,
        `${translateCurrent(meta.label)} ${translateCurrent('agregado.')}`,
        'success',
      );
      hideStatusLater(editorStatusChannel, 1200);
      this.setInspectorTab('adjust');
      return saved;
    } catch (err) {
      showStatus(
        editorStatusChannel,
        err instanceof Error ? err.message : String(err),
        'error',
      );
      return null;
    }
  }

  selectVideoEffect(id: string) {
    syncLookClipConfigNow(this);
    this.selectedVideoEffectId = id || '';
    this.selectedVideoEffectIds = new Set(id ? [id] : []);
    const item = this.editor.timeline.items.find(
      (candidate) => candidate.id === this.selectedVideoEffectId,
    );
    if (item) {
      applyVideoEffectItemConfig(this, item);
      if (isVisualFxClipType(item.type)) {
        const t = this.dom.videoEl?.currentTime || 0;
        if (t < item.startTime || t >= item.endTime) {
          void this.editor.transport.seek(
            Math.min(item.endTime - 0.05, item.startTime + 0.05),
          );
        }
      }
    }
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    updateAdjustmentsPanelState(this);
    this.updateEffectTrackHighlight();
    this.updateTimelineHint();
    if (item) this.setInspectorTab('effect');
  }

  snapTimelineTime(time: number) {
    if (!this.snapEnabled) return time;
    const points = new Set([
      this.editor.timeline.trimStart,
      this.editor.timeline.trimEnd,
      this.dom.videoEl.currentTime || 0,
    ]);
    if (typeof this.editor.timeline.getSnapPoints === 'function') {
      this.editor.timeline
        .getSnapPoints()
        .forEach((point) => points.add(point));
    } else {
      this.editor.timeline.items.forEach((item) => {
        points.add(item.startTime);
        points.add(item.endTime);
      });
      this.editor.timeline.markers?.forEach((marker) =>
        points.add(marker.time),
      );
    }
    let closest = time;
    let minDelta = 0.12 / Math.max(1, this.timelineZoom);
    points.forEach((point) => {
      const delta = Math.abs(point - time);
      if (delta < minDelta) {
        minDelta = delta;
        closest = point;
      }
    });
    return closest;
  }

  renderVideoTimeline() {
    const { trimStart, trimEnd } = this.editor.timeline;
    updateEditorUiState({ trimStart, trimEnd });
    if (
      !this.dom.timelineItems ||
      !this.dom.videoTimelineEl ||
      !this.dom.timelineTrackArea
    )
      return;
    this.dom.videoTimelineEl.style.setProperty(
      '--timeline-track-count',
      String(this.getTimelineTrackCount()),
    );
    const duration = Math.max(0.001, this.editor.timeline.duration);
    const percent = (time: number) =>
      `${clamp((time / duration) * 100, 0, 100)}%`;

    if (this.dom.timelineVideoClip) {
      this.dom.timelineVideoClip.style.left = '0';
      this.dom.timelineVideoClip.style.width = '100%';
    }
    this.dom.timelineTrim.style.left = percent(this.editor.timeline.trimStart);
    this.dom.timelineTrim.style.width = percent(
      this.editor.timeline.trimEnd - this.editor.timeline.trimStart,
    );
    this.dom.timelineTrimStartHandle.style.left = percent(
      this.editor.timeline.trimStart,
    );
    this.dom.timelineTrimEndHandle.style.left = percent(
      this.editor.timeline.trimEnd,
    );
    if (this.dom.timelineTrimOutsideStart) {
      this.dom.timelineTrimOutsideStart.style.width = percent(
        this.editor.timeline.trimStart,
      );
    }
    if (this.dom.timelineTrimOutsideEnd) {
      this.dom.timelineTrimOutsideEnd.style.left = percent(
        this.editor.timeline.trimEnd,
      );
      this.dom.timelineTrimOutsideEnd.style.width = percent(
        duration - this.editor.timeline.trimEnd,
      );
    }

    this.dom.timelinePlayhead.style.left = percent(
      this.dom.videoEl.currentTime || 0,
    );

    updateTimelinePresentation({
      markers: this.editor.timeline.markers.map((marker) => ({
        id: marker.id,
        time: marker.time,
        kind: marker.kind || 'manual',
        source: marker.source || 'user',
        left: percent(marker.time),
        title: `${marker.label || 'Marcador'} ${formatDurationDetailed(marker.time)}`,
      })),
      clips: this.editor.timeline.items.map((item) =>
        this.getTimelineClipView(item),
      ),
    });
    this.renderTimelineRuler();
    this.updateEffectTrackHighlight();
    this.editor.editAssist?.updateUI();
  }

  getSelectedVideoEffectItems() {
    const ids = this.selectedVideoEffectIds?.size
      ? this.selectedVideoEffectIds
      : new Set(this.selectedVideoEffectId ? [this.selectedVideoEffectId] : []);
    return this.editor.timeline.items.filter((item) => ids.has(item.id));
  }

  deleteSelectedVideoEffect() {
    const items = this.getSelectedVideoEffectItems();
    if (!items.length) return;
    pushTimelineHistory(this);
    items.forEach((item) => this.editor.timeline.remove(item.id));
    this.selectedVideoEffectId = '';
    this.selectedVideoEffectIds = new Set();
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    updateAdjustmentsPanelState(this);
    void this.editor?.timelineEffects.sync(true);
  }

  applyVideoTrim(
    start = this.editor.timeline.trimStart,
    end = this.editor.timeline.trimEnd,
  ): void {
    if (!this.editor.source.file) return;
    try {
      this.editor.timeline.setTrim(start, end);
      this.dom.videoEl.currentTime = clamp(
        this.dom.videoEl.currentTime,
        this.editor.timeline.trimStart,
        this.editor.timeline.trimEnd,
      );
      this.renderVideoTimeline();
      this.editor.exporter.updateVideoEditorUI();
    } catch (error) {
      showStatus(
        editorStatusChannel,
        error instanceof Error ? error.message : String(error),
        'error',
      );
    }
  }

  setTrimBoundary(
    edge: 'start' | 'end',
    time = this.dom.videoEl.currentTime,
  ): number {
    const { trimStart, trimEnd } = this.editor.timeline;
    pushTimelineHistory(this);
    this.applyVideoTrim(
      edge === 'start' ? time : trimStart,
      edge === 'end' ? time : trimEnd,
    );
    return edge === 'start'
      ? this.editor.timeline.trimStart
      : this.editor.timeline.trimEnd;
  }

  getSelectedVideoEffectItem() {
    return (
      this.editor.timeline.items.find(
        (candidate) => candidate.id === this.selectedVideoEffectId,
      ) || null
    );
  }

  isPlayheadInSelectedClip() {
    const item = this.getSelectedVideoEffectItem();
    if (!item || !this.editor.source?.file) return false;
    const time = this.dom.videoEl.currentTime || 0;
    return time >= item.startTime && time < item.endTime;
  }

  getSelectedAutomationMode() {
    return normalizeClipAutomation(
      this.getSelectedVideoEffectItem()?.config.automation,
    );
  }

  commitSelectedEffectTiming(edge: 'start' | 'end', value: number): number {
    const item = this.getSelectedVideoEffectItem();
    if (!item) return 0;
    const { trimStart, trimEnd } = this.editor.timeline;
    const minSpan = 0.05;
    const startTime = clamp(
      edge === 'start' ? value || 0 : item.startTime,
      trimStart,
      trimEnd - minSpan,
    );
    const endTime = clamp(
      edge === 'end' ? value || 0 : item.endTime,
      startTime + minSpan,
      trimEnd,
    );
    try {
      pushTimelineHistory(this);
      const updated = this.editor.timeline.upsert({
        ...item,
        startTime,
        endTime,
      });
      this.selectVideoEffect(updated.id);
      void this.editor.timelineEffects.sync(true);
      return edge === 'start' ? updated.startTime : updated.endTime;
    } catch (error) {
      showStatus(
        editorStatusChannel,
        error instanceof Error ? error.message : String(error),
        'error',
      );
      this.updateVideoEffectInspector();
      return edge === 'start' ? item.startTime : item.endTime;
    }
  }

  roundTimelineTime(time: unknown) {
    return Math.round((Number(time) || 0) * 1000) / 1000;
  }

  toggleVideoEffectSelection(id: string) {
    if (!id) return;
    this.selectedVideoEffectIds ||= new Set();
    if (this.selectedVideoEffectIds.has(id))
      this.selectedVideoEffectIds.delete(id);
    else this.selectedVideoEffectIds.add(id);
    this.selectedVideoEffectId = this.selectedVideoEffectIds.has(id)
      ? id
      : this.selectedVideoEffectIds.values().next().value || '';
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    updateAdjustmentsPanelState(this);
    this.updateEffectTrackHighlight();
  }

  selectVideoEffectsByType(type: string) {
    if (!type || !this.editor.source?.file) return;
    const ids = this.editor.timeline.items
      .filter((item) => item.type === type)
      .map((item) => item.id);
    if (!ids.length) return;
    this.selectedVideoEffectIds = new Set(ids);
    this.selectedVideoEffectId = ids[0];
    const item = this.getSelectedVideoEffectItem();
    if (item) {
      applyVideoEffectItemConfig(this, item);
    }
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    updateAdjustmentsPanelState(this);
    this.updateEffectTrackHighlight();
    this.setInspectorTab('effect');
  }

  selectAllVideoEffects() {
    this.selectedVideoEffectIds = new Set(
      this.editor.timeline.items.map((item) => item.id),
    );
    this.selectedVideoEffectId = this.editor.timeline.items[0]?.id || '';
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    updateAdjustmentsPanelState(this);
    this.updateEffectTrackHighlight();
  }

  publishClip(
    item: TimelineItem | null,
    startTime = item?.startTime ?? 0,
    endTime = item?.endTime ?? 0,
  ): void {
    const meta = effectMeta(item?.type);
    updateEditorUiState({
      clip: item
        ? {
            type: item.type,
            label: `${meta?.trackLabel || item.type} · ${meta?.label || item.type}`,
            startTime,
            endTime,
            automation: normalizeClipAutomation(item.config.automation),
          }
        : null,
    });
  }

  updateVideoEffectInspector() {
    this.publishClip(this.getSelectedVideoEffectItem());
    this.editor.visualFx?.updateInspector();
  }

  commitSelectedEffectAutomation(value: string) {
    const item = this.getSelectedVideoEffectItem();
    if (!item) return;
    pushTimelineHistory(this);
    this.editor.timeline.upsert({
      ...item,
      config: {
        ...item.config,
        automation: normalizeClipAutomation(value),
      },
    });
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    void this.editor.timelineEffects.sync(true);
  }

  openSelectedClipAdjustments(): void {
    const item = this.getSelectedVideoEffectItem();
    if (item) this.openAdjustmentsForContext(item.type);
  }

  updateTimelineClipboardStatus(message = '') {
    updateEditorUiState({ clipboardStatus: message });
  }

  openAdjustmentsForContext(
    context: string | undefined,
    options: AdjustmentOptions = {},
  ) {
    if (this.host.sourceMode !== 'video') return;
    setAdjustmentsContext(this, context, options);
    this.setInspectorTab('adjust');
  }

  openTrack(
    context: string,
    type?: string,
    tool?: 'trim' | 'effect',
    extendSelection = false,
  ): void {
    if (type && !extendSelection) this.selectVideoEffectsByType(type);
    this.openAdjustmentsForContext(context, {
      syncTool: Boolean(tool),
      tool,
    });
  }

  updateEffectTrackHighlight(activeType: string | null = null) {
    updateEditorUiState({
      targetTrack:
        activeType ||
        this.paletteDragState?.type ||
        this.getSelectedVideoEffectItem()?.type ||
        null,
    });
  }

  setInspectorTab(tabName: InspectorTab) {
    this.inspectorTab = tabName;
    updateEditorUiState({ inspectorTab: tabName });
    if (tabName === 'adjust' && this.host.sourceMode === 'video') {
      updateAdjustmentsPanelState(this);
    }
  }

  setEditorTool(tool: EditorTool) {
    this.editorTool = tool;
    document.body.dataset.editorTool = tool;
    updateEditorUiState({ tool });
    this.updateTimelineHint();
    this.updateEffectTrackHighlight();
    if (tool !== 'cut') this.interaction.hideTimelineCutGuide();
    if (this.host.sourceMode === 'video' && this.inspectorTab === 'adjust') {
      updateAdjustmentsPanelState(this);
    }
  }

  setSnapEnabled(enabled: boolean): void {
    this.snapEnabled = enabled;
    updateEditorUiState({ snapEnabled: enabled });
  }

  setTimelineZoom(value: number): void {
    this.timelineZoom = clamp(Number(value) || 1, 1, 8);
    this.applyTimelineZoom();
  }

  updateTimelineHint() {
    const hints = {
      select:
        'Arrastrá para seleccionar varios, mové clips o presioná M para marcar.',
      cut: 'La línea roja marca el corte. Click sobre un clip de efecto.',
      trim: 'Arrastrá los bordes rojos en VIDEO.',
    } as const;
    updateEditorUiState({
      timelineHint: this.editor.source?.file ? hints[this.editorTool] : '',
    });
  }

  undoTimelineEdit() {
    if (!this.editor.history?.undo(this.editor.timeline)) return;
    this.selectedVideoEffectId = '';
    this.selectedVideoEffectIds = new Set();
    this.applyVideoTrim();
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    void this.editor?.timelineEffects.sync(true);
  }

  redoTimelineEdit() {
    if (!this.editor.history?.redo(this.editor.timeline)) return;
    this.selectedVideoEffectId = '';
    this.selectedVideoEffectIds = new Set();
    this.applyVideoTrim();
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    void this.editor?.timelineEffects.sync(true);
  }

  applyTimelineZoom() {
    if (!this.dom.timelineScroll || !this.dom.timelineTrackArea) return;
    const baseWidth = this.dom.timelineViewport
      ? this.dom.timelineViewport.clientWidth - 72
      : 800;
    const width = Math.max(baseWidth, baseWidth * this.timelineZoom);
    this.dom.timelineScroll.style.width = `${width + 72}px`;
    updateEditorUiState({ zoom: this.timelineZoom });
    this.renderVideoTimeline();
    this.renderTimelineRuler();
  }

  getTimelineTrackAreaBounds() {
    if (!this.dom.timelineTrackArea)
      return { left: 0, top: 0, width: 1, height: 1 };
    const rect = this.dom.timelineTrackArea.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      width: Math.max(1, rect.width),
      height: Math.max(1, rect.height),
    };
  }

  renderTimelineRuler() {
    if (!this.dom.timelineTimeRuler || !this.dom.timelineTrackArea) return;
    const duration = Math.max(0.001, this.editor.timeline.duration);
    const width = this.dom.timelineTrackArea.offsetWidth;
    updateTimelinePresentation({
      ruler: this.editor.timelineView.getRulerPresentation(duration, width),
    });
  }

  getTimelineTrackCount() {
    return TIMELINE_TRACK_COUNT;
  }

  getTimelineRowStyle(rowIndex: number) {
    const count = this.getTimelineTrackCount();
    return {
      top: `calc(${rowIndex} * 100% / ${count})`,
      height: `calc(100% / ${count})`,
    };
  }

  getTimelineClipView(item: TimelineItem): TimelineClipView {
    const meta = effectMeta(item.type) || {
      trackLabel: item.type,
      row: 1,
    };
    const duration = Math.max(0.001, this.editor.timeline.duration);
    const percent = (time: number) =>
      `${clamp((time / duration) * 100, 0, 100)}%`;
    return {
      id: item.id,
      type: item.type,
      label: isVisualFxClipType(item.type)
        ? visualEffectLabel(item.config.system)
        : meta.trackLabel,
      selected:
        item.id === this.selectedVideoEffectId ||
        this.selectedVideoEffectIds.has(item.id),
      left: percent(item.startTime),
      width: percent(item.endTime - item.startTime),
      ...this.getTimelineRowStyle(meta.row),
    };
  }

  beginClipDrag(event: PointerEvent, id: string): void {
    const item = this.editor.timeline.items.find((entry) => entry.id === id);
    if (item) this.interaction.beginTimelineDrag(event, item);
  }

  publishTimelineSelection(): void {
    updateTimelinePresentation({
      clips: getTimelinePresentation().clips.map((clip) => ({
        ...clip,
        selected: this.selectedVideoEffectIds.has(clip.id),
      })),
    });
  }

  setTimelineDragging(id: string | null): void {
    updateTimelinePresentation({ draggingId: id });
  }

  previewTimelineClip(
    item: TimelineItem,
    startTime: number,
    endTime: number,
  ): void {
    updateTimelinePresentation({
      clips: getTimelinePresentation().clips.map((clip) =>
        clip.id === item.id
          ? this.getTimelineClipView({ ...item, startTime, endTime })
          : clip,
      ),
    });
  }

  clearTimelinePresentation(): void {
    updateTimelinePresentation({
      clips: [],
      markers: [],
      ruler: { width: null, ticks: [] },
      draggingId: null,
    });
  }

  toggleTimelineMarkerAtPlayhead() {
    if (
      !this.editor.source?.file ||
      typeof this.editor.timeline.toggleMarker !== 'function'
    )
      return;
    const threshold = 0.08 / Math.max(1, this.timelineZoom);
    pushTimelineHistory(this);
    const result = this.editor.timeline.toggleMarker(
      this.dom.videoEl.currentTime || this.editor.timeline.trimStart,
      threshold,
    );
    this.renderVideoTimeline();
    showStatus(
      editorStatusChannel,
      translateCurrent(
        result.action === 'added'
          ? 'Marcador agregado.'
          : 'Marcador eliminado.',
      ),
      'success',
    );
    hideStatusLater(editorStatusChannel, 900);
    this.updateTimelineHint();
  }

  getTimelineTime(clientX: number) {
    return this.snapTimelineTime(this.getTimelineRawTime(clientX));
  }

  getTimelineRawTime(clientX: number) {
    const bounds = this.getTimelineTrackAreaBounds();
    const ratio = clamp((clientX - bounds.left) / bounds.width, 0, 1);
    return ratio * this.editor.timeline.duration;
  }

  selectVideoEffectsInRect(
    left: number,
    right: number,
    top: number,
    bottom: number,
    bounds: TimelineBounds,
  ) {
    const start = (left / bounds.width) * this.editor.timeline.duration;
    const end = (right / bounds.width) * this.editor.timeline.duration;
    // Rows are counted like the rest of the timeline: row 0 is VIDEO and the
    // effect rows start at 1, so every track is height / trackCount tall.
    const rowHeight = bounds.height / this.getTimelineTrackCount();
    const ids = this.editor.timeline.items
      .filter((item) => {
        const row = effectMeta(item.type)?.row || 1;
        const rowTop = row * rowHeight;
        const rowBottom = rowTop + rowHeight;
        return (
          item.startTime <= end &&
          item.endTime >= start &&
          rowBottom >= top &&
          rowTop <= bottom
        );
      })
      .map((item) => item.id);
    this.selectedVideoEffectIds = new Set(ids);
    this.selectedVideoEffectId = ids[0] || '';
    this.renderVideoTimeline();
    this.updateVideoEffectInspector();
    updateAdjustmentsPanelState(this);
    this.updateEffectTrackHighlight();
    if (ids.length) this.setInspectorTab('effect');
  }

  splitTimelineEffectClipAtEvent(
    event: PointerEvent | MouseEvent,
    item: TimelineItem,
  ) {
    try {
      const time = this.getTimelineTime(event.clientX);
      if (time <= item.startTime + 0.05 || time >= item.endTime - 0.05)
        throw new Error('Elegí un punto dentro del clip.');
      pushTimelineHistory(this);
      const [, right] = this.editor.timeline.split(item.id, time);
      this.selectedVideoEffectIds = new Set([right.id]);
      this.selectedVideoEffectId = right.id;
      this.renderVideoTimeline();
      this.updateVideoEffectInspector();
      updateAdjustmentsPanelState(this);
      this.updateEffectTrackHighlight();
      void this.editor?.timelineEffects.sync(true);
    } catch (err) {
      showStatus(
        editorStatusChannel,
        err instanceof Error ? err.message : String(err),
        'error',
      );
    }
  }

  splitAllEffectsAtMarkers() {
    if (!this.editor.source?.file || this.editor.exportSession?.active) return;
    const times = Array.from(
      new Set(
        (this.editor.timeline.markers || [])
          .map((marker) => this.roundTimelineTime(marker.time))
          .filter(
            (time) =>
              time > this.editor.timeline.trimStart &&
              time < this.editor.timeline.trimEnd,
          ),
      ),
    ).sort((a, b) => a - b);
    if (!times.length) {
      showStatus(
        editorStatusChannel,
        'No hay marcadores para cortar.',
        'error',
      );
      return;
    }

    const hasCuts = times.some((time) =>
      this.editor.timeline.items.some(
        (item) => time > item.startTime + 0.05 && time < item.endTime - 0.05,
      ),
    );
    if (!hasCuts) {
      showStatus(
        editorStatusChannel,
        'Ningún efecto cruza esos marcadores.',
        'error',
      );
      return;
    }

    let cuts = 0;
    try {
      pushTimelineHistory(this);
      times.forEach((time) => {
        [...this.editor.timeline.items].forEach((item) => {
          const current = this.editor.timeline.items.find(
            (candidate) => candidate.id === item.id,
          );
          if (
            current &&
            time > current.startTime + 0.05 &&
            time < current.endTime - 0.05
          ) {
            this.editor.timeline.split(current.id, time);
            cuts += 1;
          }
        });
      });
      if (!cuts) throw new Error('Ningún efecto cruza esos marcadores.');
      this.selectedVideoEffectIds = new Set();
      this.selectedVideoEffectId = '';
      this.renderVideoTimeline();
      this.updateVideoEffectInspector();
      updateAdjustmentsPanelState(this);
      this.updateEffectTrackHighlight();
      void this.editor?.timelineEffects.sync(true);
      showStatus(editorStatusChannel, `Cortes creados: ${cuts}.`, 'success');
      hideStatusLater(editorStatusChannel, 1200);
    } catch (err) {
      showStatus(
        editorStatusChannel,
        err instanceof Error ? err.message : String(err),
        'error',
      );
    }
  }

  cancelInteraction(): void {
    const gestureInProgress = this.interaction.cancel();
    const drag = this.paletteDragState;
    this.paletteDragState = null;
    if (drag) {
      drag.chip.classList.remove('is-dragging');
      if (drag.chip.hasPointerCapture(drag.pointerId))
        drag.chip.releasePointerCapture(drag.pointerId);
    }
    removeTimelineDragGhost(this);
    clearTimelineDropTargets(this);
    this.dom.timelineSelection?.classList.remove('is-active');
    this.setTimelineDragging(null);
    if (gestureInProgress && this.editor.source.file) {
      this.renderVideoTimeline();
      this.updateVideoEffectInspector();
    }
  }

  enterVideo(): void {
    this.host.preferences.setAdvancedOptionsVisible(true);
    updateAdjustmentsPanelState(this);
    this.setEditorTool('select');
    this.setInspectorTab('project');
    this.applyTimelineZoom();
    this.host.preferences.publishWebcamPanel();
  }

  leaveVideo(): void {
    this.cancelInteraction();
    updateEditorUiState({ adjustTrack: null });
    const cfg = this.host.preferences.loadConfig();
    this.host.preferences.setAdvancedOptionsVisible(!!cfg.showAdvancedOptions);
    this.host.preferences.publishWebcamPanel();
  }

  resetSelection(): void {
    this.selectedVideoEffectId = '';
    this.selectedVideoEffectIds.clear();
    this.timelineClipboard = null;
    this.updateTimelineClipboardStatus();
  }

  resetTimeline(): void {
    this.cancelInteraction();
    updateEditorHistoryButtons(this);
    this.timelineZoom = 1;
    updateEditorUiState({
      zoom: 1,
      trimStart: 0,
      trimEnd: 0,
      clip: null,
      targetTrack: null,
    });
    this.resetSelection();
    this.clearTimelinePresentation();
  }

  refreshLocale(): void {
    this._adjustClipStatusKey = '';
    updateAdjustmentsContext(this);
    updateAdjustmentsClipStatus(this);
    this.updateTimelineHint();
  }

  // Editor-only listeners are attached when the lazy editor chunk loads.
  addPaletteClip(type: string): void {
    if (
      this.suppressPaletteClick ||
      !this.editor.source.file ||
      this.editor.exportSession.active
    )
      return;
    void this.addTimelineEffectClip(
      type,
      this.dom.videoEl.currentTime || this.editor.timeline.trimStart,
    );
  }

  bindVideoEditorEvents() {
    const { signal } = this.lifetime;
    if (this.dom.timelineViewport) {
      this.dom.timelineViewport.addEventListener(
        'wheel',
        (event) => {
          if (!event.ctrlKey || this.host.sourceMode !== 'video') return;
          event.preventDefault();
          this.setTimelineZoom(
            this.timelineZoom + (event.deltaY < 0 ? 0.25 : -0.25),
          );
        },
        { passive: false, signal },
      );
    }
    document.addEventListener(
      'keydown',
      (event: KeyboardEvent) => handleVideoEditorKeydown(this, event),
      { signal },
    );
    window.addEventListener(
      'resize',
      () => {
        if (this.host.sourceMode === 'video') this.applyTimelineZoom();
      },
      { signal },
    );
    this.interaction.bind(signal);
  }
}
