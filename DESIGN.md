---
version: alpha
name: Markdown Resume Micro — Swiss Editorial Workbench
description: >
  A Swiss editorial typography workbench on warm archival paper (#FAF9F6) with
  crisp warm ink (#141413), quiet oat tool chrome, hairline split panes,
  tabular page metrics, and untouched print-ready resume themes in
  styles/resume.css.

colors:
  primary: "#141413"
  on-primary: "#FAF9F6"
  primary-hover: "#2B2A27"
  accent-press: "#9A3412"
  canvas: "#FAF9F6"
  surface-oat: "#F3F1EC"
  surface-oat-strong: "#E7E4DC"
  surface-sheet: "#FFFFFF"
  hairline: "#DEDBD2"
  hairline-strong: "#C3BFB4"
  ink: "#141413"
  ink-secondary: "#57554F"
  ink-muted: "#706D65"
  semantic-danger: "#9A3412"

typography:
  brand-title:
    fontFamily: "'Inter', 'Helvetica Neue', Helvetica, 'Segoe UI', Arial, sans-serif"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.015em
  pane-label:
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: 0.02em
  control-md:
    fontFamily: "'Inter', 'Helvetica Neue', Helvetica, 'Segoe UI', Arial, sans-serif"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.2
  editor-code:
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.55
  meta-caption:
    fontFamily: "'Inter', 'Helvetica Neue', Helvetica, 'Segoe UI', Arial, sans-serif"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4

rounded:
  none: 0px
  xs: 4px
  sm: 6px
  md: 8px

spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px

motion:
  state-change:
    duration: 140ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  press-feedback:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)

components:
  toolbar:
    backgroundColor: "{colors.surface-oat}"
    textColor: "{colors.ink}"
    height: 52px
    padding: "10px 16px"
  button-secondary:
    backgroundColor: "{colors.surface-sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.control-md}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.control-md}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  editor-pane:
    backgroundColor: "{colors.surface-sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.editor-code}"
  preview-desk:
    backgroundColor: "{colors.canvas}"
  preview-sheet:
    backgroundColor: "{colors.surface-sheet}"
    rounded: "{rounded.none}"
  colophon-footer:
    backgroundColor: "{colors.surface-oat}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.meta-caption}"
    padding: "8px 16px"
---

# DESIGN.md — Markdown Resume Micro

## Overview

Markdown Resume Micro is a Swiss editorial typography workbench: a quiet, zero-tracking Markdown editor paired side-by-side with a live A4 paper sheet preview. The workspace uses warm archival paper (`{colors.canvas}`, `#FAF9F6`), crisp archival press ink (`{colors.ink}`, `#141413`), and oat toolbar surfaces (`{colors.surface-oat}`, `#F3F1EC`) separated strictly by 1px hairlines so the resume typography itself commands full attention.

The three print themes inside `styles/resume.css` (`classic`, `modern`, `compact`) are invariant domain artifacts and remain completely decoupled from application chrome.

## Colors

- **Primary Ink (`#141413`)**: Wordmark, primary `Print / Save as PDF` action, and primary control labels.
- **Archival Paper (`#FAF9F6`)**: Preview desk backdrop and label ink on dark primary actions.
- **Oat Chrome (`#F3F1EC` / `#E7E4DC`)**: Toolbar, pane subheaders, status strip, and colophon footer.
- **Press Sheet (`#FFFFFF`)**: Markdown writing pane and simulated A4 resume sheet.
- **Hairline (`#DEDBD2` / `#C3BFB4`)**: 1px structural rules between panes, toolbar, and controls.
- **Press Rust (`#9A3412`)**: Single restrained keyboard focus indicator (`>= 6.9:1` contrast on both `#FFFFFF` and `#FAF9F6`).

## Typography

Zero external fonts are loaded (preserving `default-src 'self'` CSP and offline use). Interface controls pair a clean humanist sans stack with a monospace metadata and Markdown source face, using `tabular-nums` for page geometry (`210 x 297 mm`) and status timings. Heading weights never exceed `600`.

## Layout

- **Desktop (`> 900px`)**: Full-viewport `100vh` flex shell with a 52px top toolbar, a balanced 50/50 split-pane `<main class="workspace">` divided by a 1px vertical hairline, and a quiet 36px colophon footer.
- **Preview Sheet**: Centered A4 sheet (`max-width: 210mm`, `min-height: 297mm`, `18mm 16mm` padding) resting on the warm paper desk.
- **Mobile (`<= 900px`)**: Single-column stack with the editor pane on top (`min-height: 44vh`), preview sheet below, and wrapped toolbar actions without horizontal overflow.
- **Print (`@media print`)**: `.no-print` chrome (toolbar, editor pane, colophon footer) disappears completely; the resume article prints edge-to-edge with `@page { margin: 14mm; }`.

## Elevation & Depth

Depth relies on subtle tonal paper steps (`#FAF9F6` desk vs. `#FFFFFF` sheet vs. `#F3F1EC` chrome) and crisp 1px hairlines. The preview sheet adds only a faint warm-neutral paper edge shadow (`0 1px 3px rgba(20, 20, 19, 0.06), 0 10px 26px -14px rgba(20, 20, 19, 0.12)`).

## Shapes

Controls use `{rounded.sm}` (`6px`) to distinguish tool chrome from the crisp sharp corners (`0px`) of the printed A4 paper sheet.

## Motion & Micro-interaction

Interactions are immediate and tactile. Buttons transition only `background-color`, `border-color`, and `transform` over `120-140ms` using `cubic-bezier(0.23, 1, 0.32, 1)`, with `transform: scale(0.97)` on `:active`. Hover states are gated behind `@media (hover: hover) and (pointer: fine)`, and `@media (prefers-reduced-motion: reduce)` suppresses motion.

## Voice & Content Strategy

Sentence-case labels throughout, zero exclamation marks, zero decorative emojis, and plain operational language (`Autosaves to this browser only`, `Local only`, `210 × 297 mm`).

## Components

- **Toolbar (`toolbar`)**: Left wordmark + static `A4 · 210 × 297 mm` tabular spec; right control cluster preserving exact Tab order (`#theme`, `#load-sample`, `#open-md`, `#export-md`, `#export-html`, `#print`).
- **Editor Pane (`editor-pane`)**: Monospace source header (`Markdown source` / `Local only`), full-height `<textarea id="editor">` with inset focus ring (`outline-offset: -2px`), and local autosave status bar.
- **Preview Pane (`preview-pane`)**: Tab-focusable scroll region (`tabindex="0"`) containing `<article id="preview" class="resume theme-classic">`.
- **Colophon Footer (`colophon-footer`)**: Quiet archival paper strip linking to `https://muhibkarim.me/`, the source repository, and `https://buymeacoffee.com/muhib.karim` using text links (zero third-party image requests).

## Do's and Don'ts

- Do keep all three resume themes in `styles/resume.css` isolated from app chrome CSS.
- Do keep the toolbar Tab order exact so keyboard navigation steps cleanly across all controls before entering `#editor` and `.preview-pane`.
- Do maintain `outline-offset <= 0` on `#editor` and `.preview-pane` focus rings so overflow clipping never hides focus.
- Don't add external fonts, scripts, shields.io badge images, gradients, colored glows, or decorative emojis.
