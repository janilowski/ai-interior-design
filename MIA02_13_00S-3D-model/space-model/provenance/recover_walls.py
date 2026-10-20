from pathlib import Path
import json, math, collections
import ezdxf,numpy as np
from ezdxf import path
from shapely.geometry import Polygon,LineString,mapping,shape
from shapely.ops import unary_union,polygonize_full
from shapely import set_precision
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as Patch
import argparse
ap=argparse.ArgumentParser();ap.add_argument('source',type=Path);ap.add_argument('--out',type=Path,default=Path(__file__).parent)
args=ap.parse_args();D=ezdxf.readfile(args.source);m=D.modelspace();R=args.out;R.mkdir(parents=True,exist_ok=True)
rooms=[]
for e in m.query('LWPOLYLINE'):
 if e.dxf.layer=='SUPNETTAVANO':rooms.append(Polygon([(p.x,p.y) for p in path.make_path(e).flattening(.001)]).buffer(0))
ru=unary_union(rooms);features=[];diagnostics={};taken=Polygon()
def polygons(g):
 if g.is_empty:return []
 return [g] if g.geom_type=='Polygon' else [p for p in g.geoms if p.geom_type=='Polygon']
def gather(layers):
 out=[]
 for e in m:
  if e.dxf.layer not in layers or e.dxftype() not in ['LINE','LWPOLYLINE','ARC']:continue
  ps=[(p.x,p.y) for p in path.make_path(e).flattening(.001)]
  if len(ps)>1:out.append({'handle':e.dxf.handle,'layer':e.dxf.layer,'geom':set_precision(LineString(ps),.0001)})
 return out
wall_src=gather(['MURI','MURI_SOTTILI']);low_src=gather(['MURI_VISTA']);panel_src=gather(['M_PANNELLI'])
for category,src,min_width,max_width,requires_low in [('wall',wall_src,.004,.85,False),('sill',wall_src+low_src,.004,.85,True),('partition',panel_src,.004,.05,False)]:
 polys,cuts,dangles,invalid=polygonize_full(unary_union([e['geom'] for e in src]))
 accepted=[p for p in polys.geoms if p.area>.00002 and p.intersection(ru).area/p.area<.1]
 base=taken;closed_area=0;closed_count=0;count=0;pair_area=0
 for i,orig in enumerate(accepted):
  for p in polygons(orig.difference(base)):
   if p.area<.00002:continue
   hs=[x for x in src if x['geom'].intersection(orig.boundary.buffer(.001)).length>.005]
   if requires_low and not any(x['layer']=='MURI_VISTA' for x in hs):continue
   features.append({'type':'Feature','id':f'{category}-closed-{closed_count:03}','geometry':mapping(p),'properties':{'category':category,'method':'polygonized_source_faces','confidence':'high_plan_footprint','sourceHandles':sorted({x['handle'] for x in hs}),'sourceLayers':sorted({x['layer'] for x in hs}),'areaM2':p.area}})
   closed_count+=1;closed_area+=p.area
   base=unary_union([base,p])
 segs=[]
 for e in src:
  ps=list(e['geom'].coords)
  for k,(pa,pb) in enumerate(zip(ps,ps[1:])):
   pa=np.array(pa);pb=np.array(pb);delta=pb-pa;length=np.linalg.norm(delta)
   if length>=.008:segs.append({**e,'a':pa,'b':pb,'u':delta/length,'length':length,'seg':k})
 pair_candidates=[]
 for i,s in enumerate(segs):
  for t in segs[i+1:]:
   if requires_low and not (s['layer']=='MURI_VISTA' or t['layer']=='MURI_VISTA'):continue
   dot=float(np.dot(s['u'],t['u']))
   if abs(dot)<.99985:continue
   n=np.array([-s['u'][1],s['u'][0]])
   ds=[float(np.dot(t[k]-s['a'],n)) for k in ['a','b']]
   if ds[0]*ds[1]<=0 or abs(ds[0]-ds[1])>.015:continue
   width=sum(ds)/2
   if not min_width<abs(width)<max_width:continue
   x1,x2=sorted(float(np.dot(t[k]-s['a'],s['u'])) for k in ['a','b'])
   lo=max(0,x1);hi=min(s['length'],x2);length=hi-lo
   if length<max(.05,abs(width)*2):continue
   p=Polygon([s['a']+s['u']*lo,s['a']+s['u']*hi,s['a']+s['u']*hi+n*width,s['a']+s['u']*lo+n*width])
   if not p.is_valid or p.area<.00002:continue
   overlap=p.intersection(ru).area/p.area
   if overlap>.15:continue
   pair_candidates.append({'p':p,'s':s,'t':t,'width':abs(width),'length':length,'overlap':overlap})
 pair_candidates.sort(key=lambda c:(c['width'],-c['length']))
 for c in pair_candidates:
  for p in polygons(c['p'].difference(base)):
   if p.area<.00002:continue
   features.append({'type':'Feature','id':f'{category}-pair-{count:03}','geometry':mapping(p),'properties':{'category':category,'method':'paired_parallel_source_edges','confidence':'medium_plan_footprint','sourceHandles':sorted({c['s']['handle'],c['t']['handle']}),'sourceLayers':sorted({c['s']['layer'],c['t']['layer']}),'sourceFaceSpacingM':c['width'],'areaM2':p.area,'roomOverlapFraction':c['overlap']}});count+=1;pair_area+=p.area
  base=unary_union([base,c['p']])
 taken=base
 diagnostics[category]={'closedFaces':closed_count,'closedAreaM2':closed_area,'recoveredPieces':count,'recoveredAreaM2':pair_area,'danglesLengthM':dangles.length,'cutsLengthM':cuts.length,'sourceSegments':len(segs),'pairCandidates':len(pair_candidates)}
 print(category,diagnostics[category],flush=True)
collection={'type':'FeatureCollection','name':'CAD-derived wall footprints','units':'metres','coordinateSystem':'original DXF XY; elevation not encoded','notes':['All heights remain assumed elsewhere.','Closed source faces are high-confidence plan footprints; paired source edges are medium-confidence repairs.','sill category is geometry requiring MURI_VISTA; likely low/window-sill walls, verify.','partition category uses M_PANNELLI, including 8mm cubicle panels.','Each category excludes prior category footprints; no duplicate overlapping footprint area.','Door gaps are preserved by actual source edge coverage and an overlap-to-width test; openings require visual validation.'],'features':features}
(R/'wall_footprints.geojson').write_text(json.dumps(collection,indent=2));(R/'diagnostics.json').write_text(json.dumps(diagnostics,indent=2))
fig,axs=plt.subplots(1,3,figsize=(24,10))
for ax in axs:
 for p in rooms:ax.add_patch(Patch(p.exterior.coords,facecolor='#e2e8ef',edgecolor='none'))
 for f in features:
  p=shape(f['geometry']);pr=f['properties'];color=('#354b60' if pr['method']=='polygonized_source_faces' else '#e76f51') if pr['category']=='wall' else '#e9b44c' if pr['category']=='sill' else '#43aa8b'
  ax.add_patch(Patch(p.exterior.coords,facecolor=color,edgecolor='black',lw=.15))
 ax.set_aspect('equal');ax.set_xlim(0,66);ax.set_ylim(3,60)
axs[0].set_title('Full walls: navy/source faces, orange/edge-pair repairs; yellow/sill; green/panels')
axs[1].set_xlim(39,46);axs[1].set_ylim(18,23);axs[1].set_title('Room 009/010 wall recovery')
axs[2].set_xlim(10,22);axs[2].set_ylim(34,40);axs[2].set_title('Cubicle panels (green, source 8mm)')
fig.tight_layout();fig.savefig(R/'recovery.png',dpi=140)
