import {
  copySelectedVideoEffects,
  pasteVideoEffects,
} from './timeline-clipboard.ts';
import type { EditorWorkspace } from './workspace.ts';

export function handleVideoEditorKeydown(
  ws: EditorWorkspace,
  event: KeyboardEvent,
) {
  if (ws.host.sourceMode !== 'video' || ws.editor.exportSession?.active) return;
  const target = event.target;
  const tag = target instanceof HTMLElement ? target.tagName : '';
  if (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    (target instanceof HTMLElement && target.isContentEditable)
  )
    return;

  const primaryMod = event.ctrlKey || event.metaKey;
  if (primaryMod && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) ws.redoTimelineEdit();
    else ws.undoTimelineEdit();
    return;
  }
  if (primaryMod && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    ws.selectAllVideoEffects();
    return;
  }
  if (primaryMod && event.key.toLowerCase() === 'c') {
    event.preventDefault();
    copySelectedVideoEffects(ws, false);
    return;
  }
  if (primaryMod && event.key.toLowerCase() === 'x') {
    event.preventDefault();
    copySelectedVideoEffects(ws, true);
    return;
  }
  if (primaryMod && event.key.toLowerCase() === 'v') {
    event.preventDefault();
    pasteVideoEffects(ws, event.shiftKey);
    return;
  }
  if (primaryMod && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    ws.redoTimelineEdit();
    return;
  }
  if (event.key === ' ') {
    event.preventDefault();
    void ws.editor.transport.toggle();
    return;
  }
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    ws.editor.transport.jump(event.shiftKey ? -5 : -0.04);
    return;
  }
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    ws.editor.transport.jump(event.shiftKey ? 5 : 0.04);
    return;
  }
  if (event.key.toLowerCase() === 'i') {
    event.preventDefault();
    ws.setTrimBoundary('start');
    ws.setEditorTool('trim');
    return;
  }
  if (event.key.toLowerCase() === 'o') {
    event.preventDefault();
    ws.setTrimBoundary('end');
    ws.setEditorTool('trim');
    return;
  }
  if (event.key.toLowerCase() === 'm') {
    event.preventDefault();
    ws.toggleTimelineMarkerAtPlayhead();
    return;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (ws.selectedVideoEffectId) {
      event.preventDefault();
      ws.deleteSelectedVideoEffect();
    }
    return;
  }
  if (event.key.toLowerCase() === 'v') {
    ws.setEditorTool('select');
    return;
  }
  if (event.key.toLowerCase() === 't') {
    ws.setEditorTool('cut');
  }
}
