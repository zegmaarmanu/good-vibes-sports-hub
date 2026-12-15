#!/usr/bin/env python3
"""
Own copy of the cycling (rcn) and walking (rwn) node networks (knooppunten) from
OpenStreetMap extracts, sent to sport.zegmaarmanu.be:

- the junctions (knooppunten), table network_nodes;
- the official links between them (each "08-31" route relation and its ways), turned into
  a graph of segments between junctions and crossings, table network_links. The planner
  routes over these, so a route follows the signposted network.

    import-nodes.py --pbf belgium.osm.pbf --pbf netherlands.osm.pbf --tv \
        --url https://sport.zegmaarmanu.be --token-file ~/claude-code/.secrets/sports-hub/nodes-token.txt

Needs pyosmium (pip install osmium). Downloads: https://download.geofabrik.de/europe/
With --out the data is also written as JSON, without --url nothing is sent.
--tv merges the official networks of Flanders (Toerisme Vlaanderen, open data), see tv_nodes.py.
OpenStreetMap data, (c) OpenStreetMap contributors, ODbL.
"""
import argparse
import json
import math
import re
import sys
import time
import urllib.request

import osmium

NETS = ('rcn', 'rwn')
ROUTES = {'rcn': {'bicycle'}, 'rwn': {'foot', 'hiking', 'walking'}}
# City node networks (e.g. Stadsregionaal Fietsnetwerk Gent, network=lcn) are signposted
# junction networks too and join the regional ones at shared junctions.
LOCAL = {'lcn': 'rcn', 'lwn': 'rwn'}
LINK_REF = re.compile(r'^\s*\w{1,4}\s*-\s*\w{1,4}\s*$')
ATTACH_M = 80          # a junction off the mapped ways is joined to the nearest crossing within this
SIMPLIFY_M = 3         # line simplification tolerance
CHUNK = 20000          # links per upload request


# Surface of a way: 'p' paved, 'u' unpaved, '' unknown. The surface tag first; without it the
# track grade, then the kind of way (roads and cycleways are almost always paved here).
PAVED = {'paved', 'asphalt', 'concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones', 'sett',
         'cobblestone', 'unhewn_cobblestone', 'metal', 'wood', 'chipseal', 'bricks', 'brick'}
UNPAVED = {'unpaved', 'compacted', 'fine_gravel', 'gravel', 'pebblestone', 'rock', 'dirt', 'earth', 'ground',
           'grass', 'grass_paver', 'mud', 'sand', 'woodchips', 'soil', 'shells'}
PAVED_HW = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential',
            'living_street', 'service', 'cycleway', 'pedestrian', 'road'}
UNPAVED_HW = {'track', 'path', 'bridleway'}


def surface_class(tags):
    sf = (tags.get('surface') or '').split(';')[0].strip()
    if sf in PAVED:
        return 'p'
    if sf in UNPAVED:
        return 'u'
    tt = tags.get('tracktype')
    if tt:
        return 'p' if tt == 'grade1' else 'u'
    hw = tags.get('highway')
    return 'p' if hw in PAVED_HW else 'u' if hw in UNPAVED_HW else ''


def log(*a):
    print(*a, file=sys.stderr, flush=True)


class Relations(osmium.SimpleHandler):
    """Pass 1: the link relations of both networks -> way ids per network."""
    def __init__(self, ways):
        super().__init__()
        self.ways = ways          # way id -> set of nets
        self.count = {n: 0 for n in NETS}

    def relation(self, r):
        t = r.tags
        net = t.get('network')
        if net in LOCAL and t.get('network:type') == 'node_network':
            net = LOCAL[net]
        if t.get('type') != 'route' or net not in NETS or t.get('route') not in ROUTES[net]:
            return
        if t.get('network:type') != 'node_network' and not LINK_REF.match(t.get('ref', '')):
            return
        self.count[net] += 1
        for m in r.members:
            if m.type == 'w':
                self.ways.setdefault(m.ref, set()).add(net)


class Ways(osmium.SimpleHandler):
    """Pass 2: the node ids of those ways, and their surface."""
    def __init__(self, ways, wnodes, wsurf):
        super().__init__()
        self.ways, self.wnodes, self.wsurf = ways, wnodes, wsurf

    def way(self, w):
        if w.id in self.ways and w.id not in self.wnodes:
            self.wnodes[w.id] = [n.ref for n in w.nodes]
            self.wsurf[w.id] = surface_class(w.tags)


class Nodes(osmium.SimpleHandler):
    """Pass 3: coordinates of the way nodes, and the junctions."""
    def __init__(self, needed, coords, junctions):
        super().__init__()
        self.needed, self.coords, self.junctions = needed, coords, junctions

    def node(self, n):
        if not n.location.valid():
            return
        lat, lon = round(n.location.lat, 7), round(n.location.lon, 7)
        if n.id in self.needed:
            self.coords[n.id] = (lat, lon)
        for net, local in (('rcn', 'lcn'), ('rwn', 'lwn')):
            ref = n.tags.get(f'{net}_ref') or n.tags.get(f'{local}_ref')
            if ref and ref.strip():
                self.junctions[net][n.id] = [n.id, ref.strip()[:8], lat, lon]


def dist(a, b):
    k = math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * k)


def simplify(pts, tol=SIMPLIFY_M):
    """Douglas-Peucker in metres; keeps the end points."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    k = math.cos(math.radians(pts[0][0]))
    xy = [(p[1] * 111320 * k, p[0] * 111320) for p in pts]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = xy[i], xy[j]
        dx, dy = x2 - x1, y2 - y1
        L = math.hypot(dx, dy) or 1e-9
        best, bi = -1, -1
        for m in range(i + 1, j):
            d = abs(dy * (xy[m][0] - x1) - dx * (xy[m][1] - y1)) / L
            if d > best:
                best, bi = d, m
        if best > tol:
            keep[bi] = True
            stack += [(i, bi), (bi, j)]
    return [p for p, kk in zip(pts, keep) if kk]


def encode(pts):
    """Google encoded polyline, precision 1e5."""
    out, plat, plon = [], 0, 0
    for lat, lon in pts:
        ilat, ilon = round(lat * 1e5), round(lon * 1e5)
        for v in (ilat - plat, ilon - plon):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1f)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plon = ilat, ilon
    return ''.join(out)


def build_links(net, ways, wnodes, coords, junctions, wsurf):
    """Graph of one network: segments between junctions, crossings and dead ends.
    Each link: [a, b, length_m, s, w, n, e, polyline, paved_m, unpaved_m]."""
    lines = []
    lsurf = []
    for wid, nets in ways.items():
        if net in nets and wid in wnodes:
            ns = [n for n in wnodes[wid] if n in coords]
            if len(ns) >= 2:
                lines.append(ns)
                lsurf.append(wsurf.get(wid, ''))
    use = {}
    for ns in lines:
        for i, n in enumerate(ns):
            use[n] = use.get(n, 0) + (1 if i in (0, len(ns) - 1) else 2)
    junc = junctions[net]
    # Split every way at nodes shared with other ways and at junctions.
    segs = []
    ssurf = {}                 # id(segment) -> surface class of its way
    for ns, sc in zip(lines, lsurf):
        start = 0
        for i in range(1, len(ns)):
            if i == len(ns) - 1 or use[ns[i]] > 2 or ns[i] in junc:
                if ns[start] != ns[i] or i - start > 1:
                    seg = ns[start:i + 1]
                    segs.append(seg)
                    ssurf[id(seg)] = sc
                start = i
    adj = {}
    for s in segs:
        adj.setdefault(s[0], []).append(s)
        adj.setdefault(s[-1], []).append(s)
    # Junctions not on a mapped way: a short straight link to the nearest vertex.
    grid = {}
    for v in adj:
        la, lo = coords[v]
        grid.setdefault((int(la * 500), int(lo * 300)), []).append(v)
    attached = 0
    for jid, (_, _, la, lo) in junc.items():
        if jid in adj:
            continue
        gx, gy = int(la * 500), int(lo * 300)
        best, bd = None, ATTACH_M
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for v in grid.get((gx + dx, gy + dy), ()):
                    d = dist((la, lo), coords[v])
                    if d < bd:
                        best, bd = v, d
        if best is not None:
            coords[jid] = (la, lo)
            s = [jid, best]
            segs.append(s)
            adj.setdefault(jid, []).append(s)
            adj[best].append(s)
            attached += 1
    # Merge chains through plain vertices (two segments, no junction) into one link.
    keep = {v for v, ss in adj.items() if len(ss) != 2 or v in junc}
    done = set()
    links = []
    for v in keep:
        for s in adj[v]:
            if id(s) in done:
                continue
            chain = list(s) if s[0] == v else list(reversed(s))
            done.add(id(s))
            parts = [s]
            cur, ok = s, True
            while chain[-1] not in keep:
                nxt = [t for t in adj[chain[-1]] if t is not cur]
                if not nxt or id(nxt[0]) in done:
                    ok = False
                    break
                cur = nxt[0]
                done.add(id(cur))
                parts.append(cur)
                chain += (cur[1:] if cur[0] == chain[-1] else list(reversed(cur))[1:])
            if not ok:
                continue
            pts = [coords[n] for n in chain]
            length = sum(dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
            if length < 0.5:
                continue
            surf = {'p': 0.0, 'u': 0.0, '': 0.0}
            for part in parts:
                pp = [coords[n] for n in part]
                surf[ssurf.get(id(part), '')] += sum(dist(pp[i], pp[i + 1]) for i in range(len(pp) - 1))
            pts = simplify(pts)
            lats, lons = [p[0] for p in pts], [p[1] for p in pts]
            links.append([chain[0], chain[-1], round(length, 1), min(lats), min(lons), max(lats), max(lons), encode(pts),
                          round(surf['p'], 1), round(surf['u'], 1)])
    log(f'{net}: {len(lines)} ways -> {len(links)} links, {attached} junctions attached')
    return links


def post(url, token, path, payload):
    body = json.dumps(payload).encode()
    for attempt in range(4):
        try:
            req = urllib.request.Request(url.rstrip('/') + path, data=body, method='POST', headers={
                'authorization': f'Bearer {token}', 'content-type': 'application/json',
                'user-agent': 'GoodVibesSportsHUB/1.0 (import-nodes)'})
            with urllib.request.urlopen(req, timeout=600) as r:
                return r.status, r.read().decode()[:200]
        except Exception as e:  # retry network hiccups
            if attempt == 3:
                raise
            log(f'{path}: {e}, retrying')
            time.sleep(5 * (attempt + 1))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pbf', action='append', required=True)
    ap.add_argument('--url')
    ap.add_argument('--token-file')
    ap.add_argument('--out')
    ap.add_argument('--no-links', action='store_true', help='only the junctions')
    ap.add_argument('--tv', action='store_true', help='merge the official Flemish networks of Toerisme Vlaanderen')
    a = ap.parse_args()

    ways, wnodes, coords, wsurf = {}, {}, {}, {}
    junctions = {n: {} for n in NETS}
    if not a.no_links:
        for f in a.pbf:
            h = Relations(ways)
            h.apply_file(f)
            log(f'{f}: link relations {h.count}')
        for f in a.pbf:
            Ways(ways, wnodes, wsurf).apply_file(f)
        log(f'ways {len(wnodes)}')
    needed = {n for ns in wnodes.values() for n in ns}
    for f in a.pbf:
        Nodes(needed, coords, junctions).apply_file(f)
        log(f'{f}: rcn {len(junctions["rcn"])}, rwn {len(junctions["rwn"])}')
    links = {} if a.no_links else {net: build_links(net, ways, wnodes, coords, junctions, wsurf) for net in NETS}
    if a.tv:
        import tv_nodes
        for net in NETS:
            tv_n, tv_s = tv_nodes.fetch(net)
            tv_nodes.merge(net, junctions[net], links.setdefault(net, []), tv_n, [] if a.no_links else tv_s, simplify, encode)
        if a.no_links:
            links = {}

    if a.out:
        with open(a.out, 'w') as fh:
            json.dump({'nodes': {k: list(v.values()) for k, v in junctions.items()}, 'links': links}, fh)

    if a.url:
        token = open(a.token_file).read().strip()
        for net, nodes in junctions.items():
            log(net, 'nodes', *post(a.url, token, '/api/nodes', {'net': net, 'nodes': list(nodes.values())}))
        for net, ls in links.items():
            gen = time.strftime('%Y%m%d%H%M%S')
            for i in range(0, len(ls), CHUNK):
                post(a.url, token, '/api/links', {'net': net, 'gen': gen, 'links': ls[i:i + CHUNK]})
            log(net, 'links', *post(a.url, token, '/api/links/commit', {'net': net, 'gen': gen, 'total': len(ls)}))


if __name__ == '__main__':
    main()
