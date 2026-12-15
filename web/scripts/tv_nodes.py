"""
Official junction networks of Flanders from Toerisme Vlaanderen (open data, no restrictions):
the numbered junctions (knooppunten) and the segments between them (trajecten), walking and
cycling, from their WFS at geodata.toerismevlaanderen.be. Refreshed weekly at the source.

Merged into the OpenStreetMap copy by import-nodes.py --tv:
- an OSM junction with the same number within MERGE_M of an official one becomes that official
  junction (its OSM links are joined to it);
- every official junction and segment is added. A segment that OSM already has between the same
  two junctions (about as long) is left out: the OSM one knows its surface.
Official ids are negative (-geoid), so they never clash with OpenStreetMap ids.
Virtual networks (on the map and in apps, without signs in the field) are included.
"""
import json
import math
import sys
import time
import urllib.parse
import urllib.request

WFS = 'https://geodata.toerismevlaanderen.be/geoserver/wfs'
LAYERS = {'rwn': (['routes:knoop_wandel', 'routes:knoop_wandel_virtueel'], ['routes:traject_wandel', 'routes:traject_wandel_virtueel']),
          'rcn': (['routes:knoop_fiets'], ['routes:traject_fiets'])}
PAGE = 5000
MERGE_M = 60           # an OSM junction this close to an official one with the same number is the same one
SAME_LEN = 0.2         # an OSM link between the same two junctions within 20 % of the length is the same segment


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def dist(a, b):
    k = math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * k)


def features(layer):
    """All features of a layer, page by page (GeoJSON, lon/lat)."""
    out, start = [], 0
    while True:
        q = urllib.parse.urlencode({'service': 'WFS', 'version': '2.0.0', 'request': 'GetFeature', 'typeNames': layer,
                                    'outputFormat': 'application/json', 'srsName': 'EPSG:4326', 'count': PAGE,
                                    'startIndex': start, 'sortBy': 'objectid'})
        for attempt in range(4):
            try:
                req = urllib.request.Request(f'{WFS}?{q}', headers={'user-agent': 'GoodVibesSportsHUB/1.0 (import-nodes)'})
                with urllib.request.urlopen(req, timeout=300) as r:
                    page = json.load(r)['features']
                break
            except Exception as e:  # retry hiccups
                if attempt == 3:
                    raise
                log(f'{layer} @{start}: {e}, retrying')
                time.sleep(5 * (attempt + 1))
        out += page
        if len(page) < PAGE:
            return out
        start += PAGE


def fetch(net):
    """Official junctions {id: [id, ref, lat, lon]} and segments [(a, b, [(lat, lon), ...])] of a network."""
    node_layers, seg_layers = LAYERS[net]
    nodes, segs, seen = {}, [], set()
    for layer in node_layers:
        for f in features(layer):
            p, g = f['properties'], f.get('geometry') or {}
            if p.get('geoid') is None or p.get('knoopnr') is None or g.get('type') != 'Point':
                continue
            i = -int(p['geoid'])
            lon, lat = g['coordinates'][:2]
            nodes[i] = [i, str(p['knoopnr']).strip()[:8], round(lat, 7), round(lon, 7)]
    for layer in seg_layers:
        for f in features(layer):
            p, g = f['properties'], f.get('geometry') or {}
            if p.get('begin_geoid') is None or p.get('end_geoid') is None:
                continue
            a, b = -int(p['begin_geoid']), -int(p['end_geoid'])
            key = (p.get('pid') or '', a, b)
            if key in seen:
                continue
            seen.add(key)
            parts = g['coordinates'] if g.get('type') == 'MultiLineString' else [g['coordinates']] if g.get('type') == 'LineString' else []
            pts = []
            for part in parts:
                for lon, lat in (c[:2] for c in part):
                    q = (round(lat, 7), round(lon, 7))
                    if not pts or pts[-1] != q:
                        pts.append(q)
            if len(pts) >= 2 and a in nodes and b in nodes:
                # The ends exactly on the junctions, so the graph joins there.
                pts[0], pts[-1] = (nodes[a][2], nodes[a][3]), (nodes[b][2], nodes[b][3])
                segs.append((a, b, pts))
    log(f'{net}: Toerisme Vlaanderen {len(nodes)} junctions, {len(segs)} segments')
    return nodes, segs


def merge(net, junctions, links, tv_nodes, tv_segs, simplify, encode):
    """Merge the official network into the OSM one, in place: junctions {id: [id, ref, lat, lon]},
    links [[a, b, length_m, s, w, n, e, polyline, paved_m, unpaved_m], ...]."""
    # Official junctions on a grid, to find the OSM twin of each.
    grid = {}
    for i, (_, ref, la, lo) in tv_nodes.items():
        grid.setdefault((int(la * 500), int(lo * 300)), []).append(i)
    twin = {}                                   # OSM id -> official id
    for oid, (_, ref, la, lo) in list(junctions.items()):
        gx, gy = int(la * 500), int(lo * 300)
        best, bd = None, MERGE_M
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for i in grid.get((gx + dx, gy + dy), ()):
                    if tv_nodes[i][1] == ref:
                        d = dist((la, lo), (tv_nodes[i][2], tv_nodes[i][3]))
                        if d < bd:
                            best, bd = i, d
        if best is not None:
            twin[oid] = best
            del junctions[oid]
    for l in links:
        l[0], l[1] = twin.get(l[0], l[0]), twin.get(l[1], l[1])
    have = {}
    for l in links:
        have.setdefault(frozenset((l[0], l[1])), []).append(l[2])
    junctions.update(tv_nodes)
    added = 0
    for a, b, pts in tv_segs:
        length = sum(dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
        if length < 0.5:
            continue
        if any(abs(x - length) <= SAME_LEN * length for x in have.get(frozenset((a, b)), ())):
            continue
        pts = simplify(pts)
        lats, lons = [p[0] for p in pts], [p[1] for p in pts]
        links.append([a, b, round(length, 1), min(lats), min(lons), max(lats), max(lons), encode(pts), 0, 0])
        added += 1
    log(f'{net}: {len(twin)} OSM junctions joined to official ones, {added} official segments added')
