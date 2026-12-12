#!/usr/bin/env python3
"""
The café layer from the guide Kroeg & Karaf (kroegenkaraf.be): the data file behind their map
(data/zaken.json, with positions). Replaces the cafés of the map layer "Cafés".

    import-kroegen.py --json https://kroegenkaraf.be/data/zaken.json --osm be-pois.json --out kroegen.json \
        [--url https://sport.zegmaarmanu.be --token-file ~/claude-code/.secrets/sports-hub/nodes-token.txt]

- Only cafés the guide checked online ("Geverifieerd") and that have a position; closed ones
  and "Te checken" stay out.
- Matched with OpenStreetMap (--osm: the JSON from import-pois.py --out): the same name within
  75 m keeps the opening hours from OpenStreetMap.
- "Fietscafé" or "Wielercafé" in the tags marks a cyclists' café; "Eten", "Lunch" or an
  "Eetcafé" marks food.
- Without --url only --out is written. With --url the list replaces the cafés (POST /api/pois).

Rows: [id, type, name, lat, lon, hours, brand, cuisine, cycling, food]; id "kk:<page>" (the
café's page on kroegenkaraf.be, so the planner can link to it).
"""
import argparse
import json
import math
import re
import sys
import unicodedata
import urllib.request

UA = 'GoodVibesSportsHUB/1.0 (route planner)'


def load(src):
    if src.startswith('http'):
        req = urllib.request.Request(src, headers={'user-agent': UA, 'accept': 'application/json'})
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    return json.load(open(src))


def norm(s):
    s = unicodedata.normalize('NFKD', s or '').encode('ascii', 'ignore').decode().lower()
    s = re.sub(r"\b(cafe|herberg|taverne|bar|de|den|het|t|le|la|les|l|au|aux|in)\b", ' ', s)
    return re.sub(r'[^a-z0-9]+', '', s)


def dist(a, b):
    dy = (a[0] - b[0]) * 111320
    dx = (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0]))
    return math.hypot(dx, dy)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--json', required=True, help='zaken.json of Kroeg & Karaf (file or URL)')
    ap.add_argument('--osm', help='JSON from import-pois.py --out (kinds cafe and coffee)')
    ap.add_argument('--out', required=True)
    ap.add_argument('--url')
    ap.add_argument('--token-file')
    a = ap.parse_args()

    data = load(a.json)
    osm = {}
    if a.osm:
        d = json.load(open(a.osm))
        for p in d.get('cafe', []) + d.get('coffee', []):
            osm.setdefault((round(p[3], 2), round(p[4], 2)), []).append(p)

    rows, matched, skipped = [], 0, 0
    for z in data:
        if z.get('s') != 'Geverifieerd' or not z.get('lat') or not z.get('lon') or not z.get('u'):
            skipped += 1
            continue
        pos = (float(z['lat']), float(z['lon']))
        tags = set(z.get('tags') or [])
        best, n = None, norm(z.get('n'))
        for dy in (-0.01, 0, 0.01):
            for dx in (-0.01, 0, 0.01):
                for p in osm.get((round(pos[0] + dy, 2), round(pos[1] + dx, 2)), []):
                    if n and norm(p[2]) == n and dist(pos, (p[3], p[4])) <= 75:
                        best = p
        matched += bool(best)
        cycling = bool(tags & {'Fietscafé', 'Wielercafé'}) or bool(best and best[8])
        food = z.get('t') == 'Eetcafé' or bool(tags & {'Eten', 'Lunch'})
        rows.append(['kk:' + z['u'], (z.get('t') or 'Café')[:40], (z.get('n') or '').strip(), pos[0], pos[1],
                     best[5] if best else None, None, None, cycling, food])
    print(f'{len(rows)} cafés ({matched} matched with OpenStreetMap), {skipped} left out', file=sys.stderr)
    json.dump({'cafe': rows}, open(a.out, 'w'), ensure_ascii=False)

    if a.url:
        token = open(a.token_file).read().strip()
        body = json.dumps({'kind': 'cafe', 'pois': rows}).encode()
        req = urllib.request.Request(a.url.rstrip('/') + '/api/pois', data=body, method='POST', headers={
            'authorization': f'Bearer {token}', 'content-type': 'application/json', 'user-agent': UA})
        with urllib.request.urlopen(req, timeout=600) as r:
            print(r.read().decode(), file=sys.stderr)


if __name__ == '__main__':
    main()
