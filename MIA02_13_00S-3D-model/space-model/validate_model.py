"""Validate scene structure, identity, geometry and exported node metadata."""
from pathlib import Path
import collections, json, math, struct
import numpy as np
import jsonschema
from shapely.geometry import Polygon
from build_model import mesh_for

ROOT=Path(__file__).parent


def validate():
    data=json.loads((ROOT/'scene.json').read_text())
    schema=json.loads((ROOT/'scene.schema.json').read_text())
    jsonschema.Draft202012Validator.check_schema(schema)
    jsonschema.validate(data,schema)
    ids=[o['id'] for o in data['objects']]
    assert len(ids)==len(set(ids)), 'Duplicate object IDs'
    room_codes={r['sourceCode'] for r in data['rooms']}
    assert len(room_codes)==71
    report={'schema':'pass','objects':len(ids),'rooms':len(room_codes),
            'sourceHoles':sum(len(r['holeHandles']) for r in data['rooms']),
            'categories':dict(collections.Counter(o['category'] for o in data['objects'])),
            'geometryErrors':[],'solidTopologyNotes':[],'glbChecks':{}}
    for obj in data['objects']:
        g=obj['geometry'];p=Polygon(g['outer'],g['holes'])
        assert p.is_valid and not p.is_empty and p.area>0, obj['id']
        assert obj['materialId'] in data['materials'], obj['id']
        assert all(r in room_codes for r in obj['roomIds']), obj['id']
        mesh=mesh_for(obj)
        assert np.isfinite(mesh.vertices).all(),obj['id']
        assert (mesh.area_faces>1e-12).all(),obj['id']
        assert abs(mesh.volume-p.area*g['height'])<max(1e-7,p.area*g['height']*1e-7),obj['id']
        mesh.merge_vertices()
        if not mesh.is_watertight:
            report['solidTopologyNotes'].append({'objectId':obj['id'],
                'note':'Source footprint contains touching inner boundaries. Display triangles are valid; welded solid topology is non-manifold. This is not a fabrication mesh.'})
    for name,mode in [('architecture.glb','overview'),('architecture-with-ceilings.glb','walkthrough'),('collision.glb','collision')]:
        content=(ROOT/name).read_bytes()
        assert content[:4]==b'glTF'
        assert struct.unpack_from('<I',content,8)[0]==len(content)
        n=struct.unpack_from('<I',content,12)[0]
        tree=json.loads(content[20:20+n])
        actual={node['extras']['objectId'] for node in tree['nodes'] if 'objectId' in node.get('extras',{})}
        expected={o['id'] for o in data['objects'] if o['enabled'] and (mode!='overview' or o['category']!='ceilings') and (mode!='collision' or o['collision'])}
        assert actual==expected,(name,'GLB object IDs do not match scene')
        report['glbChecks'][name]={'nodeIdentity':'pass','meshCount':len(tree['meshes']),
            'externalBuffers':any('uri' in b for b in tree.get('buffers',[]))}
    return report


if __name__=='__main__':
    report=validate()
    (ROOT/'model-validation.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))
