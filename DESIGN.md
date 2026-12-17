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

**Creative North Star: "Technical Editorial"**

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

Self-hosted from `vendor/fonts/` (SIL OFL): **Geist** (language) and **Geist Mono** (labels, data).

- **Wordmark:** `hatewebcam`, Geist 600, lowercase, -0.03em. No dot, no mark.
- **Empty-state titles:** Geist 500, `clamp(28px, 3.4vw, 44px)`, -0.035em, sentence case.
- **Section titles:** Geist Mono 11px, uppercase, +0.08em, secondary color. No marker.
- **Controls / help:** Geist 12.5–13.5px.
- **Data and captions** (timecode, track names, field captions): Geist Mono 10.5–11px.

**The Icon Rule.** One set (Lucide, thin line, 1.75 stroke) drawn as CSS masks at 1em, always centered on the text line. Icons carry meaning: section titles, mode tabs, detectors, buttons and status. Status is icon + color, not a sentence (text stays for screen readers and tooltips). No dots, marker squares or halftone fields.

**The Spacing Contract.** Control rows 8px, groups 16–24px, nothing interactive touches a neighbour.

**The Plain Words Rule.** A label says what the control does for the person, not how it works.

**The Readable Label Rule.** No functional label under 10.5px.

## Layout

- **Desktop:** preview area (`flex: 1`) + control panel `clamp(336px, 29vw, 408px)`. Header 52px, three columns: wordmark, mode switch, actions.
- **Video editor:** preview, splitter, inspector (`clamp(300px, 25vw, 400px)`), timeline docked below.
- **Rhythm:** groups are separated by 24px and a hairline; controls inside a group by 8–12px. Nothing sits flush against the control above it. File details, button pairs and color palettes always get their own gap.
- **Mobile (≤900px):** the panel becomes a bottom sheet; the capture HUD is thumb-reachable; every tool shows its name next to its icon; touch targets are at least 40px.

## Components

- **Buttons:** default = `surface-2` + `border-light`; primary = paper + ink; disabled never looks like an enabled primary.
- **Segmented control** (`.seg` / `.seg-btn`): the single pattern for "pick one of a few" (face label mode, looks). Active = paper fill.
- **Fold** (`details.fold`): plain-language summary, fine controls inside. Used for beat-sync fine tuning.
- **Section title:** mono caption, no marker.
- **Dot loaders** (`.dot-loader`): the only dot motif, and only while something is busy.
- **Empty states:** one large sentence-case title, one line of help, one primary action, a local-processing note. Nothing else.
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
