"""One-file-specific DXF reconstruction, preserving source handles and assumptions.

Requires the source audit and recovered wall GeoJSON distributed in provenance/.
No generic CAD importer and no app/UI are implemented here.
"""
from pathlib import Path
import argparse, collections, hashlib, json, math
import ezdxf
from ezdxf import path
from shapely import make_valid, set_precision
from shapely.geometry import Polygon, LineString, Point, shape, mapping
from shapely.ops import unary_union

ROOT = Path(__file__).parent


def poly_parts(g):
    if g.is_empty: return []
    if g.geom_type == 'Polygon': return [g]
    return [p for child in getattr(g, 'geoms', []) for p in poly_parts(child)]


def dump(p, value):
    p.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + '\n')


def extract(source):
    audit = json.loads((ROOT/'provenance/source_audit.json').read_text())
    walls = json.loads((ROOT/'provenance/walls.geojson').read_text())
    d = ezdxf.readfile(source)
    m = d.modelspace()
    gross = next(e for e in m if e.dxf.layer == 'SUPLORDAPIANO')
    gp = Polygon([(v.x,v.y) for v in path.make_path(gross).flattening(.005)])
    cx,cy = gp.centroid.x,gp.centroid.y
    # Bounding-box centre keeps the coordinate conversion easy to reverse.
    x0,y0,x1,y1 = gp.bounds
    origin = [(x0+x1)/2, (y0+y1)/2]
    rooms = []
    objects = []
    room_polys = {}
    holes_by_handle = {h['handle']:h for h in audit['holes']}
    materials = {
        'wall': {'baseColor':[.83,.84,.82,1], 'roughness':.93},
        'column': {'baseColor':[.56,.63,.66,1], 'roughness':.9},
        'floor': {'baseColor':[.64,.70,.69,1], 'roughness':.95},
        'classroom-floor': {'baseColor':[.73,.73,.67,1], 'roughness':.9},
        'service-floor': {'baseColor':[.68,.73,.74,1], 'roughness':.9},
        'unresolved-floor': {'baseColor':[.77,.63,.40,1], 'roughness':.95},
        'glass': {'baseColor':[.27,.63,.75,.32], 'roughness':.18},
        'door': {'baseColor':[.39,.27,.17,1], 'roughness':.7},
        'partition': {'baseColor':[.70,.75,.73,1], 'roughness':.7},
        'railing': {'baseColor':[.24,.33,.36,1], 'roughness':.35,'metallic':.65},
        'ceiling': {'baseColor':[.87,.88,.86,1], 'roughness':1},
    }

    def ring(coords, center):
        # CAD XY -> scene XZ; no mirroring of the physical building.
        return [[x-origin[0]-center[0], -(y-origin[1])-center[2]] for x,y,*_ in coords]

    def add(id, name, category, p, base, height, material, source, room_ids=None,
            confidence='source-footprint-assumed-height', collision=True, **extra):
        # A micrometre grid removes numerical slivers before local translation.
        # Rounding serialized ring vertices independently can self-intersect.
        p=make_valid(set_precision(make_valid(p),1e-6))
        parts=poly_parts(p)
        for i,part in enumerate(parts):
            if part.area<1e-7: continue
            object_id=id if len(parts)==1 else f'{id}-{i}'
            center=[round(part.centroid.x-origin[0],6),0,round(-(part.centroid.y-origin[1]),6)]
            obj={'id':object_id, 'name':name, 'category':category, 'roomIds':room_ids or [],
                 'enabled':True, 'materialId':material, 'collision':collision,
                 'transform':{'position':center, 'rotationY':0, 'scale':[1,1,1]},
                 'geometry':{'type':'extrudedPolygon','outer':ring(part.exterior.coords,center),
                             'holes':[ring(h.coords,center) for h in part.interiors],
                             'baseY':base,'height':height},
                 'source':source,'confidence':confidence, 'verticalDimensions':'assumed', **extra}
            objects.append(obj)
        return objects[-1] if parts else None

    stair_lines=[]
    for e in m:
        if e.dxf.layer=='SCALE' and e.dxftype() in ['LINE','LWPOLYLINE']:
            pts=[(v.x,v.y) for v in path.make_path(e).flattening(.005)]
            if len(pts)>1:stair_lines.append(LineString(pts))
    stairs=unary_union(stair_lines)
    classroom={'019':'T.0.3','018':'T.0.4','002':'T.0.2','001':'T.0.1'}
    for r in audit['rooms']:
        p=make_valid(Polygon(r['xy']))
        for hh in r['holeHandles']:
            p=p.difference(Polygon(holes_by_handle[hh]['xy']))
        rid=r['roomId'];room_polys[rid]=p
        stair_length=stairs.intersection(p).length
        stair_placeholder=stair_length>4 and stair_length/p.area>.3
        mat='unresolved-floor' if stair_placeholder else ('classroom-floor' if rid in classroom else ('service-floor' if p.area<15 else 'floor'))
        display=f"Space {rid}" + (f" / AULA {classroom[rid]}" if rid in classroom else '')
        obj=add(f'floor-{r["handle"]}',display,'floors',p,-.12,.12,mat,
                {'handles':[r['handle'],r['labelHandle']]+r['holeHandles'],'layers':['SUPNETTAVANO','NUMERAZIONE','SUPNETTAVANO_FORI']},[rid],
                collision=not stair_placeholder)
        # Ceiling is a separate group and omitted from architecture.glb.
        add(f'ceiling-{r["handle"]}',f'Assumed ceiling / {rid}','ceilings',p,3,.10,'ceiling',
            {'handles':[r['handle']],'layers':['SUPNETTAVANO']},[rid],collision=False,
            confidence='assumed-ceiling-source-room-footprint')
        rooms.append({'id':f'room-{rid}','sourceCode':rid,'name':display,
            'floorObjectId':obj['id'],'grossAreaM2':r['areaGrossM2'],'netAreaM2':r['areaNetM2'],
            'polygonHandle':r['handle'],'labelHandle':r['labelHandle'],'holeHandles':r['holeHandles'],
            'flatStairPlaceholder':stair_placeholder,'stairLineLengthM':round(stair_length,3),
            'candidateWalkable':not stair_placeholder,
            'labelMatch':'visually-associated-classroom-text' if rid=='001' else 'INFO-XDATA-exact',
            'labelPosition':[round(r['labelXY'][0]-origin[0],6),0,round(-(r['labelXY'][1]-origin[1]),6)]})

    # Sixteen small floor exclusions coincide with drawn structural obstructions.
    # The separate 032 stair void is deliberately left open.
    wall_source=[]
    for e in m:
        if e.dxf.layer=='MURI' and e.dxftype() in ['LINE','LWPOLYLINE']:
            pts=[(v.x,v.y) for v in path.make_path(e).flattening(.005)]
            if len(pts)>1:wall_source.append((e.dxf.handle,LineString(pts)))
    for h in audit['holes']:
        if h['infoParentRoomId'] not in ['9786','14200']:continue
        p=Polygon(h['xy'])
        hs=[hd for hd,line in wall_source if line.distance(p)<.02]
        near=[r['roomId'] for r in audit['rooms'] if r['infoRoomId']==h['infoParentRoomId']]
        add('column-'+h['handle'],'Structural obstruction / source floor exclusion','columns',p,0,3,'column',
            {'handles':[h['handle']]+sorted(hs),'layers':['SUPNETTAVANO_FORI','MURI'],
             'method':'source-hole-footprint-corroborated-by-wall-linework'},near,
            confidence='inferred-structural-obstruction-assumed-height')

    for feat in walls['features']:
        p=shape(feat['geometry']);pr=feat['properties']
        # The recovery file controls actual source footprint and low/full classification.
        kind=pr.get('category',pr.get('kind','wall'))
        sill=kind in ['sill','low','sills','low-wall'] or pr.get('isSill',False)
        panel=kind in ['partition','panel','partitions']
        column=kind in ['column','columns']
        cat='sills' if sill else ('partitions' if panel else ('columns' if column else 'walls'))
        nearby=[rid for rid,rp in room_polys.items() if rp.distance(p)<.12]
        add(pr.get('id','wall-'+hashlib.sha256(p.wkb).hexdigest()[:12]),
            'Window sill / low wall' if sill else ('Thin source partition' if panel else 'Wall / structural element'),
            cat,p,0,.9 if sill else (2.1 if panel else 3),'wall' if not column else 'column',
            {'handles':pr.get('sourceHandles',pr.get('handles',[])),
             'layers':pr.get('sourceLayers',pr.get('layers',[])),
             'method':pr.get('method','source-linework-recovery')},nearby,
            confidence=pr.get('confidence','source-footprint-assumed-height'))

    # Existing door leaf outlines are already drawn in their open positions.
    for e in m.query('LWPOLYLINE'):
        if e.dxf.layer=='PORTE' and e.closed:
            p=Polygon([(v.x,v.y) for v in path.make_path(e).flattening(.005)])
            if p.area<.001:continue
            near=[rid for rid,rp in room_polys.items() if rp.distance(p)<.15]
            add('door-'+e.dxf.handle,'Door leaf / open as drawn','doors',p,0,2.1,'door',
                {'handles':[e.dxf.handle],'layers':['PORTE'],'state':'open-as-drawn'},near,
                confidence='source-leaf-footprint-assumed-height',collision=True)

    # Cluster paired source window lines, then infer one glazing plane per cluster.
    window_lines=[]
    for e in m:
        if e.dxf.layer=='FINESTRE' and e.dxftype() in ['LINE','LWPOLYLINE']:
            pts=[(v.x,v.y) for v in path.make_path(e).flattening(.005)]
            if len(pts)>1:window_lines.append((e.dxf.handle,LineString(pts)))
    clusters=poly_parts(unary_union([l.buffer(.045,cap_style=2) for _,l in window_lines]))
    for cluster in clusters:
        members=[(h,l) for h,l in window_lines if l.distance(cluster)<1e-6]
        longest=max(members,key=lambda t:t[1].length)[1]
        if longest.length<.25:continue
        rect=cluster.minimum_rotated_rectangle
        coords=list(rect.exterior.coords)[:4]
        edges=[(Point(coords[i]).distance(Point(coords[(i+1)%4])),coords[i],coords[(i+1)%4]) for i in range(4)]
        length,a,b=max(edges,key=lambda t:t[0]);length=max(.01,length-.09)
        dx,dy=(b[0]-a[0]),(b[1]-a[1]);n=math.hypot(dx,dy);ux,uy=dx/n,dy/n
        c=cluster.centroid
        p=Polygon([(c.x+sx*ux*length/2-sy*uy*.015,c.y+sx*uy*length/2+sy*ux*.015)
                   for sx,sy in [(-1,-1),(1,-1),(1,1),(-1,1)]])
        hs=sorted(h for h,_ in members)
        near=[rid for rid,rp in room_polys.items() if rp.distance(p)<.8]
        add('glazing-'+hs[0],'Glazing / inferred from FINESTRE','glazing',p,.9,1.8,'glass',
            {'handles':hs,'layers':['FINESTRE'],'method':'paired-lines-cluster-and-oriented-plane'},near,
            confidence='inferred-panel-and-assumed-elevations',collision=True)

    # Source rail plan represented as a top bar; posts and structural certification are not inferred.
    for e in m:
        if e.dxf.layer=='RINGHIERA' and e.dxftype() in ['LINE','LWPOLYLINE']:
            ps=[(v.x,v.y) for v in path.make_path(e).flattening(.005)]
            for i,(a,b) in enumerate(zip(ps,ps[1:])):
                line=LineString([a,b])
                if line.length<.15:continue
                add(f'rail-{e.dxf.handle}-{i}','Railing top bar / schematic','railings',line.buffer(.018,cap_style=2),1.05,.04,
                    'railing',{'handles':[e.dxf.handle],'layers':['RINGHIERA']},collision=False,
                    confidence='source-axis-assumed-section-and-height')

    source_digest=hashlib.sha256(source.read_bytes()).hexdigest()
    scene={'schemaVersion':'1.0.0','id':'mia02-13-00s','revision':1,
        'title':'MIA02_13 / floor 00S — reconstructed CAD study model',
        'coordinates':{'unit':'metre','handedness':'right','upAxis':'+Y',
            'cadOriginXY':origin,'sourceFloorElevationM':-2.94,'localWalkingFloorY':0,
            'cadToScene':'[cadX - originX, heightAboveFloor, -(cadY - originY)]',
            'sceneToCadXY':'[sceneX + originX, -sceneZ + originY]',
            'sceneToSourceElevation':'sceneY + sourceFloorElevationM'},
        'source':{'fileName':source.name,'sha256':source_digest,'dxfVersion':audit['dxfVersion'],
                  'originalDwgDecoded':False,'buildingCode':'MIA02_13','floorCode':'00S',
                  'unitEvidence':audit['unitInference']['evidence']},
        'assumptions':{'wallHeightM':3,'ceilingUndersideM':3,'ceilingThicknessM':.1,
            'slabThicknessM':.12,'doorHeightM':2.1,'sillHeightM':.9,
            'glazingHeadM':2.7,'glazingThicknessM':.03,'partitionHeightM':2.1,
            'railingTopBarBaseM':1.05,'railingTopBarDepthM':.04,
            'status':'unverified demo values; no source wall/ceiling/stair heights'},
        'limitations':[
            'DXF inspected; original DWG not decoded, so conversion completeness is unverified.',
            'Heights and materials are assumptions; this is a visualization study model, not measured BIM.',
            'Window panels are inferred from FINESTRE plan line clusters. No verified vertical opening sizes.',
            'Door leaves retain their drawn-open plan pose; no rig, hinge animation, or door automation.',
            'Stairs, ramps, tiered seating and external grade remain unresolved; stair floors are flat placeholders excluded from walking candidates.',
            'SUPNETTAVANO_FORI holes are preserved. Only source wall geometry is extruded, not arbitrary holes.',
            'Room 032/033 outlines are separate from gross footprint and remain included.',
            'Ceilings follow individual room outlines; unresolved wall-to-room gaps/lintels are not fabricated.',
            'Collision GLB is mesh input for future physics, not a validated collider or navmesh.',
            'MEP, network symbols, 2D annotation and furniture/seating layout lines remain source-only.',
            'Source polygons net 1568.07 m² differ from stored SLA 1587.16 m²; both are retained.'
        ],
        'materials':materials,'rooms':rooms,'objects':sorted(objects,key=lambda x:x['id']),
        'viewpoints':[
            {'id':'main-space-011','roomId':'room-011','eye':[18.88-origin[0],1.65,-(29.89-origin[1])],
             'target':[35-origin[0],1.65,-(32-origin[1])]},
            {'id':'east-space-007','roomId':'room-007','eye':[55.393-origin[0],1.65,-(39.4305-origin[1])],
             'target':[50-origin[0],1.65,-(43-origin[1])]}],
        'editContract':{'identity':'objects[].id, exported as GLB node extras.objectId',
            'sourceOfTruth':'scene.json','derivedFiles':['architecture.glb','architecture-with-ceilings.glb','collision.glb'],
            'rotationUnit':'radian','editableFields':['transform.position','transform.rotationY','transform.scale','materialId','geometry.height','enabled'],
            'futureActions':['moveObject','rotateObject','resizeObject','setMaterial','addObject','removeObject'],
            'validation':'validate IDs, finite values, positive dimensions, references, bounds and revision before committing an atomic edit batch; preserve provenance',
            'architectureProtection':'default locked in future UI; unlock structural edits explicitly; no lock enforcement exists in these data files'}}
    dump(ROOT/'scene.json',scene)
    features=[]
    for r in rooms:
        p=room_polys[r['sourceCode']]
        # This GeoJSON intentionally uses local CAD-aligned XY rather than geographic coordinates.
        from shapely import transform
        q=transform(p,lambda x,y:(x-origin[0],-(y-origin[1])),interleaved=False)
        features.append({'type':'Feature','id':r['id'],'properties':r,'geometry':mapping(q)})
    dump(ROOT/'walking-regions.geojson',{'type':'FeatureCollection','coordinateSystem':'local XZ metres, second coordinate = scene Z; not geographic',
        'status':'candidate room floor polygons only; no connectivity/clearance/navmesh validation', 'features':features})
    print(json.dumps({'rooms':len(rooms),'objects':len(objects),'categories':dict(collections.Counter(o['category'] for o in objects)),
                      'stairPlaceholders':[r['sourceCode'] for r in rooms if r['flatStairPlaceholder']]}))


if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('dxf',type=Path);args=ap.parse_args();extract(args.dxf)
