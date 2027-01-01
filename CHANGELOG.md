# Changelog

## 0.1.0-rc.2

Rediseño de la interfaz, cámara del teléfono rehecha y detectores más rápidos y precisos.

- Nueva identidad visual: negro frío, blanco y rojo, favicon de webcam y tipografía Archivo Variable autoalojada. Geist Mono se mantiene para datos y rótulos técnicos.
- Cámara y video: ilustraciones con dithering en los estados vacíos. El giro se puede pausar y respeta la preferencia de movimiento reducido. La imagen capturada y el video exportado no llevan estas ilustraciones.
- Pestañas Webcam y Video con indicador de modo activo. Se ajustan la cabecera móvil y la alineación de los controles de perfiles.
- Etiqueta de caras: ahora es `Ninguna` / `Texto` / `Coordenadas`, y por defecto el recuadro queda sin etiqueta. Los ajustes y perfiles guardados con el antiguo "CARA" pasan a "Ninguna"; los textos propios se conservan.
- Textos en lenguaje llano (por ejemplo "Sincronizar con la música", "Color y luz", "Fotos y video") y controles finos del ritmo plegados.
- Editor: más aire entre grupos del panel de proyecto, pistas con nombres sin bordes pesados y acento rojo en la pista activa.
- Íconos de línea fina (Lucide) en lugar de Font Awesome, alineados a una caja fija; chips de estado de detectores como ícono + color (buscando, activo, detectado, error); títulos de sección, modos y detectores con ícono; "Eliminar todos los perfiles" pasa a enlace discreto; ritmo de espaciado unificado.
- Cargadores de puntos (dot-matrix) en lugar del spinner; control segmentado común; los chips de detectores solo aparecen cuando hay uno activo.
- Móvil: wordmark legible y herramientas del editor con su nombre.
- Cámara en el teléfono rehecha:
  - La cámara se ve tal cual; el botón Espejo (opcional, recordado) la muestra como un espejo en la vista previa. La foto y el video guardados nunca salen espejados.
  - Columna de herramientas sobre la imagen: Cambiar (si hay más de una cámara), Espejo, Demora (0/5/10 s) y, separados, los detectores Caras, Ojos y Color. Abajo, los cuatro estilos con su color.
  - Todo a un toque, sin desplazar ni abrir paneles. Las opciones de cada detector aparecen al activarlo.
  - Panel Ajustes compacto con Imagen, color del recuadro y sonido.
  - Diseño propio en horizontal, con el obturador a la derecha.
- Corregido: en pantallas de hasta 900 px la imagen horizontal se giraba 90°; ahora se recorta para llenar la vista. Los recuadros de caras siguen a la cara con ese recorte y con el espejo.
- Detectores más rápidos: el modelo de caras se reutiliza al apagarlo y volver a encenderlo (unos 100 ms en vez de más de un segundo). El ritmo de análisis se adapta al teléfono para no trabar la vista previa. Con Wi-Fi los archivos del modelo se descargan antes de usarlos.
- La carga de Caras y Ojos muestra el porcentaje de descarga y se puede cancelar tocando de nuevo. Si no llegan datos por 25 s o el modelo no arranca en 60 s, falla con un aviso visible y el botón vuelve a quedar disponible (antes podía quedarse en "Cargando…" sin fin).

- Caras y Ojos ahora corren fuera del hilo principal también en el teléfono: la app no se congela al encenderlos, el primer recuadro aparece mucho antes y la vista previa mantiene su fluidez. El modelo se descarga una sola vez; un reintento sigue desde lo que ya bajó.
- Los recuadros siguen a la cara con menos retraso y sin temblar cuando está quieta. Los dos detectores usan un único modelo.
- Pestañeos corregido con la cámara en vertical, donde se marcaban de forma permanente; además se ajusta a la apertura de cada ojo.
- Color reconoce el mismo objeto con más o menos luz y confunde menos la piel con el rojo. Blancos y grises se buscan por brillo.
- Exportación: caras y pestañeos se analizan en el mismo cuadro que se dibuja.
- Teléfono:
  - La fila de Color elige qué color seguir (antes solo cambiaba el recuadro) y muestra la indicación para tomarlo del video. El color del recuadro pasó a Ajustes.
  - Se ve qué encuentra cada detector activo.
  - Los teléfonos de más de 900 px de ancho en horizontal mantienen los controles de cámara.
  - La cámara vuelve sola cuando el sistema la cierra o la pausa en segundo plano.
  - Columna de herramientas más chica, áreas táctiles más grandes y sin zoom automático al escribir en iOS.

## 0.1.0-rc.1

Primera release candidate de la línea 0.1.0. Sin cambios funcionales respecto de beta.2; consolida la validación y la publicación.

- Matriz de navegadores completa y reproducida: Firefox en Ubuntu (con WebGL por software) y WebKit en macOS arm64, ambos con cámara simulada determinista y líneas base visuales propias.
- Corregida la etiqueta por defecto de cámara para respetar el idioma activo cuando el navegador no expone un nombre de dispositivo.
- Proceso de release documentado en `docs/release.md`, con actualización de versión, verificación, deploy de Pages y creación manual de tags y releases.
- Avisos de terceros y assets vendorizados actualizados: MediaPipe Tasks Vision 1.0.1, modelos de pose/segmentación e IBM Plex.
- Cobertura de regresión ampliada para arranque/cancelación, arrastre de paleta, cambio de idioma y liberación de workers.

## 0.1.0-beta.2

Actualización de estabilización y migración interna, sin ampliar el alcance del producto.

- Interfaz migrada a una raíz Svelte 5 con TypeScript estricto y estado reactivo; editor de video cargado bajo demanda.
- Mejoras de estabilidad al iniciar, cancelar gestos y cambiar de idioma.
- Correcciones de grabación y renderizado para Firefox.
- Dependencias de desarrollo actualizadas y nuevas comprobaciones de regresión.
- Chromium y Firefox cuentan con cobertura funcional automatizada. La cobertura visual de Firefox y la compatibilidad multimedia de Safari/WebKit siguen en validación; se recomienda Chromium para la experiencia completa.

## 0.1.0-beta.1

Primera release pública con historial de repositorio consolidado.

- Webcam en vivo con filtros WebGL, detectores (color, Face Mesh, pestañeos) y captura foto/video local.
- Editor de video con timeline por intervalos, marcadores, imán, historial undo/redo y proyectos `.hatewebcam.json`.
- Visual FX: pipeline GPU multipass con feedback temporal, macros de control, targeting Todo/Persona/Fondo y export estable.
- Exportación WebCodecs: presets rápido, balanceado, alta y chroma para composición en Premiere o DaVinci Resolve; MP4 H.264 experimental con copia de audio cuando el navegador lo permite.
- Grabación bajo efectos pesados optimizada (workers reutilizados, Face Mesh a resolución reducida).
- Interfaz ES/EN, perfiles en `localStorage`, runtime vendorizado sin CDN.
- Sistema visual Graphite Bench (`DESIGN.md`): IBM Plex self-hosted, tokens unificados, chrome quieto sin HUD decorativo en el visor.
- Controles de espejo y detectores con copy honesto (estado Apagado/Activado, descripciones legibles, tabs Webcam/Video sin índices).
- Nomenclatura pública unificada en Visual FX (sin restos Subject FX en UI, docs ni aliases de config).
- Editor partido en módulos bajo `src/app/video-editor/`; tipo de clip `visual-fx` (proyectos viejos con `subject` se migran al cargar).
- CI único: verify + deploy Pages desde el mismo artefacto; auditoría npm solo en dependencias de producción.
- Pulido UI alineado con DESIGN (tabs planos, iconos, preview, toolbar de video); README conciso ES + EN.
