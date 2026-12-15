// Ride statistics. Same rules as the Android app (RideStore.kt) for its 1-second
// recordings: GPS jumps over 150 m and gaps over 10 s (pauses) do not count towards
// distance or moving time. Imported files (Garmin "smart recording", Strava exports)
// often have a point every 10-60 s while moving: such a gap counts when the speed over
// it is plausible (walking to fast cycling), up to 2 minutes.

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

export function haversine(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const MAX_GAP_MS = 10000;
const MAX_JUMP_M = 150;
const MAX_SPARSE_MS = 120000;
const MIN_SPARSE_MS = 0.5;   // m/s: slower is standing still
const MAX_SPARSE_MS_SPEED = 30;   // m/s: faster is a GPS jump or a car

/**
 * points: [[tMs, lat, lon, ele], ...] sorted by time; hr: [[tMs, bpm], ...].
 * Returns totals plus per-point series for charts.
 */
export function activityStats(points, hr = []) {
  let distance = 0;
  let movingMs = 0;
  const dist = new Array(points.length).fill(0);   // cumulative distance per point
  const speed = new Array(points.length).fill(0);  // m/s, smoothed below
  for (let i = 1; i < points.length; i++) {
    const gap = points[i][0] - points[i - 1][0];
    let step = 0;
    if (gap > 0 && gap <= MAX_GAP_MS) {
      step = haversine(points[i - 1][1], points[i - 1][2], points[i][1], points[i][2]);
      if (step >= MAX_JUMP_M) step = 0;
      movingMs += gap;
      speed[i] = step / (gap / 1000);
    } else if (gap > MAX_GAP_MS && gap <= MAX_SPARSE_MS) {
      const d = haversine(points[i - 1][1], points[i - 1][2], points[i][1], points[i][2]);
      const v = d / (gap / 1000);
      if (v >= MIN_SPARSE_MS && v <= MAX_SPARSE_MS_SPEED) { step = d; movingMs += gap; speed[i] = v; }
    }
    distance += step;
    dist[i] = distance;
  }

  // Smooth speed over ~5 points; GPS speed per second is noisy.
  const smooth = speed.map((_, i) => {
    let s = 0, n = 0;
    for (let j = Math.max(1, i - 2); j <= Math.min(points.length - 1, i + 2); j++) { s += speed[j]; n++; }
    return n ? s / n : 0;
  });

  const ascent = ascentOf(points.map((p) => p[3]));
  const bpm = hr.map((h) => h[1]).filter((b) => b > 0);
  const durationS = Math.round(movingMs / 1000);
  const elapsedS = points.length > 1 ? Math.round((points[points.length - 1][0] - points[0][0]) / 1000) : 0;

  return {
    distanceM: distance,
    durationS,
    elapsedS,
    ascentM: ascent,
    avgSpeedMs: durationS > 0 ? distance / durationS : 0,
    maxSpeedMs: smooth.length ? Math.max(...smooth) : 0,
    avgHr: bpm.length ? Math.round(bpm.reduce((a, b) => a + b, 0) / bpm.length) : null,
    maxHr: bpm.length ? Math.max(...bpm) : null,
    series: { dist, speed: smooth },
  };
}

/**
 * Climbing in metres: every climb from a valley to a top, where ups and downs under
 * 3 m are treated as GPS altitude noise.
 */
export function ascentOf(eles, threshold = 3) {
  let total = 0;
  let base = null;   // lowest point of the current valley
  let top = null;    // highest point of the current climb
  let up = false;
  for (const e of eles) {
    if (e == null || !Number.isFinite(e)) continue;
    if (base === null) { base = top = e; continue; }
    if (up) {
      if (e > top) top = e;
      else if (top - e >= threshold) { total += top - base; base = top = e; up = false; }
    } else {
      if (e < base) base = e;
      else if (e - base >= threshold) { up = true; top = e; }
    }
  }
  if (up) total += top - base;
  return total;
}

/** Length of a route ([[lat, lon, ele], ...]) in metres. */
export function routeLength(points) {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += haversine(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  return d;
}

/** Seconds per heart-rate zone (Z1..Z5 = 50-60-70-80-90-100 % of max HR). */
export function hrZones(hr, maxHr) {
  const zones = [0, 0, 0, 0, 0];
  for (let i = 1; i < hr.length; i++) {
    const dt = (hr[i][0] - hr[i - 1][0]) / 1000;
    if (dt <= 0 || dt > 60) continue;   // ignore pauses
    const pct = hr[i - 1][1] / maxHr;
    if (pct < 0.5) continue;
    zones[Math.min(4, Math.floor((pct - 0.5) * 10))] += dt;
  }
  return zones.map(Math.round);
}

/** HR value per point (nearest sample within 30 s), for charts. */
export function hrPerPoint(points, hr) {
  const out = new Array(points.length).fill(null);
  if (!hr.length) return out;
  let j = 0;
  for (let i = 0; i < points.length; i++) {
    const t = points[i][0];
    while (j + 1 < hr.length && Math.abs(hr[j + 1][0] - t) <= Math.abs(hr[j][0] - t)) j++;
    if (Math.abs(hr[j][0] - t) < 30000) out[i] = hr[j][1];
  }
  return out;
}

/**
 * What kind of route, for the icons in the list: trip 'loop' | 'to' | 'target', and the junction
 * network ('rcn' | 'rwn') when it was planned over junctions. Older routes and GPX files: a loop
 * when start and end lie within 250 m of each other.
 */
export function routeKind({ source = '', n = 0, a = null, b = null }) {
  const m = /^plan-(loop|nodes|point|target)(?:-(rcn|rwn))?$/.exec(source || '');
  const net = m ? (m[2] || (m[1] === 'nodes' ? 'rcn' : null)) : null;
  if (n === 1 || (m && m[1] === 'target')) return { trip: 'target', net: null };
  if (m && m[1] === 'loop') return { trip: 'loop', net };
  const closed = a && b && routeLength([a, b]) < 250;
  return { trip: closed && !(m && m[1] !== 'loop') ? 'loop' : 'to', net };
}

/**
 * Several rides as one: all points and heart-rate samples in time order (a sample at the
 * same moment as one already taken is dropped, for rides that overlap). Name and sport
 * come from the earliest ride. list: [{ name, sport, points, hr }].
 */
export function mergeRides(list) {
  const rides = list.filter((r) => r.points && r.points.length)
    .sort((a, b) => a.points[0][0] - b.points[0][0]);
  if (!rides.length) return null;
  const byTime = (arrs) => {
    const all = arrs.flat().sort((a, b) => a[0] - b[0]);
    return all.filter((p, i) => i === 0 || p[0] !== all[i - 1][0]);
  };
  const first = rides[0];
  const base = String(first.name || '').replace(/ \(samengevoegd\)$/, '');
  return {
    sport: first.sport,
    name: base ? `${base} (samengevoegd)`.slice(0, 120) : '',
    points: byTime(rides.map((r) => r.points)),
    hr: byTime(rides.map((r) => r.hr || [])),
  };
}
