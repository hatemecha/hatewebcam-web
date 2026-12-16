# hatewebcam

[English](README.en.md)

Webcam y editor de video **local** en el navegador: filtros en vivo, detectores visuales, captura foto/video y un editor con Visual FX. Sin cuentas, sin backend y sin subir nada.

**Usar en línea:** <https://hatemecha.github.io/hatewebcam-web/> · versión **0.1.0-rc.1**

![Vista de hatewebcam](docs/images/webcam-desktop.jpg)

## Qué hace

- Vista previa con filtros y ajuste fino.
- Foto (JPEG) y video (MP4/WebM según el navegador), con vista previa antes de descargar.
- Detectores: color, caras (Face Mesh) y pestañeos.
- Perfiles guardados en `localStorage`.
- Interfaz responsive en español e inglés.
- Editor de video con timeline, efectos por intervalos y Visual FX sobre GPU.
- Runtime vendorizado en `vendor/`, sin CDN.

## Usar

Se recomienda Chromium (Chrome, Edge, Brave). Firefox y WebKit tienen cobertura automatizada en la matriz; la compatibilidad de Safari real puede variar según versión y códecs. Los formatos de video disponibles dependen del navegador.

1. Abrí la [app en vivo](https://hatemecha.github.io/hatewebcam-web/) o servila en `localhost`/`https` (nunca `file://`).
2. Permití la cámara o importá un video desde la pestaña Video.
3. Ajustá, capturá o editá, y descargá el resultado.

Más detalle: [Visual FX](docs/visual-fx.md) · [CHANGELOG](CHANGELOG.md).

## Desarrollar

Requiere Node `^20.19.0` o `>=22.12.0`.

```bash
npm ci
npm run dev        # http://localhost:5173
npm test
npm run lint
npm run typecheck
npm run test:browser
npm run build
```

Svelte 5 + TypeScript para la interfaz; el motor multimedia sigue en módulos ES. Ver [docs/migration-svelte.md](docs/migration-svelte.md).

CI en `main`: formato, lint, typecheck, tests, Playwright y build. Si pasa, despliega GitHub Pages desde el mismo artefacto.

## Documentación

| Doc                                | Contenido             |
| ---------------------------------- | --------------------- |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Issues y PRs          |
| [DESIGN.md](DESIGN.md)             | Sistema visual        |
| [PRODUCT.md](PRODUCT.md)           | Producto y límites    |
| [SECURITY.md](SECURITY.md)         | Reportes de seguridad |
| [docs/release.md](docs/release.md) | Proceso de release    |

Licencia [MIT](LICENSE) · terceros en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
