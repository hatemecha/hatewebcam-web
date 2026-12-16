# Migración a Svelte 5 y TypeScript estricto

La migración está en `dev` y es la base del código actual. El código propio vive íntegro en `src/` (Svelte 5 y TypeScript estricto). `js/` ya no existe.

## Organización de `src/`

- `src/main.ts` y `src/App.svelte`: arranque, montaje de la raíz Svelte y cableado de adaptadores.
- `src/lib/**`: presentación Svelte, stores reactivos y catálogo i18n.
- `src/app/**`: composición y controladores (`WebcamApplication`, instalación diferida del editor, `VideoEditorSession`, workspace del timeline y sus módulos).
- `src/domain/**`: modelos sin DOM (ajustes, timeline, historial, formatos, constantes).
- `src/media/**`: cámara, captura, exportación, detectores, efectos, análisis de sujeto, Visual FX y render.
- `src/presentation/**`: referencias DOM tipadas, canales de mensajes de estado, render de preview y timeline.
- `src/workers/**`: entradas tipadas de los workers y sus protocolos.

El editor sigue cargándose de forma diferida (`editor-install`). El arranque de Webcam no importa valores del editor.

## Estado de la interfaz

- Los mensajes de estado de captura y editor son canales observables (`src/presentation/status-channel.ts`). `StatusMessage.svelte` los renderiza con los mismos ids y clases que antes.
- `dom.ts` ya no contiene un objeto gigante. `readWebcamDom()` resuelve la previsualización al arrancar. `readEditorDom(preview)` resuelve el timeline y el inspector cuando se instala el editor.
- `EditorWorkspace` delega atajos de teclado (`editor-keyboard.ts`), redimensionado de paneles (`editor-splitters.ts`) y arrastre desde la paleta (`palette-drag.ts`). `effect-meta.ts` concentra la metadata de efectos.

## Arranque y liberación de recursos

- `WebcamApplication.start()` registra los listeners del ciclo de vida y los libera si `initializeWebcam` falla. El cierre del `AbortSignal` también libera la cámara, los detectores, el render y el editor si existe.
- El orden de `initializeWebcam` deja para el final el arranque de cámara y detectores. Si un paso anterior falla, no empieza ningún trabajo de medios. La prueba `checkWebcamStartupFailureStartsNoMedia` protege ese orden.
- Si el ciclo de vida ya fue abortado cuando termina de cargar el editor, la sesión no se crea.
- El gestor de cámara usa un contador de peticiones: un `getUserMedia` que resuelve después de `stop()` descarta su stream.

## Manipulación imperativa del DOM que se conserva

Se mantiene porque depende de APIs imperativas o de bucles por frame; no tiene equivalente declarativo razonable:

| Ámbito                               | Archivos                                                                                                                         | Motivo                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Canvas 2D, WebGL y muestreo de color | `presentation/preview-renderer.ts`, `presentation/color-pick.ts`, `media/visual-fx/*`, `media/effects/*`, `app/visual-fx-lab.ts` | Dibujo por frame y lectura de píxeles.                                    |
| Control de `HTMLMediaElement`        | `app/video-editor/transport.ts`, `video-file-source.ts`, `source-controller.ts`                                                  | La API de reproducción y seek es imperativa.                              |
| Gestos de puntero del timeline       | `app/video-editor/timeline-interaction.ts`, `palette-drag.ts`, `editor-splitters.ts`                                             | Captura de puntero y geometría continua; el estado de clips ya es Svelte. |
| Foco en modales                      | `lib/modals/focus-trap.ts`                                                                                                       | Gestión de foco que requiere acceso al nodo.                              |
| Diagnóstico de exportación           | `app/perf-dev.ts`, `presentation/ui-helpers.ts`                                                                                  | Solo activo con flags de desarrollo.                                      |

Los contenedores de los adaptadores de Svelte (`display: contents`) y las referencias `bind:this` no se modificaron.

## Dependencias y seguridad

- `npm audit` pasa con **0 vulnerabilidades** (incluidas las de desarrollo). Antes había 13 (1 crítica, 3 altas).
- Correcciones aplicadas, sin `npm audit fix --force`:
  - `vite` ^8.1.0 → ^8.4.4: corrige los avisos de `launch-editor` y del servidor de desarrollo (8.0.0–8.1.5). Solo afectaba a `npm run dev`.
  - `typescript-eslint` ^8.72.2 → ^8.76.0 y `eslint` ^10.5.0 → ^10.17.0: corrigen `minimatch` y `typescript-estree`.
  - `overrides.cross-spawn` ^7.1.2: corrige el aviso crítico de 7.0.0–7.1.0 que arrastraba `eslint`.
- Ninguna dependencia de producción cambió.

## Métricas del build (`npm run build`, sin comprimir / gzip)

| Archivo                                               | Tamaño            | gzip     |
| ----------------------------------------------------- | ----------------- | -------- |
| `index-*.js` (entrada inicial)                        | 228,15 kB         | 64,54 kB |
| `index-*.css`                                         | 203,79 kB         | 42,31 kB |
| `editor-install-*.js` (diferido)                      | 123,96 kB         | 35,53 kB |
| `playable-end-*.js` (chunk del editor)                | 100,45 kB         | 36,89 kB |
| `subject-worker-*.js`                                 | 160,78 kB         | —        |
| `effect-*.js`                                         | 49,28 kB          | 15,57 kB |
| `blob-tracking-worker-*.js` / `face-mesh-worker-*.js` | 2,24 kB / 1,82 kB | —        |

Antes de esta etapa: entrada 229,40 kB (64,71 kB gzip) y editor 125,31 kB. Las cifras de la migración anterior (227,45 kB y 126,09 kB) ya no reflejan el build.

Los presupuestos de `tests/browser/performance-budget.spec.mjs` (total < 1,5 MB, scripts < 500 kB, mayor recurso < 700 kB) siguen pasando sin cambios.

## Verificación

Comandos ejecutados sobre el estado final:

- `npm run format:check`, `npm run lint`, `npm run typecheck`: sin errores ni avisos.
- `npm test`: smoke, unitarias (incluye la prueba de arranque parcial) y Visual FX: pasan.
- `npm run test:browser -- --workers=2 --update-snapshots=none` en Chromium: **70/70**. No se actualizó ninguna snapshot ni se cambió ningún presupuesto.
- `npm run build`: correcto.
- `npm audit` y `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.

Firefox (Playwright 1.61, con preferencias de cámara falsa). En local (GPU Intel), las pruebas de grabación, blanco y negro, MP4, assets de sujeto y Visual FX pasan tras las correcciones de esta tanda. En GitHub Actions (commit `a93f55f`, sin GPU real), quedan 10 snapshots sin línea base y 3 pruebas funcionales de WebGL/Visual FX fallando (`renderer.gl is null` y advertencias de WebGL). Esas tres pruebas no están resueltas en el runner.

Causas corregidas en esta tanda:

- Grabación: Firefox acepta `vp8,opus` en `isTypeSupported` pero no arranca la grabación de un stream solo de vídeo (sin `dataavailable` ni `stop`). La lista ahora declara solo codecs de vídeo.
- Visual FX: los render targets se inicializan al crearse, evitando la advertencia de inicialización perezosa de WebGL.

Limitación observada: Firefox no informa a Playwright la descarga del script del cargador de MediaPipe dentro del worker de sujeto. La prueba de assets exige esa descarga solo en Chromium; en Firefox comprueba el modelo de pose, el WASM y la ausencia de fallos.

WebKit (Playwright, Linux): no puede ejecutarse en el host Fedora local. El workflow `.github/workflows/browser-matrix.yml` lo ejecuta en Ubuntu 24.04. En la ejecución de GitHub Actions del commit `a93f55f` (antes de la división de `EditorWorkspace`), WebKit obtuvo 46 pasan / 24 fallan. La mayoría de fallos son pruebas de cámara: Playwright para WebKit en Linux no ofrece un dispositivo de cámara simulado como Chromium o Firefox, así que `getUserMedia` no entrega vídeo. Falta una simulación de `getUserMedia` para WebKit antes de poder juzgar la app en ese motor.

## Deuda arquitectónica restante

- **Capa de adaptadores.** `src/lib/app-adapters.ts` y los objetos de `main.ts` (`whenAppReady(...)`) son el contrato tipado entre Svelte y los controladores. Es un cableado de unos 300 líneas. Reemplazarlo por acciones de store requiere cambiar las props de todos los componentes; es un refactor propio y no se hizo a medias.
- **`EditorWorkspace`** conserva la superficie `EditorActions` que usa Svelte. Historial, portapapeles y ajustes viven en `timeline-history.ts`, `timeline-clipboard.ts` y `adjustments-panel.ts`.
- **Overlay de arrastre.** `timelineView.ensureDragGhost` crea el fantasma del arrastre fuera de Svelte. Podría pasar a un componente.
- **Idioma de mensajes de estado.** Resuelto: los canales guardan claves y valores, y los componentes los traducen al renderizar, así que siguen el idioma activo.
- **Snapshots solo para Chromium.** La cobertura visual de Firefox y WebKit requiere generar bases en esos navegadores, lo cual se decidió no hacer sin autorización.
- **Tipos exportados sin consumo externo.** Se mantienen como contratos de módulo.

## Correcciones de estabilización

- El arranque comprueba el `AbortSignal` antes y después de la inicialización asíncrona. Si se cancela, no puede volver a iniciar cámara o detectores. El bootstrap registra su limpieza antes de ejecutar las acciones pendientes.
- Cambiar el idioma mantiene los mensajes de estado del editor y los vuelve a traducir en lugar de ocultarlos. Se añadió una comprobación de ida y vuelta entre español e inglés.
- El arrastre de la paleta distingue la confirmación de `pointerup` de `pointercancel` y `lostpointercapture`; un puntero ajeno o cancelado no puede insertar un clip.
- La matriz Firefox/WebKit usa una pantalla virtual Xvfb y Mesa llvmpipe para intentar ejecutar WebGL real por software en el runner. No se omiten pruebas ni se aceptan snapshots nuevos de forma automática. Falta confirmar el resultado de esta configuración y la disponibilidad de cámara en WebKit.

## Validación de la beta.2

- En el commit `7eb3ae9`, la CI general pasó. Firefox obtuvo 61/71 pruebas aprobadas: los 10 fallos fueron exclusivamente por ausencia de snapshots propios; las pruebas funcionales de WebGL pasaron con Mesa y Xvfb.
- WebKit en Ubuntu obtuvo 41/71. El informe incluye fallos de cámara, importación de video y snapshots; no se consideran todos defectos de la aplicación ni se declara compatibilidad completa.
- La prueba de privacidad distingue las URLs `blob:` del propio origen de una conexión externa. WebKit reporta esas URLs locales como solicitudes.
- La matriz pasa a ejecutar WebKit en macOS, que proporciona una pila multimedia más representativa de Safari. El resultado está pendiente; los snapshots no se generan ni se aceptan automáticamente.
