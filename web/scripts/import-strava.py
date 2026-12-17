#!/usr/bin/env python3
"""
History from a Strava export ("Download your data", one zip), sent to sport.zegmaarmanu.be
with source 'strava':

- every ride, run and walk in activities.csv with its track (activities/*.fit.gz, .gpx, .gpx.gz,
  .tcx.gz): table activities. One that another source (Garmin, Google Fit, the phone) already has
  is not added again; when Strava has a name you chose yourself, that ride gets it.
- names: a name you gave in Strava stays; Strava's automatic ones ("Morning Ride", "Sunday,
  06/12/26 - 10:38") are left out, so the site gives its own Dutch name.

    uv run --with fitdecode web/scripts/import-strava.py --zip "Export Strava.zip" \\
        --url https://sport.zegmaarmanu.be --token-file ~/claude-code/.secrets/sports-hub/nodes-token.txt

Without --url nothing is sent (a dry run that counts). Sending again changes nothing. Photos,
routes and the social parts of the export are not used. The export holds personal data: keep it
out of the repo.
"""
import argparse
import collections
import csv
import datetime
import gzip
import io
import json
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

SPORTS = {'Ride': 'cycling', 'E-Bike Ride': 'cycling', 'Gravel Ride': 'cycling', 'Mountain Bike Ride': 'cycling',
          'Run': 'running', 'Trail Run': 'running', 'Walk': 'walking', 'Hike': 'walking'}
GENERIC = re.compile(
    r'^\s*((Morning|Afternoon|Evening|Night|Lunch)( E-Bike| Trail| Gravel| Mountain Bike)? (Ride|Run|Walk|Hike)'
    r'|(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d\d/\d\d/\d\d - \d\d:\d\d)\s*$')
SEMI = 180 / 2 ** 31


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def post(args, path, body):
    if not args.url:
        return {}
    req = urllib.request.Request(args.url.rstrip('/') + '/api' + path, data=json.dumps(body).encode(), method='POST',
                                 headers={'Authorization': 'Bearer ' + args.token, 'Content-Type': 'application/json'})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code < 500:
                raise SystemExit(f'{path}: HTTP {e.code} {e.read()[:200]!r}')
            log(f'{path}: HTTP {e.code}, retry')
        except OSError as e:
            log(f'{path}: {e}, retry')
        time.sleep(2 + attempt * 3)
    raise SystemExit(f'{path}: gave up')


def ms(text):
    return int(datetime.datetime.fromisoformat(text.strip().replace('Z', '+00:00')).timestamp() * 1000)


def local(tag):
    return tag.rsplit('}', 1)[-1]


def read_gpx(data):
    points, hr = [], []
    for pt in ET.fromstring(data.strip()).iter():
        if local(pt.tag) != 'trkpt':
            continue
        t = ele = b = None
        for el in pt.iter():
            name = local(el.tag)
            if name == 'time':
                t = ms(el.text)
            elif name == 'ele' and el.text:
                ele = float(el.text)
            elif name == 'hr' and el.text:
                b = int(float(el.text))
        if t is None:
            continue
        points.append([t, round(float(pt.get('lat')), 6), round(float(pt.get('lon')), 6), round(ele or 0, 1)])
        if b and 0 < b < 260:
            hr.append([t, b])
    return points, hr


def read_tcx(data):
    points, hr = [], []
    for tp in ET.fromstring(data.strip()).iter():
        if local(tp.tag) != 'Trackpoint':
            continue
        f = {}
        for el in tp.iter():
            if el.text and el.text.strip():
                f.setdefault(local(el.tag), el.text)
        if 'Time' not in f:
            continue
        t = ms(f['Time'])
        if 'LatitudeDegrees' in f and 'LongitudeDegrees' in f:
            points.append([t, round(float(f['LatitudeDegrees']), 6), round(float(f['LongitudeDegrees']), 6),
                           round(float(f.get('AltitudeMeters', 0)), 1)])
        if 'Value' in f and 0 < int(float(f['Value'])) < 260:
            hr.append([t, int(float(f['Value']))])
    return points, hr


def read_fit(data):
    import fitdecode
    points, hr = [], []
    with fitdecode.FitReader(io.BytesIO(data), check_crc=fitdecode.CrcCheck.DISABLED,
                             error_handling=fitdecode.ErrorHandling.IGNORE) as fit:
        for frame in fit:
            if not isinstance(frame, fitdecode.FitDataMessage) or frame.name != 'record':
                continue
            t = frame.get_value('timestamp', fallback=None)
            if t is None:
                continue
            t = int(t.timestamp() * 1000)
            lat, lon = frame.get_value('position_lat', fallback=None), frame.get_value('position_long', fallback=None)
            ele = frame.get_value('enhanced_altitude', fallback=None)
            if ele is None:
                ele = frame.get_value('altitude', fallback=None)
            if lat is not None and lon is not None and (lat or lon):
                points.append([t, round(lat * SEMI, 6), round(lon * SEMI, 6), round(ele or 0, 1)])
            b = frame.get_value('heart_rate', fallback=None)
            if b:
                hr.append([t, int(b)])
    return points, hr


def read_track(z, name):
    data = z.read(name)
    if name.endswith('.gz'):
        data, name = gzip.decompress(data), name[:-3]
    if name.endswith('.fit'):
        return read_fit(data)
    if name.endswith('.gpx'):
        return read_gpx(data)
    if name.endswith('.tcx'):
        return read_tcx(data)
    return [], []


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--zip', required=True)
    p.add_argument('--url')
    p.add_argument('--token-file')
    args = p.parse_args()
    args.token = open(args.token_file).read().strip() if args.token_file else ''
    if args.url and not args.token:
        raise SystemExit('--url needs --token-file')
    count = collections.Counter()
    with zipfile.ZipFile(args.zip) as z:
        rows = list(csv.DictReader(io.TextIOWrapper(z.open('activities.csv'), encoding='utf-8')))
        for r in rows:
            sport = SPORTS.get(r['Activity Type'])
            if not sport:
                count['other kind'] += 1
                continue
            try:
                points, hr = read_track(z, r['Filename'])
            except Exception as e:   # a damaged file: skip it
                log(f'  {r["Filename"]}: {e}')
                count['unreadable'] += 1
                continue
            if len(points) < 2:
                count['no GPS'] += 1
                continue
            name = (r['Activity Name'] or '').strip()
            custom = bool(name) and not GENERIC.match(name)
            res = post(args, '/activities', {
                'clientId': 'strava-' + r['Activity ID'], 'source': 'strava', 'sport': sport,
                'name': name[:120] if custom else '', 'customName': custom, 'points': points, 'hr': hr,
            })
            if res.get('skipped'):
                count['already there' + (', got its name' if custom else '')] += 1
            else:
                count['sent ' + sport] += 1
    log(f'activities in the export: {len(rows)};', dict(count))


if __name__ == '__main__':
    main()
