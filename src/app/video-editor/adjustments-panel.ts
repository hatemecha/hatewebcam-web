import type { AdjustmentOptions } from './workspace.ts';
import { updateEditorUiState } from '../../lib/editor/editor-state.ts';
import { translateCurrent } from '../../lib/i18n/translate.ts';
import { isVisualFxClipType } from '../../domain/editor/timeline-clip-types.ts';
import type { TimelineItem } from '../../domain/editor/video-timeline.ts';
import { createDefaultVisualConfig } from '../../media/visual-fx/config.ts';
import {
  ADJUST_CONTEXT_HELP,
  ADJUST_CONTEXT_VIDEO_HELP,
} from '../../domain/constants.ts';
import { formatDurationDetailed } from '../../domain/media-format.ts';
import {
  clamp,
  readFaceLabel,
  toFiniteInt,
} from '../../domain/webcam-settings.ts';
import { lookControls, normalizeLookClipConfig } from './look-config.ts';
import type { EditorWorkspace } from './workspace.ts';

export function applyClipConfigToQuickSettings(
  ws: EditorWorkspace,
  item: TimelineItem,
) {
  if (!item?.config) return;
  if (item.type === 'blob') {
    if (typeof item.config.boxColor === 'string' && item.config.boxColor)
      ws.host.quickDetectorSettings.blobBoxColor = item.config.boxColor;
    return;
  }
  if (item.type === 'face') {
    const config = item.config;
    if (typeof config.boxColor === 'string' && config.boxColor)
      ws.host.quickDetectorSettings.faceBoxColor = config.boxColor;
    if (config.labelText != null || config.labelMode != null) {
      const label = readFaceLabel(config);
      ws.host.quickDetectorSettings.faceLabelText = label.text;
      ws.host.quickDetectorSettings.faceLabelMode = label.mode;
    }
    if (config.showBox != null)
      ws.host.quickDetectorSettings.faceShowBox = !!config.showBox;
    if (config.showBlur != null)
      ws.host.quickDetectorSettings.faceShowBlur = !!config.showBlur;
    if (config.pixelationCellSize != null) {
      ws.host.quickDetectorSettings.facePixelationCellSize = clamp(
        toFiniteInt(
          config.pixelationCellSize,
          ws.host.quickDetectorSettings.facePixelationCellSize,
        ),
        4,
        48,
      );
    }
    if (config.censorPaddingPercent != null) {
      ws.host.quickDetectorSettings.faceCensorPaddingPercent = clamp(
        toFiniteInt(
          config.censorPaddingPercent,
          ws.host.quickDetectorSettings.faceCensorPaddingPercent,
        ),
        0,
        48,
      );
    }
  }
}

export function updateAdjustmentsClipStatus(ws: EditorWorkspace) {
  if (ws.host.sourceMode !== 'video') return;
  const item = ws.getSelectedVideoEffectItem();
  const active = ws.isPlayheadInSelectedClip();
  const key = item
    ? `${item.id}:${item.startTime}:${item.endTime}:${active}`
    : 'empty';
  if (ws._adjustClipStatusKey === key) return;
  ws._adjustClipStatusKey = key;
  ws.adjustClipVisible = Boolean(item);
  ws.adjustClipLive = active;
  ws.adjustClipStatusText = item
    ? `${translateCurrent('Tramo')} ${formatDurationDetailed(item.startTime)} - ${formatDurationDetailed(item.endTime)} · ${translateCurrent(active ? 'Vista previa activa' : 'Mové el cursor al clip para previsualizar')}`
    : '';
  ws.host.preferences.publishWebcamPanel();
}

export function updateAdjustmentsPanelState(ws: EditorWorkspace) {
  const item = ws.getSelectedVideoEffectItem();
  if (item) {
    updateAdjustmentsContext(ws);
    if (isVisualFxClipType(item.type)) ws.editor.visualFx?.updateInspector();
  } else {
    updateEditorUiState({ adjustTrack: null });
    updateAdjustmentsClipStatus(ws);
  }
}

export function resolveAdjustmentsContext(ws: EditorWorkspace) {
  const selected = ws.getSelectedVideoEffectItem();
  if (selected) return selected.type;
  return 'look';
}

export function setAdjustmentsContext(
  ws: EditorWorkspace,
  context: string | undefined,
  options: AdjustmentOptions = {},
) {
  if (!ws.getSelectedVideoEffectItem()) return;
  if (context === 'video') context = 'look';
  if (!context || !Object.hasOwn(ADJUST_CONTEXT_HELP, context)) return;
  const contextKey = context as keyof typeof ADJUST_CONTEXT_HELP;
  ws.adjustmentsContext = context;
  ws.adjustHelp = translateCurrent(
    ADJUST_CONTEXT_VIDEO_HELP[contextKey] || ADJUST_CONTEXT_HELP[contextKey],
  );
  updateEditorUiState({ adjustTrack: context });
  updateAdjustmentsClipStatus(ws);
  ws.host.preferences.publishWebcamPanel();
  if (options.syncTool) {
    if (options.tool === 'trim') ws.setEditorTool('trim');
    else if (options.tool === 'effect') ws.setEditorTool('select');
  }
}

export function updateAdjustmentsContext(
  ws: EditorWorkspace,
  options: AdjustmentOptions = {},
) {
  if (ws.host.sourceMode !== 'video') return;
  if (!ws.getSelectedVideoEffectItem()) {
    updateAdjustmentsPanelState(ws);
    return;
  }
  setAdjustmentsContext(ws, resolveAdjustmentsContext(ws), options);
}

export function snapshotVideoEffectConfig(ws: EditorWorkspace, type: string) {
  if (type === 'look') {
    return {
      ...normalizeLookClipConfig({ ...ws.host.imageSettings }),
      automation: ws.getSelectedAutomationMode(),
    };
  }
  if (type === 'blob') {
    const config = ws.host.detectors.blob
      ? ws.host.detectors.blob.getConfig()
      : {
          boxColor: ws.host.quickDetectorSettings.blobBoxColor,
        };
    return { ...config, automation: ws.getSelectedAutomationMode() };
  }
  if (type === 'face') {
    const config = ws.host.detectors.face
      ? ws.host.detectors.face.getConfig()
      : {
          boxColor: ws.host.quickDetectorSettings.faceBoxColor,
          labelText: ws.host.quickDetectorSettings.faceLabelText,
          labelMode: ws.host.quickDetectorSettings.faceLabelMode,
          showBox: ws.host.quickDetectorSettings.faceShowBox,
          showBlur: ws.host.quickDetectorSettings.faceShowBlur,
          visualMode: ws.host.preferences.getFaceVisualMode(),
          pixelationCellSize:
            ws.host.quickDetectorSettings.facePixelationCellSize,
          censorPaddingPercent:
            ws.host.quickDetectorSettings.faceCensorPaddingPercent,
        };
    return { ...config, automation: ws.getSelectedAutomationMode() };
  }
  if (isVisualFxClipType(type)) {
    return { ...createDefaultVisualConfig('recursive') };
  }
  return {
    ...(ws.host.detectors.blink ? ws.host.detectors.blink.getConfig() : {}),
    automation: ws.getSelectedAutomationMode(),
  };
}

export function applyVideoEffectItemConfig(
  ws: EditorWorkspace,
  item: TimelineItem,
) {
  if (!item?.config) return;
  if (item.type === 'look') {
    const look = normalizeLookClipConfig({
      ...ws.host.imageSettings,
      ...item.config,
    });
    for (const key of lookControls) ws.host.imageSettings[key] = look[key];
    ws.host.imageSettings.blackAndWhite = look.blackAndWhite;
    ws.host.preferences.updateImageControlsUI();
    ws.host.preferences.saveImageSettings();
    return;
  }
  if (item.type === 'blob') {
    if (ws.host.detectors.blob) ws.host.detectors.blob.setConfig(item.config);
    else applyClipConfigToQuickSettings(ws, item);
  } else if (item.type === 'face') {
    if (ws.host.detectors.face) ws.host.detectors.face.setConfig(item.config);
    else applyClipConfigToQuickSettings(ws, item);
  } else if (item.type === 'blink' && ws.host.detectors.blink) {
    ws.host.detectors.blink.setConfig(item.config);
  } else if (isVisualFxClipType(item.type)) {
    ws.editor.visualFx?.setEffectConfig(item.config);
    ws.editor.visualFx?.updateInspector();
  }
  ws.host.preferences.syncQuickDetectorSettingsFromEffects();
  ws.host.preferences.updateQuickDetectorControlsUI();
}

export function syncLookClipConfigNow(ws: EditorWorkspace) {
  if (ws.host.sourceMode !== 'video' || !ws.selectedVideoEffectId) return;
  const item = ws.editor.timeline.items.find(
    (candidate) => candidate.id === ws.selectedVideoEffectId,
  );
  if (!item || item.type !== 'look') return;
  try {
    ws.editor.timeline.upsert({
      ...item,
      config: snapshotVideoEffectConfig(ws, 'look'),
    });
  } catch (err) {
    console.warn(
      'No se pudo guardar el look del clip:',
      err instanceof Error ? err.message : String(err),
    );
  }
}
