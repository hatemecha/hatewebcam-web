import { pushTimelineHistorySnapshot } from './timeline-history.ts';
import { editorStatusChannel } from '../../presentation/status-channel.ts';
import { showStatus } from '../../presentation/feedback.ts';
import { clamp } from '../../domain/webcam-settings.ts';
import type { EditorWorkspace } from './workspace.ts';

export function copySelectedVideoEffects(ws: EditorWorkspace, cut = false) {
  const items = ws.getSelectedVideoEffectItems();
  if (!items.length) return;
  const origin = Math.min(...items.map((item) => item.startTime));
  ws.timelineClipboard = {
    origin,
    items: items.map((item) => ({
      type: item.type,
      startTime: item.startTime,
      endTime: item.endTime,
      config:
        typeof structuredClone === 'function'
          ? structuredClone(item.config || {})
          : JSON.parse(JSON.stringify(item.config || {})),
    })),
  };
  if (cut) ws.deleteSelectedVideoEffect();
  ws.updateTimelineClipboardStatus(
    `Portapapeles: ${items.length} clip${items.length === 1 ? '' : 's'} ${cut ? 'cortado' : 'copiado'}. Ctrl+V pega clips, Shift+Ctrl+V pega ajustes.`,
  );
}

export function pasteVideoEffects(ws: EditorWorkspace, settingsOnly = false) {
  const clipboard = ws.timelineClipboard;
  if (!clipboard?.items.length || !ws.editor.source.file) return;
  const selectedItems = ws.getSelectedVideoEffectItems();
  if (settingsOnly) {
    if (!selectedItems.length) return;
    const snapshot = ws.editor.history?.snapshot?.(ws.editor.timeline) || null;
    let applied = 0;
    selectedItems.forEach((item) => {
      const source =
        clipboard.items.find((clip) => clip.type === item.type) ||
        clipboard.items[0];
      if (source.type !== item.type) return;
      ws.editor.timeline.upsert({
        ...item,
        config:
          typeof structuredClone === 'function'
            ? structuredClone(source.config || {})
            : JSON.parse(JSON.stringify(source.config || {})),
      });
      applied += 1;
    });
    if (applied) pushTimelineHistorySnapshot(ws, snapshot);
    ws.renderVideoTimeline();
    ws.updateTimelineClipboardStatus(
      `Ajustes pegados en ${applied} clip${applied === 1 ? '' : 's'}.`,
    );
    void ws.editor?.timelineEffects.sync(true);
    return;
  }

  const anchor = clamp(
    ws.dom.videoEl.currentTime || ws.editor.timeline.trimStart,
    ws.editor.timeline.trimStart,
    ws.editor.timeline.trimEnd,
  );
  const newIds: string[] = [];
  // Paste is all or nothing: a clip that lands outside the trim used to
  // leave the earlier ones applied plus a history entry.
  const snapshot = ws.editor.history?.snapshot?.(ws.editor.timeline) || null;
  try {
    clipboard.items.forEach((clip) => {
      const offset = clip.startTime - clipboard.origin;
      const span = clip.endTime - clip.startTime;
      const startTime = ws.roundTimelineTime(anchor + offset);
      const endTime = ws.roundTimelineTime(startTime + span);
      const saved = ws.editor.timeline.upsert({
        id: crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`,
        type: clip.type,
        startTime,
        endTime,
        config:
          typeof structuredClone === 'function'
            ? structuredClone(clip.config || {})
            : JSON.parse(JSON.stringify(clip.config || {})),
      });
      newIds.push(saved.id);
    });
    pushTimelineHistorySnapshot(ws, snapshot);
    ws.selectedVideoEffectIds = new Set(newIds);
    ws.selectedVideoEffectId = newIds[0] || '';
    ws.renderVideoTimeline();
    ws.updateVideoEffectInspector();
    ws.updateTimelineClipboardStatus(`Clips pegados: ${newIds.length}.`);
    void ws.editor?.timelineEffects.sync(true);
  } catch (err) {
    if (snapshot && ws.editor.history) {
      ws.editor.history.restore(ws.editor.timeline, snapshot);
      ws.renderVideoTimeline();
      ws.updateVideoEffectInspector();
    }
    showStatus(
      editorStatusChannel,
      err instanceof Error ? err.message : String(err),
      'error',
    );
  }
}
