#!/usr/bin/env python3
"""
Own copy of places to stop on a ride (cafés, coffee, food, smokespots) from OpenStreetMap
extracts, sent to sport.zegmaarmanu.be (table pois). The planner shows them as map layers and can
route via them (docs/voorstel-cafes-tussenstops.md).

    import-pois.py --pbf belgium.osm.pbf --pbf netherlands.osm.pbf \
        --url https://sport.zegmaarmanu.be --token-file ~/claude-code/.secrets/sports-hub/nodes-token.txt

Needs pyosmium 4 (pip install osmium). Reads the same Geofabrik extracts as import-nodes.py.
A place drawn as a building (way) gets the middle of its outline.
Smokespots are places to rest with a view: somewhere to sit (bench, picnic table, shelter,
viewpoint) that scores well on its surroundings (water, nature, open fields, away from busy
roads and houses); see smokespots() below. --only smoke or --only places does one of the two. With --out the data is
also written as JSON, without --url nothing is sent.
OpenStreetMap data, (c) OpenStreetMap contributors, ODbL.
"""
import argparse
import collections
import json
import math
import sys
import time
import urllib.request

import osmium

# Category (map layer) -> OpenStreetMap amenity values. In Belgium a "café" is amenity=pub;
# amenity=cafe is a coffee bar or tearoom.
KINDS = {
    'cafe': {'pub', 'bar', 'biergarten'},
    'coffee': {'cafe'},
    'food': {'restaurant', 'fast_food', 'ice_cream'},
}
KIND_OF = {a: k for k, s in KINDS.items() for a in s}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def clip(v, n):
    v = (v or '').strip()
    return v[:n] if v else None


def record(o, kind, osm_id, lat, lon):
    t = o.tags
    cycling = t.get('pub') == 'cycling' or t.get('theme') == 'cycling' or t.get('bicycle') == 'designated' \
        or any(w in (t.get('name') or '').lower() for w in ('fietscafé', 'fietscafe', 'wielercafé', 'wielercafe'))
    # A café or coffee bar that also serves food (a food place needs no flag).
    cuisine = t.get('cuisine') or ''
    food = kind != 'food' and (t.get('food') == 'yes' or (cuisine and not cuisine.startswith('coffee')))
    return [osm_id, t.get('amenity'), clip(t.get('name'), 120) or '', round(lat, 6), round(lon, 6),
            clip(t.get('opening_hours'), 200), clip(t.get('brand'), 80), clip(t.get('cuisine'), 80),
            bool(cycling), bool(food)]


def read(path, out):
    """Two passes: the places themselves, then the coordinates of the outline of those drawn as a way."""
    ways = {}   # way id -> (kind, node ids, tags record without position)
    for o in osmium.FileProcessor(path, osmium.osm.NODE | osmium.osm.WAY).with_filter(osmium.filter.KeyFilter('amenity')):
        kind = KIND_OF.get(o.tags.get('amenity'))
        if not kind or o.tags.get('disused') or o.tags.get('abandoned'):
            continue
        if o.is_node():
            if o.location.valid():
                out[kind][f'n{o.id}'] = record(o, kind, f'n{o.id}', o.location.lat, o.location.lon)
        elif o.is_way():
            ways[o.id] = (kind, [n.ref for n in o.nodes], record(o, kind, f'w{o.id}', 0, 0))
    if not ways:
        return
    need = {n for _, ns, _ in ways.values() for n in ns}
    coords = {}
    for o in osmium.FileProcessor(path, osmium.osm.NODE).with_filter(osmium.filter.IdFilter(need)):
        if o.location.valid():
            coords[o.id] = (o.location.lat, o.location.lon)
    for wid, (kind, ns, rec) in ways.items():
        pts = [coords[n] for n in dict.fromkeys(ns) if n in coords]
        if not pts:
            continue
        rec[3] = round(sum(p[0] for p in pts) / len(pts), 6)
        rec[4] = round(sum(p[1] for p in pts) / len(pts), 6)
        out[kind][f'w{wid}'] = rec


# --- Smokespots ---------------------------------------------------------------------------
# Every distance is in metres on a flat sheet (good to about 1 % over Belgium and the
# Netherlands). The surroundings are kept per 200 m cell, and only near a candidate.

LAT0 = 51.3
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110540
CELL = 200
SMOKE_MIN = 5          # lowest score that is shown
SMOKE_APART = 500      # metres: only the best one within this distance
LINES = ('bigroad', 'road2', 'road3', 'quietway')


def xy(lat, lon):
    return lon * KX, lat * KY


def seg_dist(p, a, b):
    ax, ay = a; bx, by = b; px, py = p
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def inside(p, ring):
    x, y = p; c = False
    for i in range(len(ring)):
        x1, y1 = ring[i]; x2, y2 = ring[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


class Layer:
    """Lines and outlines of one kind near the candidates, to ask how far the nearest one is."""
    def __init__(self, near):
        self.near = near                       # cells worth keeping
        self.grid = collections.defaultdict(list)
        self.polys = []
        self.pgrid = collections.defaultdict(list)

    def add(self, pts, closed):
        for a, b in zip(pts, pts[1:]):
            x0, x1 = sorted((a[0], b[0])); y0, y1 = sorted((a[1], b[1]))
            for cx in range(int(x0 // CELL), int(x1 // CELL) + 1):
                for cy in range(int(y0 // CELL), int(y1 // CELL) + 1):
                    if (cx, cy) in self.near:
                        self.grid[(cx, cy)].append((a, b))
        if closed and len(pts) > 3:
            xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
            cx0, cx1 = int(min(xs) // CELL), int(max(xs) // CELL)
            cy0, cy1 = int(min(ys) // CELL), int(max(ys) // CELL)
            if (cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 250000:
                return                           # absurdly large outline: its edges still count
            cells = [(cx, cy) for cx in range(cx0, cx1 + 1) for cy in range(cy0, cy1 + 1) if (cx, cy) in self.near]
            if cells:
                i = len(self.polys); self.polys.append(pts)
                for c in cells:
                    self.pgrid[c].append(i)

    def dist(self, p, reach):
        """Metres to the nearest line, 0 inside an outline, None when further than reach."""
        c = (int(p[0] // CELL), int(p[1] // CELL))
        if any(inside(p, self.polys[i]) for i in self.pgrid.get(c, ())):
            return 0
        best = None; r = int(reach // CELL) + 1
        for cx in range(c[0] - r, c[0] + r + 1):
            for cy in range(c[1] - r, c[1] + r + 1):
                for a, b in self.grid.get((cx, cy), ()):
                    d = seg_dist(p, a, b)
                    if d <= reach and (best is None or d < best):
                        best = d
        return best


def surround_kind(t):
    if t.get('natural') == 'water' or t.get('waterway') in ('river', 'canal', 'stream'):
        return 'water'
    if t.get('landuse') == 'forest' or t.get('natural') in ('wood', 'heath', 'wetland') or t.get('leisure') == 'nature_reserve':
        return 'nature'
    if t.get('landuse') in ('meadow', 'farmland', 'orchard') or t.get('natural') == 'grassland':
        return 'open'
    if t.get('landuse') in ('residential', 'industrial', 'commercial', 'retail'):
        return 'built'
    h = t.get('highway')
    if h in ('motorway', 'trunk', 'primary'):
        return 'bigroad'
    if h == 'secondary':
        return 'road2'
    if h == 'tertiary':
        return 'road3'
    if h in ('cycleway', 'track', 'path'):
        return 'quietway'
    return None


def seat_kind(t):
    if t.get('access') in ('private', 'no', 'customers') or t.get('disused') or t.get('abandoned'):
        return None
    if t.get('tourism') == 'viewpoint' or (t.get('man_made') == 'tower' and t.get('tower:type') == 'observation'):
        return 'viewpoint'
    if t.get('leisure') == 'picnic_table' or t.get('tourism') == 'picnic_site':
        return 'picnic'
    if t.get('amenity') == 'shelter' and t.get('shelter_type') != 'public_transport':
        return 'shelter'
    if t.get('amenity') == 'bench':
        return 'bench'
    return None


def read_smoke(path, cands):
    """Candidates of one extract (with their surroundings scored): appends dicts to cands."""
    SEAT_KEYS = osmium.filter.KeyFilter('amenity', 'leisure', 'tourism', 'man_made')
    mine = []
    for o in osmium.FileProcessor(path, osmium.osm.NODE | osmium.osm.WAY).with_locations().with_filter(SEAT_KEYS):
        what = seat_kind(o.tags)
        if not what:
            continue
        if o.is_node():
            if not o.location.valid():
                continue
            lat, lon, oid = o.location.lat, o.location.lon, f'n{o.id}'
        else:
            pts = [(n.lat, n.lon) for n in o.nodes if n.location.valid()]
            if not pts:
                continue
            lat, lon, oid = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts), f'w{o.id}'
        mine.append({'id': oid, 'lat': lat, 'lon': lon, 'what': what, 'name': clip(o.tags.get('name'), 120) or '', 'p': xy(lat, lon)})
    log(path, 'seats', len(mine))

    # Seats within 35 m of each other are one spot (a table with two benches).
    cells = collections.defaultdict(list)
    for c in mine:
        cells[(int(c['p'][0] // 35), int(c['p'][1] // 35))].append(c)
    seen, groups = set(), []
    for c in mine:
        if id(c) in seen:
            continue
        cx, cy = int(c['p'][0] // 35), int(c['p'][1] // 35)
        group = [o for dx in (-1, 0, 1) for dy in (-1, 0, 1) for o in cells.get((cx + dx, cy + dy), ())
                 if id(o) not in seen and math.hypot(o['p'][0] - c['p'][0], o['p'][1] - c['p'][1]) <= 35]
        for o in group:
            seen.add(id(o))
        groups.append(group)

    near = set()
    for g in groups:
        cx, cy = int(g[0]['p'][0] // CELL), int(g[0]['p'][1] // CELL)
        for dx in range(-2, 3):
            for dy in range(-2, 3):
                near.add((cx + dx, cy + dy))
    layers = collections.defaultdict(lambda: Layer(near))
    AROUND = osmium.filter.KeyFilter('natural', 'waterway', 'landuse', 'leisure', 'highway')
    for o in osmium.FileProcessor(path, osmium.osm.NODE | osmium.osm.WAY).with_locations().with_filter(AROUND):
        k = surround_kind(o.tags) if o.is_way() else None
        if not k:
            continue
        pts = [xy(n.lat, n.lon) for n in o.nodes if n.location.valid()]
        if len(pts) > 1:
            layers[k].add(pts, closed=k not in LINES and not o.tags.get('waterway') and pts[0] == pts[-1])
    log(path, 'surroundings', {k: len(v.grid) for k, v in layers.items()})

    for group in groups:
        kinds = collections.Counter(o['what'] for o in group)
        best = next(o for w in ('viewpoint', 'picnic', 'shelter', 'bench') for o in group if o['what'] == w)
        p = best['p']
        score, why = 0.0, []

        def add(points, text):
            nonlocal score
            score += points
            if points > 0:
                why.append(text)
        if kinds['viewpoint']: add(4, 'uitkijkpunt')
        if kinds['picnic']: add(2, 'picknicktafel')
        if kinds['shelter']: add(1.5, 'schuilhut')
        if kinds['bench']: add(1, 'bank' if kinds['bench'] == 1 else f"{kinds['bench']} banken")
        d = layers['water'].dist(p, 120)
        if d is not None: add(2.5 if d <= 40 else 1.5, f'water op {max(round(d / 10) * 10, 10)} m')
        d = layers['nature'].dist(p, 100)
        if d is not None: add(1.5, 'in bos of natuur' if d == 0 else 'bos of natuur vlakbij')
        if layers['open'].dist(p, 60) is not None and layers['built'].dist(p, 150) is None: add(1.5, 'open zicht')
        if layers['quietway'].dist(p, 60) is not None: add(1, 'aan fietspad of veldweg')
        if layers['bigroad'].dist(p, 250) is not None: add(-3, '')
        if layers['road2'].dist(p, 100) is not None: add(-2, '')
        if layers['road3'].dist(p, 40) is not None: add(-1, '')
        if layers['built'].dist(p, 30) is not None: add(-2.5, '')
        if score >= SMOKE_MIN:
            cands.append({'id': best['id'], 'what': best['what'], 'name': next((o['name'] for o in group if o['name']), ''),
                          'lat': best['lat'], 'lon': best['lon'], 'p': p, 'score': score, 'why': ' · '.join(why)})


def smokespots(paths):
    """The records for kind "smoke": [id, what, name, lat, lon, why, score, None, top, False]."""
    cands = []
    for f in paths:
        read_smoke(f, cands)
    cands.sort(key=lambda s: (-s['score'], s['id']))
    kept, taken, ids = [], collections.defaultdict(list), set()
    for s in cands:
        c = (int(s['p'][0] // SMOKE_APART), int(s['p'][1] // SMOKE_APART))
        if s['id'] in ids or any(math.hypot(o['p'][0] - s['p'][0], o['p'][1] - s['p'][1]) < SMOKE_APART
                                 for dx in (-1, 0, 1) for dy in (-1, 0, 1) for o in taken.get((c[0] + dx, c[1] + dy), ())):
            continue
        taken[c].append(s); ids.add(s['id']); kept.append(s)
    log('smokespots', len(cands), 'scored', SMOKE_MIN, 'or more,', len(kept), 'kept')
    # The table has no columns of its own for these: the reasons go in "hours", the score in "brand".
    return [[s['id'], s['what'], s['name'], round(s['lat'], 6), round(s['lon'], 6), clip(s['why'], 200),
             f"{s['score']:g}", None, s['score'] >= 8, False] for s in kept]


def post(url, token, path, payload):
    body = json.dumps(payload).encode()
    for attempt in range(4):
        try:
            req = urllib.request.Request(url.rstrip('/') + path, data=body, method='POST', headers={
                'authorization': f'Bearer {token}', 'content-type': 'application/json',
                'user-agent': 'GoodVibesSportsHUB/1.0 (import-pois)'})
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
    ap.add_argument('--only', choices=['places', 'smoke'])
    a = ap.parse_args()

    out = {k: {} for k in KINDS} if a.only != 'smoke' else {}
    for f in a.pbf if a.only != 'smoke' else []:
        read(f, out)
        log(f, {k: len(v) for k, v in out.items()})
    if a.only != 'places':
        out['smoke'] = {r[0]: r for r in smokespots(a.pbf)}

    if a.out:
        with open(a.out, 'w') as fh:
            json.dump({k: list(v.values()) for k, v in out.items()}, fh)

    if a.url:
        token = open(a.token_file).read().strip()
        for kind, places in out.items():
            log(kind, *post(a.url, token, '/api/pois', {'kind': kind, 'pois': list(places.values())}))


if __name__ == '__main__':
    main()
