import { updateEditorUiState } from '../../lib/editor/editor-state.ts';
import type { TimelineSnapshot } from '../../domain/editor/editor-history.ts';
import type { EditorWorkspace } from './workspace.ts';

export function pushTimelineHistory(ws: EditorWorkspace) {
  if (
    !ws.editor.history ||
    ws.timelineHistorySuspended ||
    !ws.editor.source?.file
  )
    return;
  ws.editor.history.push(ws.editor.timeline);
  updateEditorHistoryButtons(ws);
}

export function pushTimelineHistorySnapshot(
  ws: EditorWorkspace,
  snapshot: TimelineSnapshot | null,
) {
  if (
    !snapshot ||
    !ws.editor.history ||
    ws.timelineHistorySuspended ||
    !ws.editor.source?.file
  )
    return;
  ws.editor.history.pushSnapshot(snapshot);
  updateEditorHistoryButtons(ws);
}

export function updateEditorHistoryButtons(ws: EditorWorkspace) {
  updateEditorUiState({
    canUndo: !!ws.editor.history?.canUndo && !ws.editor.exportSession?.active,
    canRedo: !!ws.editor.history?.canRedo && !ws.editor.exportSession?.active,
    exporting: !!ws.editor.exportSession?.active,
  });
}
