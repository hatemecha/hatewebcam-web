import type {
  CaptureBarAdapter,
  MobileHudAdapter,
  CaptureModalAdapter,
  ExportModalAdapter,
} from './capture/types';
import type { ProjectActions } from './editor/editor-state';
import type { PreviewPlaceholderActions } from './preview/placeholder-state';
import type { ShellAdapter } from './shell/types';
import type {
  CameraSourceAdapter,
  WebcamControlsAdapter,
} from './webcam/types';

export interface AppAdapters {
  projects: ProjectActions;
  placeholder: PreviewPlaceholderActions;
  capture: CaptureBarAdapter;
  shell: ShellAdapter;
  camera: CameraSourceAdapter;
  effects: WebcamControlsAdapter;
  mobile: MobileHudAdapter;
  captureModal: CaptureModalAdapter;
  exportModal: ExportModalAdapter;
}
