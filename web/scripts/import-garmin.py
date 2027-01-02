#!/usr/bin/env python3
"""
History from a Garmin Connect export ("Exporteer je gegevens", one zip), sent to
sport.zegmaarmanu.be:

- days:       steps, distance, active time, calories and resting heart rate per day
              (DI-Connect-Aggregator/UDSFile_*.json), with the night's sleep
              (DI-Connect-Wellness/*sleepData.json): table health_days, source 'garmin';
              each night also as a sleep session (health_sessions), for its from-to times.
- activities: rides, runs and walks with their GPS track and heart rate, read from the FIT
              files (DI-Connect-Uploaded-Files/*.zip) and named after the activity list
              (DI-Connect-Fitness/*summarizedActivities.json): table activities, source
              'garmin'. The site skips one when another source already has an activity
              starting within two minutes.

    uv run --with fitdecode web/scripts/import-garmin.py --zip "Garmin export.zip" \\
        --url https://sport.zegmaarmanu.be --token-file ~/claude-code/.secrets/sports-hub/nodes-token.txt

--only days|activities limits it to one part; --only minutes sends the steps and heart rate per
minute (DI-Connect-Uploaded-Files, the monitoring files), which a plain run leaves out; without --url nothing is sent (a dry run that
counts). Sending again changes nothing: days are replaced, activities have a fixed id.
The export holds personal data: keep it out of the repo.
"""
import argparse
import collections
import datetime
import glob
import io
import json
import re
import sys
import time
import urllib.request
import zipfile

SPORTS = {
    'cycling': 'cycling', 'road_biking': 'cycling', 'mountain_biking': 'cycling', 'gravel_cycling': 'cycling',
    'e_bike_fitness': 'cycling', 'e_bike_mountain': 'cycling', 'cyclocross': 'cycling', 'bmx': 'cycling',
    'running': 'running', 'trail_running': 'running', 'street_running': 'running', 'track_running': 'running',
    'walking': 'walking', 'hiking': 'walking', 'casual_walking': 'walking', 'speed_walking': 'walking',
}
SEMI = 180 / 2 ** 31   # FIT positions are in semicircles


# Garmin names an activity after the place and the sport, in the language the account had then:
# all in Dutch, as the rest of the site. Run garmin before strava: sending again resets the names
# that a Strava import gave.
DUTCH = {'Cycling': 'Fietsen', 'Road Cycling': 'Wielrennen', 'Mountain Biking': 'Mountainbiken', 'Gravel Cycling': 'Gravelrit',
         'Running': 'Hardlopen', 'Trail Running': 'Traillopen', 'Walking': 'Wandelen', 'Hiking': 'Wandelen',
         'Lopen': 'Wandelen'}   # Garmin's Dutch word for walking; the site says Wandelen


def dutch_name(name):
    for en in sorted(DUTCH, key=len, reverse=True):
        if name.endswith(' ' + en) or name == en:
            return name[: len(name) - len(en)] + DUTCH[en]
    return name


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def members(z, pattern):
    rx = re.compile(pattern)
    return sorted(n for n in z.namelist() if rx.search(n))


def load(z, name):
    return json.loads(z.read(name))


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
    return int(round(v)) if isinstance(v, (int, float)) else None


# === Days and sleep ===

def days_and_sleep(z):
    days = {}
    for name in members(z, r'DI-Connect-Aggregator/UDSFile_.*\.json$'):
        for d in load(z, name):
            day = d.get('calendarDate')
            if not day or not d.get('totalSteps') and not d.get('restingHeartRate'):
                continue
            active = (d.get('activeSeconds') or 0) + (d.get('highlyActiveSeconds') or 0)
            days[day] = {
                'day': day, 'steps': num(d.get('totalSteps')), 'distance_m': num(d.get('totalDistanceMeters')),
                'active_s': active or None, 'active_kcal': num(d.get('activeKilocalories')),
                'resting_kcal': num(d.get('bmrKilocalories')), 'rest_hr': num(d.get('restingHeartRate')),
                'spo2': num(d.get('averageSpo2Value')), 'spo2_low': num(d.get('lowestSpo2Value')),
            }
    nights, sessions = {}, []
    for name in members(z, r'DI-Connect-Wellness/.*sleepData\.json$'):
        for s in load(z, name):
            day, a, b = s.get('calendarDate'), s.get('sleepStartTimestampGMT'), s.get('sleepEndTimestampGMT')
            asleep = sum(s.get(k) or 0 for k in ('deepSleepSeconds', 'lightSleepSeconds', 'remSleepSeconds'))
            if not day or not a or not b or asleep < 1800:
                continue
            # The same night can appear twice (once estimated, once confirmed): keep the longest.
            if day not in nights or asleep > nights[day][0]:
                nights[day] = (asleep, s.get('deepSleepSeconds') or 0, a, b)
    for day, (asleep, deep, a, b) in nights.items():
        row = days.setdefault(day, {'day': day})
        row['sleep_s'], row['deep_sleep_s'] = asleep, deep
        start = int(parse_gmt(a).timestamp())
        sessions.append({'kind': 'sleep', 'start': start, 'duration': max(60, int(parse_gmt(b).timestamp()) - start)})
    return sorted(days.values(), key=lambda d: d['day']), sessions


def parse_gmt(v):
    if isinstance(v, (int, float)):
        return datetime.datetime.fromtimestamp(v / 1000, datetime.timezone.utc)
    return datetime.datetime.fromisoformat(v.replace('Z', '')).replace(tzinfo=datetime.timezone.utc)


def send_days(args, z):
    days, sessions = days_and_sleep(z)
    log(f'days: {len(days)} ({days[0]["day"]} to {days[-1]["day"]}), nights: {len(sessions)}, '
        f'with resting heart rate: {sum(1 for d in days if d.get("rest_hr"))}, '
        f'with blood oxygen: {sum(1 for d in days if d.get("spo2"))}')
    for i in range(0, len(days), 400):
        post(args, '/health', {'source': 'garmin', 'days': days[i:i + 400]})
    for i in range(0, len(sessions), 1000):
        post(args, '/health', {'source': 'garmin', 'sessions': sessions[i:i + 1000]})


# === Activities ===

def summaries(z):
    out = []
    for name in members(z, r'DI-Connect-Fitness/.*summarizedActivities\.json$'):
        for doc in load(z, name):
            out += doc.get('summarizedActivitiesExport', [])
    return out


def read_fit(data):
    """GPS points [[tMs, lat, lon, ele]] and heart rate [[tMs, bpm]] of an activity FIT file, or None."""
    import fitdecode
    points, hr = [], []
    with fitdecode.FitReader(io.BytesIO(data), check_crc=fitdecode.CrcCheck.DISABLED,
                             error_handling=fitdecode.ErrorHandling.IGNORE) as fit:
        for frame in fit:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            if frame.name == 'file_id':
                if frame.get_value('type', fallback=None) != 'activity':
                    return None
            elif frame.name == 'record':
                t = frame.get_value('timestamp', fallback=None)
                if t is None:
                    continue
                ms = int(t.timestamp() * 1000)
                lat, lon = frame.get_value('position_lat', fallback=None), frame.get_value('position_long', fallback=None)
                ele = frame.get_value('enhanced_altitude', fallback=None)
                if ele is None:
                    ele = frame.get_value('altitude', fallback=None)
                if lat is not None and lon is not None and (lat or lon):
                    points.append([ms, round(lat * SEMI, 6), round(lon * SEMI, 6), round(ele or 0, 1)])
                b = frame.get_value('heart_rate', fallback=None)
                if b:
                    hr.append([ms, int(b)])
    return points, hr


def send_activities(args, z):
    wanted = {}
    skipped = collections.Counter()
    for a in summaries(z):
        sport = SPORTS.get(a.get('activityType'))
        if not sport:
            skipped[a.get('activityType')] += 1
            continue
        wanted[a['activityId']] = {**a, 'sport': sport}
    log(f'activities in the list: {len(wanted)} to import; skipped kinds: {dict(skipped)}')
    by_start = sorted(wanted.values(), key=lambda a: a['beginTimestamp'])
    starts = [a['beginTimestamp'] for a in by_start]

    def match(t0):
        import bisect
        i, best = bisect.bisect_left(starts, t0 - 90_000), None
        while i < len(starts) and starts[i] <= t0 + 90_000:
            if best is None or abs(starts[i] - t0) < abs(best['beginTimestamp'] - t0):
                best = by_start[i]
            i += 1
        return best

    found, sent, dup, nogps, files = {}, 0, 0, 0, 0
    for inner in members(z, r'DI-Connect-Uploaded-Files/.*\.zip$'):
        with zipfile.ZipFile(io.BytesIO(z.read(inner))) as fz:
            for n in fz.namelist():
                if not n.lower().endswith('.fit'):
                    continue
                files += 1
                if files % 2000 == 0:
                    log(f'  {files} FIT files read, {len(found)} activities found')
                try:
                    got = read_fit(fz.read(n))
                except Exception as e:   # a damaged file: skip it
                    log(f'  {n}: {e}')
                    continue
                if not got:
                    continue
                points, hr = got
                t0 = (points or hr or [[0]])[0][0]
                a = match(t0)
                if not a or a['activityId'] in found:
                    continue
                found[a['activityId']] = True
                if len(points) < 2:
                    nogps += 1
                    continue
                r = post(args, '/activities', {
                    'clientId': f'garmin-{a["activityId"]}', 'source': 'garmin', 'sport': a['sport'],
                    'name': dutch_name(a.get('name') or '')[:120], 'points': points, 'hr': hr,
                    # Garmin's own climbing (cm in the list), from the barometer where the device has one.
                    **({'ascentM': round(a['elevationGain'] / 100)} if a.get('elevationGain') is not None else {}),
                })
                if r.get('skipped'):
                    dup += 1
                else:
                    sent += 1
    missing = len(wanted) - len(found)
    log(f'FIT files read: {files}; activities found: {len(found)}, sent: {sent}, already there: {dup}, '
        f'without GPS: {nogps}, no FIT file found: {missing}')


# === Minutes: steps and heart rate through the day ===

FIT_EPOCH = 631065600   # 1989-12-31, where FIT time starts


def monitoring(data, hr, counts):
    """Reads one monitoring file: heart rate into hr {minute: [bpm]}, step counters into counts."""
    import fitdecode
    last = None   # last full timestamp, FIT seconds
    serial = 0    # the device: two watches on one day each count from their own zero
    with fitdecode.FitReader(io.BytesIO(data), check_crc=fitdecode.CrcCheck.DISABLED,
                             error_handling=fitdecode.ErrorHandling.IGNORE) as fit:
        for frame in fit:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            if frame.name == 'file_id':
                if frame.get_value('type', fallback=None) != 'monitoring_b':
                    return False
                serial = frame.get_value('serial_number', fallback=0) or 0
                continue
            if frame.name != 'monitoring':
                continue
            t = frame.get_value('timestamp', fallback=None)
            if t is not None:
                last = int(t.timestamp()) - FIT_EPOCH
            else:
                t16 = frame.get_value('timestamp_16', fallback=None)
                if t16 is None or last is None:
                    continue
                last += (t16 - (last & 0xFFFF)) & 0xFFFF
            unix = last + FIT_EPOCH
            b = frame.get_value('heart_rate', fallback=None)
            if b and 25 <= b < 230:
                hr.setdefault(unix // 60 * 60, []).append(b)
            steps = frame.get_value('steps', fallback=None)
            kind = frame.get_value('activity_type', fallback=None)
            if steps is None and str(kind) in ('walking', 'running'):
                # Newer firmware sends the walking and running count as 'cycles' (half steps): the
                # FIT profile only names it 'steps' when the message says so itself.
                cycles = frame.get_value('cycles', fallback=None)
                steps = None if cycles is None else round(cycles * 2)
            if steps is not None and kind is not None:
                counts.add((unix, str(kind), int(steps), serial))
    return True


def minute_steps(counts):
    """Garmin counts steps per kind of movement, from local midnight on: per minute, the increase,
    spread over the minutes since the previous count."""
    import zoneinfo
    tz = zoneinfo.ZoneInfo('Europe/Brussels')
    per = collections.defaultdict(collections.Counter)   # (day, device) -> {minute: steps}
    prev = {}
    for unix, kind, cum, serial in sorted(counts):
        day = datetime.datetime.fromtimestamp(unix - 1, tz).date()   # the count at 00:00 closes the day before
        key = (day, kind, serial)
        out = per[(day, serial)]
        p_t, p_cum = prev.get(key, (None, 0))
        if p_t is None:
            midnight = int(datetime.datetime.combine(day, datetime.time(), tz).timestamp())
            p_t = max(midnight, unix - 3600)   # a day's first count: spread over at most the hour before
        delta = cum - p_cum if cum >= p_cum else cum
        prev[key] = (unix, cum)
        if delta <= 0:
            continue
        first, lastm = p_t // 60 * 60 + 60, unix // 60 * 60
        mins = list(range(first, lastm + 1, 60)) or [lastm]
        share, rest = divmod(delta, len(mins))
        for i, m in enumerate(mins):
            out[m] += share + (1 if i < rest else 0)
    # Two devices worn on one day would count the steps twice: keep the one that counted most.
    best = {}
    for (day, serial), mins in per.items():
        if day not in best or sum(mins.values()) > sum(best[day].values()):
            best[day] = mins
    total = collections.Counter()
    for mins in best.values():
        total.update(mins)
    return total


def send_minutes(args, z):
    hr, counts, files = {}, set(), 0
    for inner in members(z, r'DI-Connect-Uploaded-Files/.*\.zip$'):
        with zipfile.ZipFile(io.BytesIO(z.read(inner))) as fz:
            for n in fz.namelist():
                if not n.lower().endswith('.fit'):
                    continue
                try:
                    files += monitoring(fz.read(n), hr, counts)
                except Exception as e:
                    log(f'  {n}: {e}')
                if files and files % 2000 == 0:
                    log(f'  {files} monitoring files read')
    steps = minute_steps(counts)
    minutes = sorted(set(hr) | set(steps))
    rows = [[m, min(steps.get(m, 0), 255), round(sum(hr[m]) / len(hr[m])) if m in hr else 0, 0, None] for m in minutes]
    if rows:
        first = datetime.datetime.fromtimestamp(rows[0][0], datetime.timezone.utc).date()
        last = datetime.datetime.fromtimestamp(rows[-1][0], datetime.timezone.utc).date()
        log(f'monitoring files: {files}; minutes: {len(rows)} ({first} to {last}), with heart rate: {len(hr)}, '
            f'steps in them: {sum(r[1] for r in rows)}')
    for i in range(0, len(rows), 40000):
        post(args, '/health', {'source': 'garmin', 'minutes': rows[i:i + 40000]})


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
        if args.only == 'minutes':   # heavy (thousands of files, millions of minutes): only when asked
            send_minutes(args, z)


if __name__ == '__main__':
    main()
