import type { SplitterAxis } from './workspace.ts';

import { clamp } from '../../domain/webcam-settings.ts';

import type { EditorWorkspace } from './workspace.ts';

export function bindEditorSplitters(ws: EditorWorkspace) {
  const { signal } = ws.lifetime;
  const root = document.documentElement;
  const savedLayout = ws.host.preferences.loadJsonStorage(
    'hatewebcam-editor-layout',
    {} as Record<string, unknown>,
  );
  const applySize = (axis: SplitterAxis, size: unknown) => {
    const horizontal = axis === 'horizontal';
    const min = horizontal ? 240 : 250;
    const max = horizontal
      ? Math.max(min, window.innerHeight - 260)
      : Math.max(min, window.innerWidth - 420);
    const value = Math.round(clamp(Number(size) || min, min, max));
    root.style.setProperty(
      horizontal ? '--editor-timeline-h' : '--editor-inspector-w',
      `${value}px`,
    );
    return value;
  };
  const saveSize = (axis: SplitterAxis, value: number) => {
    savedLayout[axis] = value;
    ws.host.preferences.saveJsonStorage(
      'hatewebcam-editor-layout',
      savedLayout,
    );
  };
  const bind = (splitter: HTMLElement | null, axis: SplitterAxis) => {
    if (!splitter) return;
    if (savedLayout[axis]) applySize(axis, savedLayout[axis]);
    splitter.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        splitter.setPointerCapture(event.pointerId);
        document.body.classList.add('is-resizing-editor');
        document.body.dataset.resizeAxis = axis;
      },
      { signal },
    );
    splitter.addEventListener(
      'pointermove',
      (event) => {
        if (!splitter.hasPointerCapture(event.pointerId)) return;
        applySize(
          axis,
          axis === 'horizontal'
            ? window.innerHeight - event.clientY
            : window.innerWidth - event.clientX,
        );
      },
      { signal },
    );
    splitter.addEventListener(
      'pointerup',
      (event) => {
        if (!splitter.hasPointerCapture(event.pointerId)) return;
        splitter.releasePointerCapture(event.pointerId);
        document.body.classList.remove('is-resizing-editor');
        delete document.body.dataset.resizeAxis;
        const property =
          axis === 'horizontal'
            ? '--editor-timeline-h'
            : '--editor-inspector-w';
        saveSize(axis, parseInt(root.style.getPropertyValue(property), 10));
      },
      { signal },
    );
    splitter.addEventListener(
      'keydown',
      (event) => {
        const direction =
          axis === 'horizontal'
            ? event.key === 'ArrowUp'
              ? 1
              : event.key === 'ArrowDown'
                ? -1
                : 0
            : event.key === 'ArrowLeft'
              ? 1
              : event.key === 'ArrowRight'
                ? -1
                : 0;
        if (!direction) return;
        event.preventDefault();
        const pane =
          axis === 'horizontal'
            ? ws.dom.timelineSplitter?.nextElementSibling
            : ws.dom.videoInspector;
        const current =
          axis === 'horizontal'
            ? pane?.getBoundingClientRect().height
            : pane?.getBoundingClientRect().width;
        saveSize(axis, applySize(axis, (current ?? 0) + direction * 20));
      },
      { signal },
    );
    splitter.addEventListener(
      'dblclick',
      () => {
        delete savedLayout[axis];
        root.style.removeProperty(
          axis === 'horizontal'
            ? '--editor-timeline-h'
            : '--editor-inspector-w',
        );
        ws.host.preferences.saveJsonStorage(
          'hatewebcam-editor-layout',
          savedLayout,
        );
      },
      { signal },
    );
  };
  bind(ws.dom.inspectorSplitter, 'vertical');
  bind(ws.dom.timelineSplitter, 'horizontal');
}
