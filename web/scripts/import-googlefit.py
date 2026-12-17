#!/usr/bin/env python3
"""
History from a Google Fit export (Google Takeout, Dutch folder names), sent to
sport.zegmaarmanu.be with source 'googlefit':

- days:       steps, distance and move minutes per day (Fit/Dagelijkse activiteitstatistieken/
              Dagelijkse activiteitstatistieken.csv): table health_days. Google Fit has no resting
              heart rate.
- sleep:      the measured nights (Fit/Alle gegevens/derived_com.google.sleep.segment_*merged.json,
              from a Mi Band): sleep and deep sleep in health_days, each night also as a sleep
              session (health_sessions) for its from-to times.
- minutes:    steps and heart rate per minute (Fit/Alle gegevens/derived_com.google.step_count.delta_
              *merge_step_deltas.json and *merge_heart_rate_bpm.json, Google's own merge of the
              phone, an older Pebble, Mi Band and Polar): table health_minutes. Only with
              --only minutes.
- activities: only the ones with a GPS track (Fit/Activiteiten/*.tcx): rides, runs and walks of at
              least 1 km (walks 60 GPS points, rides and runs 15) and not impossibly fast. The site skips one that another source (Garmin, the phone) already has.

    python3 web/scripts/import-googlefit.py --zip "Google Fit export.zip" \\
        --url https://sport.zegmaarmanu.be --token-file ~/claude-code/.secrets/sports-hub/nodes-token.txt

--only days|activities|minutes limits it to one part (a plain run leaves the minutes out); without --url nothing is sent (a dry run that
counts). Sending again changes nothing. The export holds personal data: keep it out of the repo.
Where a day is also in Garmin or from the watch, the site shows that one (health_day_best).
"""
import argparse
import collections
import csv
import datetime
import io
import json
import math
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from zoneinfo import ZoneInfo

TZ = ZoneInfo('Europe/Brussels')
SPORTS = {'Fietsen': 'cycling', 'Hardlopen': 'running', 'Lopen': 'walking', 'Wandelen': 'walking'}
# Google Fit sleep stages: 1 awake, 2 sleep, 3 out of bed, 4 light, 5 deep, 6 REM.
ASLEEP, DEEP = {2, 4, 5, 6}, 5
NS = {'t': 'http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2'}
MIN_LENGTH_M = 1000
# Faster on average than this: Google Fit took a drive for a ride or a walk.
MAX_KMH = {'walking': 8, 'running': 20, 'cycling': 40}
# Fewer GPS points: loose fixes of an auto-detected walk, not a track. Old rides were recorded
# sparsely (25 km in 44 points), so they need fewer.
MIN_POINTS = {'walking': 60, 'running': 15, 'cycling': 15}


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


def num(v):
    try:
        return int(round(float(v))) if v not in (None, '') else None
    except ValueError:
        return None


# === Days and sleep ===

def days_from_csv(z):
    name = next(n for n in z.namelist() if n.endswith('Dagelijkse activiteitstatistieken/Dagelijkse activiteitstatistieken.csv'))
    days = {}
    for r in csv.DictReader(io.TextIOWrapper(z.open(name), encoding='utf-8')):
        day, steps = r.get('Datum', ''), num(r.get('Stappentelling'))
        # 2000-01-01 and the like: a phone whose clock was not set yet.
        if not re.fullmatch(r'20(1\d|2\d)-\d\d-\d\d', day) or not steps:
            continue
        move = num(r.get('Aantal beweegminuten'))
        days[day] = {'day': day, 'steps': steps, 'distance_m': num(r.get('Afstand (m)')),
                     'active_s': move * 60 if move else None}
    return days


def nights(z):
    name = next(n for n in z.namelist() if 'derived_com.google.sleep.segment' in n and n.endswith('merged.json'))
    segs = []
    for p in json.load(z.open(name)).get('Data Points', []):
        kind = (p.get('fitValue') or [{}])[0].get('value', {}).get('intVal')
        a, b = int(p['startTimeNanos']) // 10**9, int(p['endTimeNanos']) // 10**9
        if kind and b > a:
            segs.append((a, b, kind))
    segs.sort()
    # A night: segments with less than two hours between them.
    groups, cur = [], []
    for s in segs:
        if cur and s[0] - max(x[1] for x in cur) > 7200:
            groups.append(cur)
            cur = []
        cur.append(s)
    if cur:
        groups.append(cur)
    out = {}
    for g in groups:
        asleep = sum(b - a for a, b, k in g if k in ASLEEP)
        if asleep < 3600:
            continue
        start, end = min(x[0] for x in g), max(x[1] for x in g)
        day = datetime.datetime.fromtimestamp(end, TZ).date().isoformat()   # the day you wake up
        if day not in out or asleep > out[day]['sleep_s']:
            out[day] = {'sleep_s': asleep, 'deep_sleep_s': sum(b - a for a, b, k in g if k == DEEP),
                        'start': start, 'duration': end - start}
    return out


def send_days(args, z):
    days, sleep = days_from_csv(z), nights(z)
    sessions = []
    for day, n in sleep.items():
        days.setdefault(day, {'day': day}).update(sleep_s=n['sleep_s'], deep_sleep_s=n['deep_sleep_s'])
        sessions.append({'kind': 'sleep', 'start': n['start'], 'duration': n['duration']})
    rows = sorted(days.values(), key=lambda d: d['day'])
    log(f'days: {len(rows)} ({rows[0]["day"]} to {rows[-1]["day"]}), measured nights: {len(sessions)}')
    for i in range(0, len(rows), 400):
        post(args, '/health', {'source': 'googlefit', 'days': rows[i:i + 400]})
    for i in range(0, len(sessions), 1000):
        post(args, '/health', {'source': 'googlefit', 'sessions': sessions[i:i + 1000]})


# === Activities ===

def track(data):
    """GPS points [[tMs, lat, lon, ele]] and heart rate [[tMs, bpm]] of a TCX file."""
    root = ET.fromstring(data)
    points, hr = [], []
    for tp in root.iterfind('.//t:Trackpoint', NS):
        t = tp.findtext('t:Time', namespaces=NS)
        if not t:
            continue
        ms = int(datetime.datetime.fromisoformat(t.replace('Z', '+00:00')).timestamp() * 1000)
        lat, lon = tp.findtext('t:Position/t:LatitudeDegrees', namespaces=NS), tp.findtext('t:Position/t:LongitudeDegrees', namespaces=NS)
        if lat and lon:
            points.append([ms, round(float(lat), 6), round(float(lon), 6), round(float(tp.findtext('t:AltitudeMeters', '0', NS) or 0), 1)])
        b = tp.findtext('t:HeartRateBpm/t:Value', namespaces=NS)
        if b and 0 < int(float(b)) < 260:
            hr.append([ms, int(float(b))])
    return points, hr


def length_m(points):
    d = 0
    for a, b in zip(points, points[1:]):
        la, lb = math.radians(a[1]), math.radians(b[1])
        x = math.sin((lb - la) / 2) ** 2 + math.cos(la) * math.cos(lb) * math.sin(math.radians(b[2] - a[2]) / 2) ** 2
        d += 12_742_000 * math.asin(math.sqrt(x))
    return d


def send_activities(args, z):
    count = collections.Counter()
    for n in sorted(n for n in z.namelist() if n.endswith('.tcx')):
        kind = n[:-4].rsplit('_', 1)[-1]
        sport = SPORTS.get(kind)
        if not sport:
            count['other kind'] += 1
            continue
        data = z.read(n)
        if b'<LatitudeDegrees>' not in data:
            count['no GPS'] += 1
            continue
        points, hr = track(data)
        if len(points) < MIN_POINTS[sport] or length_m(points) < MIN_LENGTH_M:
            count['too short'] += 1
            continue
        hours = (points[-1][0] - points[0][0]) / 3_600_000
        if hours > 0 and length_m(points) / 1000 / hours > MAX_KMH[sport]:
            count['too fast (a car?)'] += 1
            continue
        stem = n.rsplit('/', 1)[-1][:-4]
        r = post(args, '/activities', {'clientId': 'googlefit-' + stem[:80], 'source': 'googlefit', 'sport': sport, 'points': points, 'hr': hr})
        count['already there' if r.get('skipped') else 'sent ' + sport] += 1
    log('activities:', dict(count))


def merged(z, kind):
    name = next(n for n in z.namelist() if '/derived_com.google.' + kind in n and n.endswith(
        'merge_step_deltas.json' if kind.startswith('step') else 'gms_merge_heart_rate_bpm.json'))
    return json.load(z.open(name))['Data Points']


def send_minutes(args, z):
    steps = collections.Counter()
    for p in merged(z, 'step_count.delta'):
        n = p['fitValue'][0]['value'].get('intVal', 0)
        t0, t1 = int(p['startTimeNanos']) // 10**9, int(p['endTimeNanos']) // 10**9
        if n <= 0 or t0 < 1262304000:   # nothing, or a clock that was not set (year 2000)
            continue
        if t1 - t0 > 6 * 3600:   # a phone that reports a whole morning at once: no shape to keep
            continue
        mins = list(range(t0 // 60 * 60, max(t0, t1 - 1) // 60 * 60 + 60, 60))
        share, rest = divmod(n, len(mins))
        for i, m in enumerate(mins):
            steps[m] += share + (1 if i < rest else 0)
    hr = {}
    for p in merged(z, 'heart_rate.bpm'):
        b = p['fitValue'][0]['value'].get('fpVal', 0)
        if 25 <= b < 230:
            hr.setdefault(int(p['startTimeNanos']) // 10**9 // 60 * 60, []).append(b)
    rows = [[m, min(steps.get(m, 0), 255), round(sum(hr[m]) / len(hr[m])) if m in hr else 0, 0, None]
            for m in sorted(set(steps) | set(hr))]
    if rows:
        d = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).date()
        log(f'minutes: {len(rows)} ({d(rows[0][0])} to {d(rows[-1][0])}), with heart rate: {len(hr)}, '
            f'steps in them: {sum(r[1] for r in rows)}')
    for i in range(0, len(rows), 40000):
        post(args, '/health', {'source': 'googlefit', 'minutes': rows[i:i + 40000]})


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--zip', required=True)
    p.add_argument('--url')
    p.add_argument('--token-file')
    p.add_argument('--only', choices=['days', 'activities', 'minutes'])
    args = p.parse_args()
    args.token = open(args.token_file).read().strip() if args.token_file else ''
    if args.url and not args.token:
        raise SystemExit('--url needs --token-file')
    with zipfile.ZipFile(args.zip) as z:
        if args.only in (None, 'days'):
            send_days(args, z)
        if args.only in (None, 'activities'):
            send_activities(args, z)
        if args.only == 'minutes':
            send_minutes(args, z)


if __name__ == '__main__':
    main()
