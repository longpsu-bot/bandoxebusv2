"""Prepare public, compact map layers from local GIS snapshots. No network requests."""
import gzip
import json
import math
import sys
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image
import pyogrio as ogr
import shapely as sh
from pyproj import Transformer

WEB = Path(__file__).resolve().parents[1]
BASE = WEB.parent
OUT = BASE / 'outputs'
DATA = WEB / 'public' / 'data'
DEST = DATA / 'context'
DEST.mkdir(exist_ok=True)
MASTER = BASE.parent / 'Master' / 'Dia_gioi_va_dan_so_TPHCM.gpkg'
GRID = OUT / 'Cap_nhat_kho_MapLibre/20261220T141045_290949+0700/worldpop_tphcm_2026.tif'
POI = OUT / 'KB2_2030_POI_20261220/POI.gpkg'
LANDUSE = BASE / 'Data base package/vietnam.gpkg'
ROADS = OUT / 'Ra_soat_duong_20261218/Tong_hop/Ra_soat_duong.gpkg'
to_m = Transformer.from_crs(4326,32648,always_xy=True).transform
to_deg = Transformer.from_crs(32648,4326,always_xy=True).transform

def save(stem,data):
    blob=json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False)
    (DEST/(stem+'.json')).write_text(blob,encoding='utf8')

def geometry(g):
    return json.loads(sh.to_geojson(sh.set_precision(g,1e-6)))

def points():
    t = ogr.read_dataframe(POI,layer='poi',read_geometry=False,
        columns=['id','nhom','loai','ten','lon','lat','dia_ban','ma_xa','trang_thai','pham_vi','muc','quy_mo'])
    for key,mask in [('school',t.nhom=='Giáo dục'),('apartment',(t.loai=='Chung cư, nhà ở căn hộ') & (t.trang_thai=='Hiện hữu'))]:
        a=t[mask & (t.pham_vi=='Trong ranh')].sort_values('id')
        assert a.id.is_unique and a.lon.notna().all() and a.lat.notna().all()
        result=[]
        for p in a.itertuples():
            result.append([p.id,p.ten or p.loai,p.ma_xa,round(p.lon,6),round(p.lat,6),p.loai if key=='school' else ''])
        save(key,result)
        print(key,len(result),flush=True)

def population(city):
    # Original counts per pixel. Keep an explicit city mask and encode
    # increments of 0.02 people; outside the area is distinct from empty cells.
    f=Image.open(GRID)
    west,north=f.tag_v2[33922][3:5]
    step=f.tag_v2[33550][0]
    a=np.asarray(f)
    h,w=a.shape
    xs=west+(np.arange(w)+.5)*step
    ys=north-(np.arange(h)+.5)*step
    mask=np.zeros((h,w),dtype=bool)
    sh.prepare(city)
    for start in range(0,h,128):
        mask[start:start+128]=sh.contains_xy(city,xs[None,:],ys[start:start+128,None])
    values=np.where(mask & (a>0),a,0.)
    # Sentinel for places beyond the administrative boundary. A cell with
    # no populated raster value is retained separately for coverage reporting.
    units=50
    packed=np.where(mask,np.where(a>=0,np.rint(values*units),65534),65535).astype('<u2')
    assert values.max()*units<65534
    print('Population',round(float(values.sum())), 'mask',mask.sum(),'cells with values',(packed<65534).sum(),flush=True)
    meta=dict(west=west,north=north,step=step,w=w,h=h,units=units,images=[])
    (DEST/'population.bin').write_bytes(gzip.compress(packed.tobytes(),mtime=0))
    # Image corners in Web Mercator. Split the island district from
    # the mainland to skip blank water and avoid distorting latitude.
    palette=np.array([[0,0,0,0],[255,232,135,138],[252,182,72,155],[239,117,48,176],[190,53,44,194],[128,23,56,206]],dtype='uint8')
    km2=step*step*110.6*111.32*np.cos(np.deg2rad(ys))
    colors=np.digitize(values/km2[:,None],[.01,2000,8000,20000,40000])
    for i,(lo,hi) in enumerate([(0,2200),(2200,h)]):
        row,col=np.where(colors[lo:hi]>0)
        if not len(col): continue
        a0,a1=int(row.min())+lo,int(row.max())+1+lo
        b0,b1=int(col.min()),int(col.max())+1
        n,s=north-a0*step,north-a1*step
        low,high=np.arcsinh(np.tan(np.deg2rad([s,n])))
        lat=np.rad2deg(np.arctan(np.sinh(high-(np.arange(a1-a0)+.5)*(high-low)/(a1-a0))))
        pixels=colors[np.floor((north-lat)/step).astype(int),b0:b1]
        img=Image.fromarray(pixels.astype('uint8'),'P')
        img.putpalette(palette[:,:3].tobytes())
        key='population-'+str(i)+'.png'
        img.save(DEST/key,transparency=palette[:,3].tobytes(),bits=4,optimize=True)
        l,r=west+b0*step,west+b1*step
        meta['images'].append([key,[[l,n],[r,n],[r,s],[l,s]]])
    save('population',meta)

def residential(city):
    d=ogr.read_dataframe(LANDUSE,layer='gis_osm_landuse_a_free',columns=['osm_id','name'],bbox=tuple(city.bounds),where="fclass='residential'")
    a=sh.make_valid(np.asarray(d.geometry))
    sh.prepare(city)
    ids=np.flatnonzero(sh.intersects(city,a))
    clipped=sh.intersection(a[ids],city)
    result=[]
    for i,g in zip(ids,clipped):
        parts=[p for p in sh.get_parts(g) if p.geom_type=='Polygon' and p.area>1.e-9]
        if not parts:continue
        geo=sh.simplify(sh.union_all(parts),.000018,preserve_topology=True)
        result.append(dict(type='Feature',geometry=geometry(geo),properties=dict(id=str(d.osm_id.iloc[i]),n=str(d.name.iloc[i] or '').strip())))
    print('Residential',len(result),'named',sum(bool(p['properties']['n']) for p in result),flush=True)
    save('residential',dict(type='FeatureCollection',features=result))

def streets(wards):
    """Index named drivable streets and estimate the parts used by bus variants."""
    import pandas as pd
    network=json.loads((DATA/'network.json').read_bytes())
    df=ogr.read_dataframe(ROADS,layer='Duong_ra_soat',columns=['name','highway'],
        where="name IS NOT NULL AND highway NOT IN ('construction','cycleway','footway','path','pedestrian','proposal','proposed','steps','track','rest_area')")
    def title(name):
        return re.sub(r'(?i)^đường\s+', '', ' '.join(unicodedata.normalize('NFC',name).split()))
    df['title'] = df.name.map(title)
    df=df[(df.title.str.len()>0) & ~df.title.str.match(r'(?i)^(unnamed|no name|chưa đặt tên|không tên)$')].reset_index(drop=True)
    lines=np.asarray(df.to_crs(32648).geometry)
    words=pd.factorize(df.title.str.casefold())[0]
    # Spatially separate homonyms. Join fragments on either side of a junction.
    roots=list(range(len(lines)))
    def root(i):
        while roots[i]!=i:
            roots[i]=roots[roots[i]]
            i=roots[i]
        return i
    a,b=sh.STRtree(lines).query(lines,predicate='dwithin',distance=45.)
    ids=np.flatnonzero((a<b)&(words[a]==words[b]))
    for u,v in zip(a[ids],b[ids]):
        x,y=root(int(u)),root(int(v))
        roots[max(x,y)]=min(x,y)
    which,first=pd.factorize(np.asarray([root(i) for i in range(len(lines))]))
    order=np.argsort(which,kind='stable')
    merged=sh.line_merge(sh.multilinestrings(lines[order],indices=which[order]))
    sizes=sh.length(merged)
    print('street groups',len(merged),flush=True)
    # A route perpendicular to a street is not a route on the street.
    # Attribute each sample to at most one aligned named road.
    coords,indices=sh.get_coordinates(lines,return_index=True)
    ix=np.flatnonzero((indices[1:]==indices[:-1])&(np.linalg.norm(np.diff(coords,axis=0),axis=1)>.1))
    starts,ends=coords[ix],coords[ix+1]
    unit=(ends-starts)/np.linalg.norm(ends-starts,axis=1)[:,None]
    segments=sh.linestrings(np.stack([starts,ends],axis=1))
    tree=sh.STRtree(segments)
    keys=which[indices[ix]]
    km=defaultdict(lambda:defaultdict(float))
    for r in network['routes']:
        if r['code'] in ('MRT1','SWB1'): continue
        paths=[]
        for v in r['variants']:
            coords=v['coords']
            for part in v.get('sections') or [coords]:
                if len(part)>=2:paths.append(sh.LineString([coords[p] if isinstance(p,int) else p for p in part]))
        if not paths:continue
        pts,idx=sh.get_coordinates(sh.segmentize(sh.transform(np.array(paths),to_m,interleaved=False),15.),return_index=True)
        vectors=np.diff(pts,axis=0)
        length=np.linalg.norm(vectors,axis=1)
        keep=np.flatnonzero((length>0.1)&(idx[1:]==idx[:-1]))
        middle=sh.points((pts[keep]+pts[keep+1])/2.)
        direction=vectors[keep]/length[keep,None]
        i,j=tree.query(middle,predicate='dwithin',distance=20.)
        cosine=abs(np.sum(direction[i]*unit[j],axis=1))
        dist=sh.distance(middle[i],segments[j])
        order=np.lexsort((dist+30*(1.-cosine),i))
        order=order[cosine[order]>.922]
        used=np.unique(i[order],return_index=True)[1]
        match=order[used]
        total=np.bincount(keys[j[match]],weights=length[keep[i[match]]],minlength=len(merged))
        for k in np.flatnonzero(total>=np.minimum(45.,np.maximum(18.,.55*sizes))):
            km[k][r['code']]=round(total[k]/1000,3)
    stops,tickets=network['stops'],network['tickets']
    def nearby(rows):
        pts=sh.transform(sh.points([s['xy'] for s in rows]),to_m,interleaved=False)
        return sh.STRtree(pts).query(merged,predicate='dwithin',distance=25.)
    st=defaultdict(list)
    ti=defaultdict(list)
    for i,j in zip(*nearby(stops)):
        if i in km and set(stops[j]['routes']).intersection(km[i]):
            st[i].append(stops[j]['id'])
    for i,j in zip(*nearby(tickets)):
        ti[i].append(int(j))
    ward_id=sh.STRtree(np.asarray(wards.geometry)).nearest(sh.line_interpolate_point(merged,.5,normalized=True))
    wlabels=[str(x) for x in wards.ma_xa]
    raw=sh.transform(sh.simplify(merged,1.3),to_deg,interleaved=False)
    names=df.title.tolist()
    admin=wards.ten_xa.tolist()
    index=[]
    packs=[[] for _ in range(32)]
    for i,f in enumerate(first):
        label=names[f]
        district=int(ward_id[i])
        n=len(km.get(i,{}))
        row=[label,wlabels[district],round(sizes[i]),n,len(st[i])]
        index.append(row)
        geom=geometry(raw[i])
        assert geom['type'] in ('LineString','MultiLineString') and geom['coordinates']
        packs[i%32].append([geom,km.get(i,{}),sorted(st[i]),sorted(ti[i])])
        if label in ('Hoàng Diệu','Hoàng Diệu 2'):print(i,row,admin[district],flush=True)
    save('street-index',index)
    for i,pack in enumerate(packs): save('streets-'+str(i),pack)
    print('sections with routes',len(km),flush=True)

if __name__=='__main__':
    wards=ogr.read_dataframe(MASTER,layer='dia_gioi_dan_so_168',columns=['ma_xa','ten_xa','loai'])
    if 'roads' not in sys.argv:
        points()
        city=sh.make_valid(sh.union_all(sh.make_valid(np.asarray(wards.to_crs(4326).geometry))))
        population(city)
        residential(city)
    streets(wards.to_crs(32648))
