---
name: HateWebcam
description: Local-first webcam studio and video editor — cold black, white, one hot red.
colors:
  surface-0: '#030304'
  surface-1: '#0c0c0f'
  surface-2: '#16161a'
  surface-3: '#232329'
  text-primary: '#ffffff'
  text-secondary: '#b3b3bc'
  text-muted: '#93939f'
  brand: '#ff2438'
  recording: '#ff3535'
  success: '#5cb176'
  warning: '#d4a048'
  danger: '#ff5c57'
  focus: '#ffffff'
  border: '#2b2b30'
  border-light: '#404047'
  paper: '#ffffff'
  ink: '#030304'
typography:
  display:
    fontFamily: "'Archivo Variable', 'Helvetica Neue', Arial, sans-serif"
    fontWeight: 780
    fontStretch: '104–105%'
    textTransform: none
  ui:
    fontFamily: "'Archivo Variable', 'Segoe UI Variable Text', 'Segoe UI', Helvetica, Arial, sans-serif"
    fontSize: '12.5–13.5px'
    fontWeight: 400–600
  data:
    fontFamily: "'Geist Mono', 'Cascadia Mono', Consolas, monospace"
    fontSize: '11px'
rounded:
  sm: '5px'
  md: '8px'
  lg: '12px'
spacing:
  xs: '4px'
  sm: '8px'
  md: '12px'
  lg: '16px'
  xl: '24px'
---

# Design System: HateWebcam

## Overview

The camera and video preview stay clear. A pixel webcam and CRT introduce the empty states. Both use the portfolio’s red, white and black palette and rotate slowly. Click or tap either illustration to pause or resume both. With reduced motion, the artwork stays still and the type appears immediately.

## Colors

Only red and black, plus paper. No second brand color.

- **Signal Red** (`#ff2438`): the one accent. Live, selected, recording, section markers, loaders.
- **Paper** (`#ffffff`): text, and the fill of the single primary action in an area.
- **Cold black stack** (`#030304` → `#232329`): page, panels, inputs, hover.
- **Hairlines** (`#2b2b30` / `#404047`): dividers and control outlines.
- Green / amber / rose exist only as status (success, warning, error). They never decorate.

**The One Ink Rule.** Red marks state or identity. It is never body text, never a neutral border.

**The One Primary Rule.** Per area there is at most one paper-filled button (Encender cámara, Importar video, Exportar). Everything else is a quiet outlined control.

**The Flat Surface Rule.** No vignettes, glows, blurs, film grain or glossy gradients on surfaces. Texture comes only from the dithered artwork in empty states.

## Typography

Self-hosted from `vendor/fonts/` (SIL OFL): **Archivo Variable** (language) and **Geist Mono** (labels, data).

- **Wordmark:** `hatewebcam`, Archivo 795, lowercase, -0.062em. No dot, no mark.
- **Empty-state titles:** Archivo 780, `clamp(28px, 5.3cqw, 50px)`, -0.055em, sentence case.
- **Section titles:** Archivo 670, 15px, -0.026em, sentence case.
- **Controls / help:** Archivo 12.5–13.5px.
- **Data and captions** (timecode, track names, field captions): Geist Mono 10.5–11px.

**The Icon Rule.** One set (Lucide, thin line, 1.75 stroke) drawn as CSS masks at 1em, always centered on the text line. Icons carry meaning: section titles, mode tabs, detectors, buttons and status. Status is icon + color, not a sentence (text stays for screen readers and tooltips). No dots, marker squares or halftone fields.

**The Spacing Contract.** Control rows 8px, groups 16–24px, nothing interactive touches a neighbour.

**The Plain Words Rule.** A label says what the control does for the person, not how it works.

**The Readable Label Rule.** No functional label under 10.5px.

## Layout

- **Desktop:** preview area (`flex: 1`) + control panel `clamp(336px, 29vw, 408px)`. Header 52px, three columns: wordmark, mode switch, actions.
- **Video editor:** preview, splitter, inspector (`clamp(300px, 25vw, 400px)`), timeline docked below.
- **Rhythm:** groups are separated by 24px and a hairline; controls inside a group by 8–12px. Nothing sits flush against the control above it. File details, button pairs and color palettes always get their own gap.
- **Mobile (≤900px, or a touch screen up to 520px tall, which covers wide phones held sideways):** the desktop control panel is hidden and the camera uses its own HUD (`src/lib/capture/MobileHud.svelte`, CSS block "Mobile camera (≤900px)" at the end of `index.css`). Every tool shows its name next to its icon, and touch targets are at least 40px; swatches stay small and extend their touch area. `isMobileViewport()` and the CSS blocks must use the same query.
  - **Preview:** fills the space above the dock with a cover crop. Frames are never auto-rotated. The preview shows the camera as is; Espejo (off by default) mirrors only the preview, captures are never flipped.
  - **Tool rail (right):** two groups of equal 56×50 icon-over-label buttons. Camera tools (Cambiar when there is more than one camera, Espejo, Demora), then detectors (Caras, Ojos, Color). A detector downloading its model shows a percentage; tapping again cancels. On short screens the rail becomes a row.
  - **Detector status (top left):** one chip per running detector with what it sees now (searching, found, error), so "nothing found" never looks like "not working".
  - **Looks (bottom of the picture):** four equal columns, a two-tone dot over its name; the active one has a white ring. A dark gradient keeps them readable on any image.
  - **Context rows:** appear above the looks only while their detector is on (face style, then the color to follow) and leave the rail column free. Errors and the "tap the color" hint show in the same place.
  - **Dock:** Ajustes, the round paper shutter and record, each with a label. Ajustes opens a compact sheet with image sliders, face color and label, object box color, and shutter sound.
  - **Landscape (≤520px tall):** the dock moves to the right edge, the strip becomes one row and the sheet docks to the right.

## Components

- **Buttons:** default = `surface-2` + `border-light`; primary = paper + ink; disabled never looks like an enabled primary.
- **Segmented control** (`.seg` / `.seg-btn`): the single pattern for "pick one of a few" (face label mode, looks). Active = paper fill.
- **Fold** (`details.fold`): plain-language summary, fine controls inside. Used for beat-sync fine tuning.
- **Section title:** an icon and a sentence-case caption.
- **Dot loaders** (`.dot-loader`): shown only while something is busy.
- **Empty states:** a dithered illustration, one large sentence-case title, one line of help, one primary action, a local-processing note.
- **Face label:** `Ninguna` (default, bare box) / `Texto` / `Coordenadas`. The text field only appears for `Texto`.
- **Timeline:** mono track labels, a 3px red bar on the active one; the playhead is a 1px line with a paper cap.

## Do's and Don'ts

**Do**

- Keep the preview and the main action obvious; decoration lives at the edges.
- Use paper for the one primary action, red for state.
- Hide complexity behind a named fold instead of removing it.
- Check every change at 390px wide.

**Don't**

- Don't add a second brand color, glows, vignettes or grain.
- Don't set data in mono just because it is a control.
- Don't label a control with how it is implemented.
- Don't put two paper-filled buttons next to each other.
