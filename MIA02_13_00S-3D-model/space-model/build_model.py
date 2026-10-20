"""Rebuild display/collision GLBs from scene.json. No application or network calls."""
from pathlib import Path
import argparse, json, math
import numpy as np
import trimesh
from shapely.geometry import Polygon, shape
from shapely import make_valid, constrained_delaunay_triangles


def polygons(g):
    if g.is_empty:
        return
    if g.geom_type == 'Polygon':
        yield g
    elif hasattr(g, 'geoms'):
        for child in g.geoms:
            yield from polygons(child)


def mesh_for(obj):
    g = obj['geometry']
    poly = make_valid(Polygon(g['outer'], g.get('holes', [])))
    parts = []
    for p in polygons(poly):
        if p.area < 1e-8:
            continue
        # GEOS constrained triangulation preserves holes and avoids zero-area
        # cap triangles caused by collinear vertices in this CAD plan.
        vertices=[]
        faces=[]
        indices={}
        for triangle in constrained_delaunay_triangles(p).geoms:
            face=[]
            for xy in list(triangle.exterior.coords)[:3]:
                if xy not in indices:
                    indices[xy]=len(vertices)
                    vertices.append(xy)
                face.append(indices[xy])
            faces.append(face)
        m = trimesh.creation.extrude_triangulation(np.asarray(vertices), np.asarray(faces), g['height'])
        m.vertices = m.vertices[:, [0, 2, 1]]
        m.vertices[:, 1] += g.get('baseY', 0)
        m.faces = m.faces[:, [0, 2, 1]]
        parts.append(m)
    if not parts:
        raise ValueError(f"Empty geometry: {obj['id']}")
    m = trimesh.util.concatenate(parts)
    # Flat normals give crisp architectural edges, rather than rounded walls.
    m.unmerge_vertices()
    return m


def transform_for(obj):
    t = obj['transform']
    matrix = trimesh.transformations.rotation_matrix(t['rotationY'], [0, 1, 0])
    matrix[:3, :3] = matrix[:3, :3] @ np.diag(t['scale'])
    matrix[:3, 3] = t['position']
    return matrix


def make_scene(data, mode='overview'):
    scene = trimesh.Scene(base_frame='space')
    scene.metadata = {'modelId': data['id'], 'units': 'metre', 'upAxis': '+Y',
                      'sourceOfTruth': 'scene.json', 'mode': mode,
                      'sourceElevationM': data['coordinates']['sourceFloorElevationM']}
    groups=set()
    for obj in data['objects']:
        if mode == 'collision':
            if not obj['collision']:
                continue
        elif mode == 'overview' and obj['category'] == 'ceilings':
            continue
        if not obj.get('enabled', True):
            continue
        if obj['category'] not in groups:
            scene.graph.update(frame_to=obj['category'], frame_from='space')
            groups.add(obj['category'])
        mesh = mesh_for(obj)
        mat = data['materials'][obj['materialId']]
        mesh.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
            name=obj['materialId'], baseColorFactor=mat['baseColor'],
            metallicFactor=mat.get('metallic', 0), roughnessFactor=mat.get('roughness', .85),
            alphaMode='BLEND' if mat['baseColor'][3] < 1 else 'OPAQUE', doubleSided=True))
        scene.add_geometry(mesh, node_name=obj['id'], geom_name=obj['id'],
                           parent_node_name=obj['category'], transform=transform_for(obj))
    return scene


def export(data, target):
    target.mkdir(parents=True, exist_ok=True)
    lookup = {o['id']: o for o in data['objects']}
    report = {'modelId': data['id'], 'files': {}}
    for mode, name in [('overview', 'architecture.glb'), ('walkthrough', 'architecture-with-ceilings.glb'),
                       ('collision', 'collision.glb')]:
        scene = make_scene(data, mode)
        def metadata(tree):
            # Explicit GPU buffer targets also satisfy Khronos performance hints.
            for mesh in tree['meshes']:
                for primitive in mesh['primitives']:
                    for accessor_index in primitive.get('attributes', {}).values():
                        accessor=tree['accessors'][accessor_index]
                        tree['bufferViews'][accessor['bufferView']]['target']=34962
                    if 'indices' in primitive:
                        accessor=tree['accessors'][primitive['indices']]
                        tree['bufferViews'][accessor['bufferView']]['target']=34963
            for node in tree['nodes']:
                o = lookup.get(node.get('name'))
                if o:
                    node['extras'] = {'objectId': o['id'], 'category': o['category'],
                                      'roomIds': o['roomIds'], 'source': o['source'],
                                      'confidence': o['confidence'], 'collision': o['collision']}
            tree['asset']['generator'] = 'MIA02 source-traceable model preparation / trimesh'
        payload = trimesh.exchange.gltf.export_glb(scene, include_normals=True, tree_postprocessor=metadata)
        (target / name).write_bytes(payload)
        report['files'][name] = {'bytes': len(payload), 'meshes': len(scene.geometry),
            'triangles': sum(len(m.faces) for m in scene.geometry.values()),
            'bounds': scene.bounds.tolist()}
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--scene', type=Path, default=Path(__file__).with_name('scene.json'))
    parser.add_argument('--out', type=Path, default=Path(__file__).parent)
    args = parser.parse_args()
    data = json.loads(args.scene.read_text())
    report = export(data, args.out)
    (args.out / 'export-report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))
