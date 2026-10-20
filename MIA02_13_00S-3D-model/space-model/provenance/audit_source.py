from pathlib import Path
import ezdxf, collections, json, math
from ezdxf import disassemble,bbox
from ezdxf.path import make_path
import argparse
ap=argparse.ArgumentParser();ap.add_argument('source',type=Path);ap.add_argument('--out',type=Path,default=Path(__file__).parent)
args=ap.parse_args();source=args.source;d=ezdxf.readfile(source)
root=args.out;root.mkdir(parents=True,exist_ok=True)
recur=list(disassemble.recursive_decompose(d.modelspace()))
geometry_3d=[]
for e in recur:
 if e.dxftype() in ['3DFACE','3DSOLID','BODY','REGION','MESH','SURFACE'] or (e.dxftype()=='POLYLINE' and not e.is_2d_polyline):
  geometry_3d.append({'handle':e.dxf.handle,'type':e.dxftype(),'layer':e.dxf.layer})
layer_z={}
for layer in sorted({e.dxf.layer for e in d.modelspace()}):
 es=[e for e in d.modelspace() if e.dxf.layer==layer]
 try:
  b=bbox.extents(es,fast=True)
  layer_z[layer]={'count':len(es),'min':list(b.extmin),'max':list(b.extmax)} if b.has_data else {'count':len(es)}
 except Exception as ex:layer_z[layer]={'error':str(ex)}
labels={e.dxf.handle:e for e in d.modelspace().query('INSERT') if e.dxf.name=='ID_VANI'}
rooms=[];holes=[]
for e in d.modelspace().query('LWPOLYLINE'):
 if e.dxf.layer not in ['SUPNETTAVANO','SUPNETTAVANO_FORI','SUPLORDAPIANO']:continue
 xy=[[p[0],p[1]] for p in make_path(e).flattening(0.001)]
 if xy[0]!=xy[-1]:xy.append(xy[0])
 area=abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(xy,xy[1:])))/2
 xd=[t.value for t in e.get_xdata('INFO') if t.code==1000] if e.has_xdata('INFO') else []
 data={'handle':e.dxf.handle,'layer':e.dxf.layer,'areaGrossM2':area,'xdataINFO':xd,'xy':xy,'closed':e.closed,'hasBulges':e.has_arc}
 if e.dxf.layer=='SUPNETTAVANO':
  le=labels.get(xd[1]) if len(xd)>1 else None
  data.update({'roomId':le.get_attrib_text('CODICE_VANO') if le else None,'labelHandle':le.dxf.handle if le else None,'infoRoomId':xd[2] if len(xd)>2 else None,'labelXY':list(le.dxf.insert)[:2] if le else None})
  rooms.append(data)
 elif e.dxf.layer=='SUPNETTAVANO_FORI':
  data['infoParentRoomId']=xd[2] if len(xd)>2 else None;holes.append(data)
 else:gross=data
for r in rooms:
 hs=[h for h in holes if h['infoParentRoomId']==r['infoRoomId']]
 r.update({'holeHandles':[h['handle'] for h in hs],'areaNetM2':r['areaGrossM2']-sum(h['areaGrossM2'] for h in hs)})
classrooms=[]
for e in d.modelspace().query('MTEXT'):
 classrooms.append({'text':e.plain_text(),'handle':e.dxf.handle,'xy':list(e.dxf.insert)[:2]})
report={
 'source':str(source),'dxfVersion':d.dxfversion,'headerUnits':d.header.get('$INSUNITS'),
 'unitInference':{'unit':'metre','confidence':'high','evidence':['Metric scale bar labelled 0 to 5 m spans 5 drawing units after INSERT scale 0.001.','Door swing radii commonly 0.75, 0.88, 0.8903, 0.9, 0.925 and 1.0 units.','PIANO_EDIFICIO metadata areas explicitly in m².']},
 'modelspaceEntityTypes':dict(collections.Counter(e.dxftype() for e in d.modelspace())),
 'recursiveEntityTypes':dict(collections.Counter(e.dxftype() for e in recur)),
 'inserted3DGeometry':geometry_3d,
 'unused3DBlocks':[{'name':b.name,'3DFACEs':sum(e.dxftype()=='3DFACE' for e in b),'polyline3D':sum(e.dxftype()=='POLYLINE' and not e.is_2d_polyline for e in b)} for b in d.blocks if any(e.dxftype()=='3DFACE' for e in b)],
 'floorMetadata':{a.dxf.tag:a.dxf.text for e in d.modelspace().query('INSERT') if e.dxf.name=='PIANO_EDIFICIO' for a in e.attribs},
 'layerExtents':layer_z,'roomCount':len(rooms),'roomLabelCount':len(labels),'holeCount':len(holes),
 'roomGrossAreaSumM2':sum(r['areaGrossM2'] for r in rooms),'roomNetAreaSumM2':sum(r['areaNetM2'] for r in rooms),
 'grossFloorPolygon':gross,'rooms':rooms,'holes':holes,'classroomLabels':classrooms,
 'caveats':[
 'DWG has not been decoded. Audit findings are for the converted DXF; cannot prove CloudConvert retained every DWG object.',
 'Architectural linework spans z=0 to z=0.14. These are planar drawing offsets, not storey-height walls. Room boundaries lie at z=0.',
 'Unused block definitions NETD and AR-12 contain 3DFACE geometry, apparently network/rack symbols. None occurs in the recursively expanded modelspace.',
 'Floor QUOTA_PIANO_(M)=-2.94 is a source elevation datum. It provides no wall, ceiling, door or window heights.',
 'Room outline/label relations are exact via INFO xdata. Hole parent assignment uses INFO room numeric id; geometric containment should still be checked.',
 'Floor boundary does not contain all rooms: rooms 032 and 033 occur above gross-floor outline. Do not silently clip them.',
 'Layer names suggest walls, thin walls, windows, doors, stairs, railing and furniture layout; these are 2D entities, not BIM solids.',
 'Only four visible labels supply classroom names. Other room function assignments require user verification.'
 ]}
(root/'source_audit.json').write_text(json.dumps(report,indent=2))
print(json.dumps({k:v for k,v in report.items() if k not in ['layerExtents','rooms','holes','grossFloorPolygon']},indent=2))
print('Room area range',min(r['areaNetM2'] for r in rooms),max(r['areaNetM2'] for r in rooms))
print('Rooms > 40m2',[(r['roomId'],round(r['areaNetM2'],2)) for r in rooms if r['areaNetM2']>40])
