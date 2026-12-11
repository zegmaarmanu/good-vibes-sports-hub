#!/usr/bin/env python3
"""
Own copy of the junctions (knooppunten) of the cycling (rcn) and walking (rwn) node
networks, from OpenStreetMap extracts, sent to sport.zegmaarmanu.be.

    import-nodes.py --pbf belgium.osm.pbf --pbf netherlands.osm.pbf \
        --url https://sport.zegmaarmanu.be --token-file ~/claude-code/.secrets/sports-hub/nodes-token.txt

Needs pyosmium (pip install osmium). Downloads: https://download.geofabrik.de/europe/
With --out the lists are also written as JSON, without --url nothing is sent.
OpenStreetMap data, (c) OpenStreetMap contributors, ODbL.
"""
import argparse
import json
import sys
import urllib.request

import osmium


class Junctions(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.nets = {'rcn': {}, 'rwn': {}}

    def node(self, n):
        for net in ('rcn', 'rwn'):
            ref = n.tags.get(f'{net}_ref')
            if ref and n.location.valid():
                ref = ref.strip()[:8]
                if ref:
                    self.nets[net][n.id] = [n.id, ref, round(n.location.lat, 7), round(n.location.lon, 7)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pbf', action='append', required=True)
    ap.add_argument('--url')
    ap.add_argument('--token-file')
    ap.add_argument('--out')
    a = ap.parse_args()

    h = Junctions()
    for f in a.pbf:
        h.apply_file(f)
        print(f'{f}: rcn {len(h.nets["rcn"])}, rwn {len(h.nets["rwn"])}', file=sys.stderr)

    if a.out:
        with open(a.out, 'w') as fh:
            json.dump({k: list(v.values()) for k, v in h.nets.items()}, fh)

    if a.url:
        token = open(a.token_file).read().strip()
        for net, nodes in h.nets.items():
            body = json.dumps({'net': net, 'nodes': list(nodes.values())}).encode()
            req = urllib.request.Request(a.url.rstrip('/') + '/api/nodes', data=body, method='POST', headers={
                'authorization': f'Bearer {token}', 'content-type': 'application/json',
                'user-agent': 'GoodVibesSportsHUB/1.0 (import-nodes)'})
            with urllib.request.urlopen(req, timeout=300) as r:
                print(net, r.status, r.read().decode()[:200], file=sys.stderr)


if __name__ == '__main__':
    main()
