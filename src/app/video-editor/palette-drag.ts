import { effectMeta } from './effect-meta.ts';
import { targetElement } from '../../presentation/dom.ts';
import { editorStatusChannel } from '../../presentation/status-channel.ts';

import {
  DEFAULT_TIMELINE_EFFECT_DURATION,
  TIMELINE_EFFECT_META,
} from '../../domain/constants.ts';

import { hideStatusLater, showStatus } from '../../presentation/feedback.ts';

import { clamp } from '../../domain/webcam-settings.ts';

import type { EditorWorkspace } from './workspace.ts';

function getTimelineRowFromClientY(ws: EditorWorkspace, clientY: number) {
  if (!ws.dom.timelineTrackArea) return null;
  const bounds = ws.dom.timelineTrackArea.getBoundingClientRect();
  if (clientY < bounds.top || clientY > bounds.bottom) return null;
  const ratio = clamp((clientY - bounds.top) / bounds.height, 0, 0.999);
  const row = Math.floor(ratio * ws.getTimelineTrackCount());
  if (row <= 0) return null;
  return (
    Object.entries(TIMELINE_EFFECT_META).find(
      ([, meta]) => meta.row === row,
    )?.[0] || null
  );
}

export function clearTimelineDropTargets(ws: EditorWorkspace) {
  ws.dom.videoTimelineEl
    ?.querySelectorAll('.timeline-track-effects.is-drop-target')
    .forEach((track) => {
      track.classList.remove('is-drop-target');
    });
}

function setTimelineDropTarget(ws: EditorWorkspace, type: string | null) {
  clearTimelineDropTargets(ws);
  if (!type || !ws.dom.videoTimelineEl) return;
  const track = ws.dom.videoTimelineEl.querySelector(
    `.timeline-track-effects[data-track="${type}"]`,
  );
  track?.classList.add('is-drop-target');
}

function updateTimelineDragGhost(
  ws: EditorWorkspace,
  clientX: number,
  clientY: number,
  label: string,
  type: string | null = null,
) {
  ws.timelineDragGhost = ws.editor.timelineView.ensureDragGhost(document.body);
  ws.timelineDragGhost.textContent = label;
  ws.timelineDragGhost.dataset.type = type || '';
  const rowType = getTimelineRowFromClientY(ws, clientY);
  if (type && rowType && ws.dom.timelineTrackArea) {
    const bounds = ws.dom.timelineTrackArea.getBoundingClientRect();
    const rawTime = ws.getTimelineRawTime(clientX);
    const { startTime, endTime } = ws.resolveTimelineInsertionTimes({
      type,
      anchorTime: rawTime,
      duration: DEFAULT_TIMELINE_EFFECT_DURATION,
    });
    const duration = Math.max(0.001, ws.editor.timeline.duration);
    const row = effectMeta(type)?.row || 1;
    const rowSize = bounds.height / ws.getTimelineTrackCount();
    ws.timelineDragGhost.classList.add('is-timeline-preview');
    ws.timelineDragGhost.style.left = `${bounds.left + (startTime / duration) * bounds.width}px`;
    ws.timelineDragGhost.style.top = `${bounds.top + row * rowSize}px`;
    ws.timelineDragGhost.style.width = `${Math.max(12, ((endTime - startTime) / duration) * bounds.width)}px`;
    ws.timelineDragGhost.style.height = `${rowSize}px`;
    return;
  }
  ws.timelineDragGhost.classList.remove('is-timeline-preview');
  ws.timelineDragGhost.style.left = `${clientX}px`;
  ws.timelineDragGhost.style.top = `${clientY}px`;
  ws.timelineDragGhost.style.width = '';
  ws.timelineDragGhost.style.height = '';
}

export function removeTimelineDragGhost(ws: EditorWorkspace) {
  ws.editor.timelineView.removeDragGhost();
  ws.timelineDragGhost = null;
}

export function finishPaletteDrag(
  ws: EditorWorkspace,
  event: PointerEvent,
  commit = true,
) {
  const drag = ws.paletteDragState;
  if (!drag || drag.pointerId !== event.pointerId) return;
  ws.paletteDragState = null;
  const { chip, type, moved } = drag;
  chip?.classList.remove('is-dragging');
  if (chip?.hasPointerCapture?.(event.pointerId))
    chip.releasePointerCapture(event.pointerId);
  removeTimelineDragGhost(ws);
  clearTimelineDropTargets(ws);
  ws.updateEffectTrackHighlight();
  if (moved) {
    ws.suppressPaletteClick = true;
    setTimeout(() => {
      ws.suppressPaletteClick = false;
    }, 0);
  }
  if (!commit || !moved || !ws.editor.source?.file) return;
  if (!getTimelineRowFromClientY(ws, event.clientY)) {
    showStatus(
      editorStatusChannel,
      'Soltá el efecto sobre la timeline.',
      'warning',
    );
    hideStatusLater(editorStatusChannel, 1800);
    return;
  }
  void ws.addTimelineEffectClip(type, ws.getTimelineTime(event.clientX));
}

export function bindTimelinePaletteDrag(ws: EditorWorkspace) {
  const { signal } = ws.lifetime;
  if (!ws.dom.timelineEffectPalette) return;
  ws.dom.timelineEffectPalette
    .querySelectorAll<HTMLButtonElement>('.timeline-palette-chip')
    .forEach((chip) => {
      chip.addEventListener(
        'pointerdown',
        (event) => {
          if (
            ws.paletteDragState ||
            !ws.editor.source?.file ||
            ws.editor.exportSession?.active ||
            event.button !== 0 ||
            chip.disabled
          )
            return;
          event.preventDefault();
          const type = chip.dataset.effectType;
          const meta = effectMeta(type);
          if (!type || !meta) return;
          ws.paletteDragState = {
            type,
            chip,
            pointerId: event.pointerId,
            moved: false,
          };
          chip.classList.add('is-dragging');
          chip.setPointerCapture(event.pointerId);
          updateTimelineDragGhost(
            ws,
            event.clientX,
            event.clientY,
            meta.label,
            type,
          );
          setTimelineDropTarget(ws, type);
        },
        { signal },
      );
      chip.addEventListener(
        'pointermove',
        (event) => {
          if (
            !ws.paletteDragState ||
            ws.paletteDragState.chip !== chip ||
            ws.paletteDragState.pointerId !== event.pointerId
          )
            return;
          ws.paletteDragState.moved = true;
          updateTimelineDragGhost(
            ws,
            event.clientX,
            event.clientY,
            effectMeta(ws.paletteDragState.type)?.label ??
              ws.paletteDragState.type,
            ws.paletteDragState.type,
          );
          const rowType = getTimelineRowFromClientY(ws, event.clientY);
          setTimelineDropTarget(ws, rowType ? ws.paletteDragState.type : null);
        },
        { signal },
      );
      chip.addEventListener(
        'pointerup',
        (event: PointerEvent) => finishPaletteDrag(ws, event),
        {
          signal,
        },
      );
      chip.addEventListener(
        'pointercancel',
        (event: PointerEvent) => finishPaletteDrag(ws, event, false),
        { signal },
      );
      chip.addEventListener(
        'lostpointercapture',
        (event: PointerEvent) => finishPaletteDrag(ws, event, false),
        { signal },
      );
      chip.addEventListener('dragstart', (event) => event.preventDefault(), {
        signal,
      });
    });

  ws.dom.videoTimelineEl
    ?.querySelectorAll<HTMLElement>('.timeline-track-effects')
    .forEach((track) => {
      track.addEventListener(
        'dblclick',
        (event) => {
          if (
            !ws.editor.source?.file ||
            targetElement(event)?.closest('.timeline-item')
          )
            return;
          event.preventDefault();
          void ws.addTimelineEffectClip(
            track.dataset.track,
            ws.dom.videoEl.currentTime || ws.editor.timeline.trimStart,
          );
        },
        { signal },
      );
    });
}
