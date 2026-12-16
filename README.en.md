# hatewebcam

[Español](README.md)

A **local** webcam and video editor in the browser: live filters, visual detectors, photo/video capture, and a timeline editor with Visual FX. No accounts, no backend, and no uploads.

**Try it:** <https://hatemecha.github.io/hatewebcam-web/> · version **0.1.0-rc.1**

![hatewebcam view](docs/images/webcam-desktop.jpg)

## What it does

- Live preview with filters and fine-tuning.
- Photo (JPEG) and video (MP4/WebM depending on the browser), with a preview before download.
- Detectors: color, faces (Face Mesh), and blinks.
- Profiles saved in `localStorage`.
- Responsive interface in Spanish and English.
- Video editor with a timeline, interval effects, and GPU Visual FX.
- Vendored runtime in `vendor/`, no CDN.

## Use

Chromium (Chrome, Edge, Brave) is recommended. Firefox and WebKit have automated matrix coverage; real Safari compatibility may vary by version and codecs. Available video formats depend on the browser.

1. Open the [live app](https://hatemecha.github.io/hatewebcam-web/) or serve it over `localhost`/`https` (never `file://`).
2. Allow camera access or import a video from the Video tab.
3. Adjust, capture or edit, and download the result.

More detail: [Visual FX](docs/visual-fx.md) · [CHANGELOG](CHANGELOG.md).

## Develop

Requires Node `^20.19.0` or `>=22.12.0`.

```bash
npm ci
npm run dev        # http://localhost:5173
npm test
npm run lint
npm run typecheck
npm run test:browser
npm run build
```

Svelte 5 + TypeScript for the interface; the media engine stays in ES modules. See [docs/migration-svelte.md](docs/migration-svelte.md).

CI on `main`: formatting, lint, typecheck, tests, Playwright, and build. On success it deploys GitHub Pages from the same artifact.

## Documentation

| Doc                                | Content            |
| ---------------------------------- | ------------------ |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Issues and PRs     |
| [DESIGN.md](DESIGN.md)             | Visual system      |
| [PRODUCT.md](PRODUCT.md)           | Product and limits |
| [SECURITY.md](SECURITY.md)         | Security reports   |
| [docs/release.md](docs/release.md) | Release process    |

[MIT](LICENSE) license · third-party notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Processing stays on-device; formats depend on your browser's `MediaRecorder` / WebCodecs support.
