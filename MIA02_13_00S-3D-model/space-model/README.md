# MIA02_13 / floor 00S — editable 3D study model

Prepared from `MIA020300S.layout_2666(1).dxf` for the AI architectural editor demo. No viewer, editor, API server or VR application is included.

## Open these first

- **`architecture.glb`**: roofless model for orbiting, inspection and object selection.
- **`architecture-with-ceilings.glb`**: same model with separate assumed ceilings for eye-level inspection.
- **`scene.json`**: editable source of truth. Objects have persistent IDs, local polygon extrusions, transforms, materials, room associations and source DXF handles.
- **`preview-overview.png` / `preview-interior.png`**: actual renders of the generated geometry.
- **`scene.schema.json`**: matching JSON Schema, Draft 2020-12.
- **`collision.glb`**: triangle-mesh input for later collision work, not a ready physics setup.
- **`walking-regions.geojson`**: all 71 room polygons in local XZ metres, with candidate-walking flags. This is a local-coordinate dataset, not geographic GeoJSON or a validated navmesh.

The roofless model contains 598 separate meshes, roughly 14,000 triangles and no external textures or required compression extensions. The full editable source has 669 objects: 71 floors, 71 ceilings, 211 recovered wall pieces, 27 low wall/sill pieces, 16 structural obstructions, 86 thin partitions, 94 door leaves, 42 inferred glazing panels and 51 schematic railing bars. Separate meshes support selection; a later renderer can batch them when needed.

## What the source actually contains

The converted DXF is a layered 2D plan. Recursive expansion of the placed blocks found no architectural solids, meshes, 3D faces or 3D polylines. Some **unused** network/rack block definitions contain 3D symbols; those do not form a building model. The original DWG is included unchanged, but it was **not decoded**, so conversion completeness cannot be established.

Unlike an image, the CAD contains precise vector geometry, distinct wall/window/door layers, 71 closed room boundaries, 71 room identifiers and 17 room exclusions. INFO XDATA links each room polygon to its exact identifier and links the exclusions to their parent spaces. These relationships were retained.

The DXF header says unitless. Metres are strongly established by the labelled scale bar, door widths and gross-floor area: the outline measures **1722.040175 m²**, matching the source field **1722.04 m²**. The source identifies building **MIA02_13**, floor **00S**, with elevation datum **−2.94 m**. That datum provides no wall height.

Room polygons total **1578.110052 m²** before exclusions and **1568.073776 m²** after them. The stored SLA field is **1587.16 m²**. These are different source quantities and have not been forced to agree. Rooms **032 and 033** fall outside the main gross-floor outline and remain included.

## Reconstruction and uncertainty

Closed wall faces were recovered from MURI/MURI_SOTTILI linework. Missing strips were reconstructed from measured parallel faces, with room-overlap and width/length checks. Their source handles and a medium footprint-confidence label are retained. MURI_VISTA-dependent faces are treated as low walls/sills; this interpretation needs on-site confirmation. M_PANNELLI supplies the thin cubicle partitions, including measured 8 mm faces.

Sixteen small room exclusions coincide with structural linework and are represented as columns/obstructions. The seventeenth exclusion belongs to room 032 and remains a stair void. All 17 exclusions remain absent from their room floor meshes.

Doors retain their actual drawn-open footprint, with an assumed height. Glazing is inferred by clustering FINESTRE line pairs. There are no verified window elevations, lintel relationships or vertical openings; overhead gaps are not fabricated. Railings are schematic top bars, without inferred posts. The ceiling variant follows room outlines and is an approximation.

**All vertical dimensions and materials are demo assumptions:**

| Dimension | Assumed value |
| --- | ---: |
| Wall height / ceiling underside | 3.00 m |
| Door / thin partition height | 2.10 m |
| Window sill / glazing head | 0.90 / 2.70 m |
| Glazing thickness | 0.03 m |
| Room floor thickness / ceiling thickness | 0.12 / 0.10 m |
| Railing top bar base / depth | 1.05 / 0.04 m |

Stairs, ramps, external grade and tiered classroom seating are **not reconstructed vertically**. Spaces 004, 025, 026, 013b, 020b, 027, 032 and 033 are flat stair/landing placeholders based on overlapping SCALE linework and are excluded from candidate walking. Other room elevations still need verification. MEP, network symbols, furniture/seating layout and annotation remain in the source CAD rather than being invented as 3D objects.

This is a source-traceable visualization model, not measured BIM or a fabrication model. One source wall footprint has inner rings that touch at a point: its render triangles are valid, but its welded solid topology is non-manifold. `model-validation.json` identifies it. The collision export needs application-level collision, clearance and doorway testing before navigation can be called ready.

## Coordinates and future editing

All scene and GLB distances are **metres**, using a right-handed **Y-up** frame. The walking floor is local Y=0. The source floor datum is metadata rather than a baked translation.

```
sceneX = CAD_X − originX
sceneY = height above this floor
sceneZ = −(CAD_Y − originY)
absolute source elevation = sceneY − 2.94
```

The exact origin is in `scene.json.coordinates.cadOriginXY`. No geographic north is asserted. Each object has a local footprint, a base elevation/height and a transform; do not apply the CAD conversion again after loading GLB.

Use `objects[].id` as identity, also exported to **GLB node `extras.objectId`**. Preserve it across edits. GLB node array indices and display names are not identity. `roomIds` on objects use original room codes such as `011`; room catalogue/viewpoint IDs use `room-011`.

The intended next step is SvelteKit + Threlte/Three.js displaying GLB, with validated JSON actions updating these source objects. Architectural objects should start locked. Add optional furniture/exhibits as separate polygon-extrusion objects in the corresponding categories rather than baking them into the shell. Recompute walking candidates after structural edits; the supplied regions describe the initial source plan. Metre scale, separate collision geometry and starting viewpoints prepare the data for later WebXR work; no VR support is implemented here.

**Object geometry is authoritative.** Top-level `assumptions` describes the extraction defaults; changing that metadata alone does not resize an existing object. Edit each target's `geometry.height`, `transform`, `materialId` or `enabled`, validate, and rebuild. Changing a floorplan requires re-extraction/recovery. Future API batches should include `expectedRevision`, resolve stable IDs, validate values/references/polygon topology and clearances, then commit atomically and increment `revision`. The action vocabulary in `editContract` is design guidance, not an implemented API.

## Rebuild and validate

Python 3.12 was used. From this directory, create your usual virtual environment and install `requirements.txt` (for example, `uv pip install -r requirements.txt`).

```sh
python build_model.py
python validate_model.py
```

To reproduce the scene from the included source and preserved recovery data:

```sh
python extract_scene.py 'source/MIA020300S.layout_2666(1).dxf'
python build_model.py
python validate_model.py
```

`provenance/` contains the source audit, recovered footprints, unresolved linework and diagnostic scripts. Those diagnostic scripts can be run with explicit input/output arguments; wall recovery also needs Matplotlib. Preserved recovery outputs are the inputs to `extract_scene.py`, so regeneration of those diagnostic files is optional.

`gltf-validation.json` records checks by the Khronos glTF Validator. `model-validation.json` records schema, unique identity, valid polygons, positive dimensions, finite vertices, nondegenerate faces, extrusion volume and GLB node-identity checks. The validation reports document file/geometry correctness rather than architectural measurement accuracy.

Format references: [Khronos glTF specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html), [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator), [ezdxf](https://ezdxf.readthedocs.io/en/stable/), [Shapely constrained triangulation](https://shapely.readthedocs.io/en/stable/reference/shapely.constrained_delaunay_triangles.html).

