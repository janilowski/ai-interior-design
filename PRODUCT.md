# Product

<!-- impeccable:product-schema 1 -->

## Platform
web

## Stack
Bun, strict TypeScript, ESM, SvelteKit, Svelte 5 runes, Threlte and Three.js.

## Users
An architect exploring and arranging the supplied MIA02_13 floor 00S model locally.

## Product Purpose
Inspect a space in 3D, select objects, edit an arrangement by hand and ask Codex to perform real edits in the same scene.

## Operating Context
Single local demonstration. No accounts, cloud hosting or remote project database. Existing ChatGPT authentication remains inside the local Codex process.

## Capabilities and Constraints
The source package remains immutable. scene.json is authoritative; coordinates are metres and Y-up. All vertical dimensions are assumptions. Stairs and ramps remain unresolved and excluded from walking. Original architecture geometry and collisions are protected; appearance can be overridden separately in the user project. New exhibits have no invented CAD provenance.

## Evidence on Hand
MIA02_13_00S-3D-model/space-model contains scene.json, JSON Schema, 669 objects, 71 rooms, exported GLBs and validation reports.

## Product Principles
The 3D space leads. Hand and agent share atomic typed edits. Every edit is reversible. Local persistence is explicit. Integration errors leave the manual editor usable.

Improve surface depth through lighting and optical bump, never by distorting protected architecture. Share local texture data and cache static shadows. Keep an economy profile and on-demand rendering. Independently hide panels or temporarily focus the same canvas; store these device preferences outside the portable project.

Experimental native WebXR uses tracked floor-relative height, collision-checked teleport and snap turns. Reuse the render loop with economy lighting; restore the desktop camera on exit. The separate read-only HTTPS viewer never exposes the editor or Codex routes and never writes the project. Physical headset compatibility, performance and comfort remain unverified; virtual collision checks do not replace headset safety boundaries.

Editable ceiling, spot and point lights share atomic edits, history and persistence with furnishings. Store daylight with the project. Bound forward lighting to eight fixtures and two cached local spotlight shadows; unshadowed lights may pass through walls. Surface relief is optical, not displacement, collision geometry or a photometric simulation.

## Accessibility & Inclusion
Polish, English and Italian controls, keyboard shortcuts, readable type and accessible labels. Language changes preserve project data, not session history. User names and CAD identifiers remain unchanged. No decorative eyebrows or unnecessary numbering.
