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

## Accessibility & Inclusion
Polish controls, keyboard shortcuts, readable type and accessible labels. No decorative eyebrows or unnecessary numbering.
