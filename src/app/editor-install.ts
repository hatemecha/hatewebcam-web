import type { EditorDom } from '../presentation/dom.ts';
import {
  VideoEditorSession,
  type VideoEditorHost,
} from './video-editor/session.ts';

export function createVideoEditor(
  host: VideoEditorHost,
  dom: EditorDom,
): VideoEditorSession {
  return new VideoEditorSession(host, dom);
}
