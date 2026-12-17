---
name: HateWebcam
description: Local-first webcam studio and video editor — warm black, printed paper, one hot red.
colors:
  surface-0: '#0a0909'
  surface-1: '#110f0f'
  surface-2: '#1a1716'
  surface-3: '#252120'
  text-primary: '#f1ece4'
  text-secondary: '#b3aaa0'
  text-muted: '#8a8178'
  brand: '#f0261c'
  recording: '#ff3535'
  success: '#5cb176'
  warning: '#d4a048'
  danger: '#ff5c57'
  focus: '#f1ece4'
  border: '#2b2624'
  border-light: '#3d3633'
  paper: '#f1ece4'
  ink: '#0a0909'
typography:
  display:
    fontFamily: "'Archivo', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif"
    fontWeight: 850
    fontStretch: '68–75%'
    textTransform: uppercase
  ui:
    fontFamily: "'Instrument Sans', 'Segoe UI Variable Text', 'Segoe UI', Helvetica, Arial, sans-serif"
    fontSize: '12.5–13.5px'
    fontWeight: 400–600
  data:
    fontFamily: "'DM Mono', 'Cascadia Mono', Consolas, monospace"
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

**Creative North Star: "Hot Press"**

The app is a dark control surface with the attitude of a screen-printed poster. Two inks on warm black: bone-white paper and one hot red. Type does the talking — a condensed, heavy display face for names and states, a plain humanist sans for everything you actually read, a mono for numbers.

The preview is the signal. Everything else is tooling that gets out of the way. **People come here to do a job, so the personality lives in the edges (wordmark, empty states, section titles, loaders) and never in the way of a control.**

## Colors

Only red and black, plus paper. No second brand color.

- **Signal Red** (`#f0261c`): the one accent. Live, selected, recording, section markers, loaders.
- **Paper** (`#f1ece4`): text, and the fill of the single primary action in an area.
- **Warm black stack** (`#0a0909` → `#252120`): page, panels, inputs, hover.
- **Hairlines** (`#2b2624` / `#3d3633`): dividers and control outlines.
- Green / amber / rose exist only as status (success, warning, error). They never decorate.

**The One Ink Rule.** Red marks state or identity. It is never body text, never a neutral border.

**The One Primary Rule.** Per area there is at most one paper-filled button (Encender cámara, Importar video, Exportar). Everything else is a quiet outlined control.

**The Flat Surface Rule.** No vignettes, glows, blurs, film grain or glossy gradients on surfaces. Texture comes only from the halftone dot field in empty states.

## Typography

Self-hosted from `vendor/fonts/` (all SIL OFL): **Archivo** (variable weight + width), **Instrument Sans** (variable), **DM Mono**.

- **Display** (Archivo 850, width 68–75%, uppercase): wordmark, empty-state titles (`clamp(34px, 4.4vw, 60px)`, leading 0.95), section titles (16px, +0.03em), timeline track names.
- **UI** (Instrument Sans 12.5–13.5px): buttons, labels, help. Word spacing is opened slightly (`0.06em`) because the face sets tight.
- **Data** (DM Mono 11px): timecodes, file details, numeric readouts. Selects and normal text inputs use the UI face, not mono.

**The Plain Words Rule.** A label says what the control does for the person, not how it works. "Fluidez / Detalle", not "intervalo de análisis"; "Color y luz", not "ajuste fino"; "Sincronizar con la música", not "Edit Assist". Low-level sliders keep their unit but get a human name, and anything a typical user will not touch lives inside a fold.

**The Readable Label Rule.** No functional label under 11px.

## Layout

- **Desktop:** preview area (`flex: 1`) + control panel `clamp(336px, 29vw, 408px)`. Header 52px, three columns: wordmark, mode switch, actions.
- **Video editor:** preview, splitter, inspector (`clamp(300px, 25vw, 400px)`), timeline docked below.
- **Rhythm:** groups are separated by 24px and a hairline; controls inside a group by 8–12px. Nothing sits flush against the control above it. File details, button pairs and color palettes always get their own gap.
- **Mobile (≤900px):** the panel becomes a bottom sheet; the capture HUD is thumb-reachable; every tool shows its name next to its icon; touch targets are at least 40px.

## Components

- **Buttons:** default = `surface-2` + `border-light`; primary = paper + ink; disabled never looks like an enabled primary.
- **Segmented control** (`.seg` / `.seg-btn`): the single pattern for "pick one of a few" (face label mode, looks). Active = paper fill.
- **Fold** (`details.fold`): plain-language summary, fine controls inside. Used for beat-sync fine tuning.
- **Section title:** display face, 6px red square marker.
- **Dot loaders** (`.dot-loader`, `.dot-loader-lg`): one element, a dot grid revealed by a moving mask. Sweep for inline/busy buttons, ripple for full-stage waits. Static under `prefers-reduced-motion`.
- **Empty states:** poster composition — huge condensed title, one primary action, a local-processing note, and a red halftone field rising from the bottom edge.
- **Face label:** `Ninguna` (default, bare box) / `Texto` / `Coordenadas`. The text field only appears for `Texto`.
- **Timeline:** quiet track labels in the display face, a 3px red bar on the active one; the playhead is a 1px line with a paper cap.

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
