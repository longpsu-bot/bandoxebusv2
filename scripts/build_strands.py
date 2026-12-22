"""Build a display-only graph from the existing snapshot. Requires NumPy and Shapely 2."""
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
import numpy as np
import shapely as sh
from centerlines import align_routes

DATA = Path(__file__).resolve().parents[1]/'public'/'data'
X, Y = 109300, 110600
SNAP = 4.0


def main():
    routes = json.loads((DATA/'network.json').read_bytes())['routes']
    align_routes(DATA, routes)
    original = {}
    nodes = []
    grid = defaultdict(list)

    def node(c, bus):
        p = (c[0], c[1], bus)
        if p in original:
            return original[p]
        x,y = c[0]*X,c[1]*Y
        i,j = math.floor(x/SNAP), math.floor(y/SNAP)
        best, best_d = None, SNAP**2
        if bus:
            for m in range(i-1,i+2):
                for n in range(j-1,j+2):
                    for k in grid.get((m,n),()):
                        a,b = nodes[k]
                        d = (x-a)**2+(y-b)**2
                        if d<best_d:
                            best,best_d = k,d
        if best is None:
            best = len(nodes)
            nodes.append((x,y))
            if bus:
                grid[i,j].append(best)
        original[p] = best
        return best

    paths = []
    for idx,r in enumerate(routes):
        bus = r['code'] not in ('MRT1','SWB1')
        for variant in r['variants']:
            ids = []
            for c in variant['coords']:
                k = node(c,bus)
                if not ids or ids[-1]!=k:
                    ids.append(k)
            assert len(ids)>1
            paths.append((idx,ids,bus))

    # Split parallel traces at matching vertices even if the two surveys sampled
    # different points. Perpendicular crossing traffic must not create shared runs.
    edges = sorted({(min(a,b),max(a,b)) for _,ids,bus in paths if bus for a,b in zip(ids,ids[1:])})
    coords = np.asarray(nodes)
    unit = {}
    directions = defaultdict(list)
    for a,b in edges:
        x,y = nodes[a]; u,v = nodes[b]
        d = math.hypot(u-x,v-y)
        unit[a,b] = ((u-x)/d,(v-y)/d,d)
        directions[a].append(unit[a,b])
        directions[b].append(unit[a,b])
    indexes, points = sh.STRtree(sh.points(coords)).query(
        sh.linestrings(coords[np.array(edges)]),predicate='dwithin',distance=SNAP)
    splits = defaultdict(list)
    for index,k in zip(indexes.tolist(), points.tolist()):
        a,b = edges[index]
        if k==a or k==b:
            continue
        dx,dy,length = unit[a,b]
        x,y=nodes[k]
        t = (x-nodes[a][0])*dx + (y-nodes[a][1])*dy
        if t<2 or t>length-2:
            continue
        if any(abs(u*dx+v*dy)>.974 for u,v,_ in directions[k]):
            splits[a,b].append((t,k))
    for pair,s in splits.items():
        splits[pair]=[k for _,k in sorted(s)]

    def key(a,b):
        return (a,b) if a<b else (b,a)

    members = defaultdict(set)
    paths2 = []
    for idx,ids,bus in paths:
        new = [ids[0]]
        for a,b in zip(ids,ids[1:]):
            extra = splits.get(key(a,b))
            if extra and bus:
                new.extend(extra if a<b else reversed(extra))
            new.append(b)
        if bus:
            # Stop access stubs run to the kerb and straight back, often
            # reversing the order of an entire bundle for just a few metres.
            # Remove only short retracings from the display graph.
            clean = []
            for k in new:
                if len(clean)>1 and clean[-2]==k and math.dist(nodes[k],nodes[clean[-1]])<35:
                    clean.pop()
                elif not clean or clean[-1]!=k:
                    clean.append(k)
            if len(clean)>1:
                new=clean
        for a,b in zip(new,new[1:]):
            members[key(a,b)].add(idx)
        paths2.append((idx,new))
    # Orient successive pieces consistently. The same line seen in reverse gets
    # the opposite signed rank, so both directions occupy a single coloured lane.
    joins = Counter()
    for idx,ids in paths2:
        for a,b,c in zip(ids,ids[1:],ids[2:]):
            first,second=key(a,b),key(b,c)
            if first==second or min(len(members[first]),len(members[second]))<2:
                continue
            relative = 1 if (a<b)==(b<c) else -1
            joins[(min(first,second),max(first,second),relative)] += 1
    parent = {}
    def find(k):
        if k not in parent:
            return k,1
        p,n=parent[k]
        r,m=find(p)
        parent[k]=(r,n*m)
        return parent[k]
    sizes = Counter()
    for (a,b,sign),_ in joins.most_common():
        p,u=find(a);q,v=find(b)
        if p==q:
            continue
        if sizes[p]>sizes[q]:
            p,q=q,p
        parent[p]=(q,sign*u*v)
        sizes[q]+=sizes[p]+1
    # On a straight street, move turning services toward the side of
    # their exit. Keep the same order across consecutive intersections.
    straight = {}
    def trunk(k):
        if k not in straight:
            return k
        root = k
        while root in straight:
            root = straight[root]
        while k in straight:
            next_key=straight[k]
            straight[k]=root
            k=next_key
        return root

    turns = []
    for idx,ids in paths2:
        for a,b,c in zip(ids,ids[1:],ids[2:]):
            first,second=key(a,b),key(b,c)
            if first==second or max(len(members[first]),len(members[second]))<2:
                continue
            ax,ay=nodes[a]; bx,by=nodes[b]; cx,cy=nodes[c]
            size=math.hypot(bx-ax,by-ay)*math.hypot(cx-bx,cy-by)
            if not size:
                continue
            cosine=((bx-ax)*(cx-bx)+(by-ay)*(cy-by))/size
            u=find(first)[1]*(1 if a<b else -1)
            v=find(second)[1]*(1 if b<c else -1)
            if cosine>.9 and u==v and len(members[first]&members[second])>=2:
                p,q=trunk(first),trunk(second)
                if p!=q:
                    straight[p]=q
            elif -.55<cosine<.78:
                # Map coordinates use a downward y axis.
                side=1 if ((bx-ax)*(cy-by)-(by-ay)*(cx-bx))<0 else -1
                turns.append((first,idx,side*u))
                turns.append((second,idx,side*v))
    priority=Counter()
    for k,idx,side in turns:
        priority[trunk(k),idx]+=side

    groups = {}
    histogram = Counter()
    edge_group = {}
    for k,codes in members.items():
        size=len(codes)
        histogram[size]+=math.dist(nodes[k[0]],nodes[k[1]])
        if size<2:
            continue
        section=trunk(k)
        group=tuple(sorted(codes,key=lambda idx:(priority[section,idx],idx)))
        gid=groups.setdefault(group,len(groups)+1)
        edge_group[k]=gid*find(k)[1]
    packed=[]
    for idx,ids in paths2:
        seq=[ids[0]]
        for a,b in zip(ids,ids[1:]):
            gid=edge_group.get(key(a,b),0)
            seq.extend([gid if a<b else -gid,b])
        packed.append([idx,seq])

    graph=dict(routes=[[r['code'],r['color']] for r in routes],
        nodes=[[round(x/X*1e6),round(y/Y*1e6)] for x,y in nodes],
        groups=list(groups), paths=packed)
    assert len(graph['routes'])==181 and len(packed)==340
    assert all(0<=idx<len(routes) for group in groups for idx in group)
    for idx,seq in packed:
        for g in seq[1::2]:
            assert not g or idx in graph['groups'][abs(g)-1]
    print('nodes',len(nodes),'groups',len(groups),'max lanes',max(histogram),
        'shared km',round(sum(v for k,v in histogram.items() if k>=2)/1000,1))
    print('km by number of codes',sorted((k,round(v/1000,2)) for k,v in histogram.items()))
    out=DATA/'strands.json'
    out.write_text(json.dumps(graph,separators=(',',':')),encoding='utf-8')
    print('bytes',out.stat().st_size)


if __name__=='__main__':
    main()
