#!/usr/bin/env python3
"""
Own copy of places to stop on a ride (cafés, coffee, food) from OpenStreetMap extracts,
sent to sport.zegmaarmanu.be (table pois). The planner shows them as map layers and can
route via them (docs/voorstel-cafes-tussenstops.md).

    import-pois.py --pbf belgium.osm.pbf --pbf netherlands.osm.pbf \
        --url https://sport.zegmaarmanu.be --token-file ~/claude-code/.secrets/sports-hub/nodes-token.txt

Needs pyosmium 4 (pip install osmium). Reads the same Geofabrik extracts as import-nodes.py.
A place drawn as a building (way) gets the middle of its outline. With --out the data is
also written as JSON, without --url nothing is sent.
OpenStreetMap data, (c) OpenStreetMap contributors, ODbL.
"""
import argparse
import json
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
    a = ap.parse_args()

    out = {k: {} for k in KINDS}
    for f in a.pbf:
        read(f, out)
        log(f, {k: len(v) for k, v in out.items()})

    if a.out:
        with open(a.out, 'w') as fh:
            json.dump({k: list(v.values()) for k, v in out.items()}, fh)

    if a.url:
        token = open(a.token_file).read().strip()
        for kind, places in out.items():
            log(kind, *post(a.url, token, '/api/pois', {'kind': kind, 'pois': list(places.values())}))


if __name__ == '__main__':
    main()
