---
name: Atelier
description: A calm architectural workspace with the shared 3D scene at its center.
colors:
  accent: "#286349"
  accent-hover: "#1b5138"
  accent-soft: "#e7eee8"
  selected-muted: "#4c6659"
  surface: "#ffffff"
  surface-soft: "#f6f7f5"
  surface-hover: "#edf0ed"
  canvas: "#e7eae5"
  ink: "#27352f"
  muted: "#68736d"
  line: "#e2e6e0"
  line-strong: "#cbd3cb"
  danger: "#a13a32"
  warning-bg: "#fff7e6"
  warning-ink: "#76531a"
  error-bg: "#fff0ed"
typography:
  display: { fontFamily: "Inter Variable, sans-serif", fontSize: "1.5rem", fontWeight: 650, letterSpacing: "-0.04em" }
  title: { fontFamily: "Inter Variable, sans-serif", fontSize: "0.875rem", fontWeight: 600 }
  body: { fontFamily: "Inter Variable, sans-serif", fontSize: "0.8125rem", lineHeight: 1.65 }
  label: { fontFamily: "Inter Variable, sans-serif", fontSize: "0.75rem", fontWeight: 500 }
  field: { fontFamily: "Inter Variable, sans-serif", fontSize: "0.75rem" }
  caption: { fontFamily: "Inter Variable, sans-serif", fontSize: "0.6875rem" }
rounded: { sm: "0.375rem", default: "0.625rem" }
spacing: { "1": "0.25rem", "2": "0.5rem", "3": "0.75rem", "4": "1rem", "5": "1.25rem", "6": "1.5rem", "8": "2rem", "10": "2.5rem" }
components:
  button: { backgroundColor: "{colors.surface}", textColor: "{colors.ink}", typography: "{typography.label}", rounded: "{rounded.sm}", padding: "0 0.75rem", height: "2.125rem" }
  button-quiet: { backgroundColor: "transparent", textColor: "{colors.ink}", typography: "{typography.label}", rounded: "{rounded.sm}", padding: "0 0.75rem", height: "2.125rem" }
  button-send: { backgroundColor: "{colors.accent}", textColor: "{colors.surface}", rounded: "{rounded.sm}", size: "2rem" }
  property-input: { backgroundColor: "{colors.surface-soft}", textColor: "{colors.ink}", typography: "{typography.field}", rounded: "{rounded.sm}", padding: "0 0.5rem", height: "2.125rem" }
  navigator: { backgroundColor: "{colors.surface-soft}", textColor: "{colors.ink}", typography: "{typography.label}" }
  navigator-selected: { backgroundColor: "{colors.accent-soft}", textColor: "{colors.accent}", rounded: "{rounded.sm}", padding: "0.75rem 0.5rem" }
---

# Design System: Atelier

## Overview

**Creative North Star: "Architect's workspace"**

A calm, polished tool for inspecting and arranging space. The 3D scene leads; quiet type and compact, readable panels keep manual editing and the assistant close to the work.

**Key Characteristics:**

- Dominant 3D scene.
- White panels and a mineral gray canvas.
- Forest green selection and actions.
- Compact controls with explicit states.

## Colors

Primary: forest green marks selection, focus, connected status and sending. Pale green supports selected rows; their secondary text uses selected-muted.

Neutral: white panels sit beside the mineral canvas and soft navigator. Dark ink carries content, muted ink carries supporting text, and fine lines divide tools. Warm warning and red error pairs distinguish failures.

## Typography

Inter Variable ships through `@fontsource-variable/inter`. The wordmark uses the display role; panel titles stay modest. Supporting labels use sentence case. Measurements use tabular numerals.

Body paragraphs use generous line height within compact panels. At wide desktops (minimum 1600px), body, label and caption sizes increase by one pixel; the wordmark reduces on narrow screens.

## Layout

The desktop workspace fills the viewport: header above navigator, flexible 3D center, and inspector with assistant. Default side widths are 15rem and 21rem; at 1200px they become 13rem and 19rem, and at 1600px they become 16rem and 23rem.

Below 1000px the navigator opens over the scene. Below 700px the scene occupies 66dvh and the inspector follows beneath it, with a visibility toggle. Header actions retain accessible names when their text is hidden. Use the shared spacing scale; keep related controls close and separate panel groups.

Keep the native language selector in the header, using language autonyms and an accessible localized label. Let translated labels wrap; do not shrink type to fit. On narrow screens hide the project heading, not the language selector or essential actions.

Both side panels can be hidden independently at every size; the same canvas expands without resetting the camera. Focus mode temporarily hides the header, panels and arrangement bars. Retain camera controls and a visible, keyboard-focused return action; V toggles the mode and Escape returns after leaving walking. Persist panel and quality preferences separately from the project, not focus mode.

## Elevation & Depth

Panels use tonal separation and fine dividers. The shared soft, offset shadow lifts the camera toolbar, narrow navigator and error notice. Model lighting conveys the scene's depth. Control transitions are brief; the working dot signals activity. Reduced motion disables animation and transitions.

## Shapes

Controls and selected rows have small rounded corners. Floating tools and the chat composer use the larger radius. Main panels remain rectangular; status dots are circular.

## Components

Buttons use outlined white or quiet transparent surfaces; hover uses surface-hover. The send button uses green and darkens on hover. Disabled controls reduce opacity; keyboard focus uses a visible green outline.

Property fields use soft surfaces, fine borders and visible units. The chat composer changes its border on focus. Navigation combines understated tabs, a green active underline, and pale green selected rows. Phosphor icons come through `unplugin-icons`; align them with labels and name every icon-only action.

Architectural surface controls reuse these fields for finish, color, roughness and pattern size. State explicitly that geometry is protected while appearance is editable. Show pattern size only for textured finishes; keep material reset and applying to the current room's walls beside these controls.

Textured finishes also expose optical bump strength. Furniture material controls use the same editor inside a native disclosure, below transforms and primary object actions. Keep rendering quality in a compact native disclosure over the scene. Balanced lighting adds cached shadows and a local reflection environment; economy reduces rendering cost without changing project materials.

Add lights through a compact native selector in the arrangement toolbar; allow it to wrap on phones. Reuse property fields for emitter position, target, luminous flux, beam angle and color, with a native enabled checkbox. Keep daylight in view settings but store it with the project. Explain the two-shadow budget and unshadowed wall leakage beside the light controls. Material help distinguishes optical relief from protected geometry.

Keep VR entry an explicit headset-icon action, with localized support and permission states. The read-only `/vr` viewer reuses the camera controls, room selector and language switcher without editor panels. Place movement and safety guidance below its canvas; keep import transient and distinguish unsupported hardware from a failed session. On phones let the header wrap rather than shrink controls. During immersion block project editing and force economy lighting without changing saved preferences.

## Do's and Don'ts

- Do keep the scene dominant and controls close to the work.
- Do reuse global tokens and established controls.
- Do retain readable states, units and accessible labels.
- Don't add decorative eyebrows or unnecessary numbering.
- Don't replace packaged fonts or the existing icon family.
