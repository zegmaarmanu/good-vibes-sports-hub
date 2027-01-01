// Stops on a route (tussenstops): a café or food place from the map layers, or a place you
// marked and named yourself. The route must pass them; the watch announces them.
import { PlanError } from './planner.js';

export const MAX_STOPS = 5;
const KINDS = new Set(['cafe', 'coffee', 'food', 'smoke', 'own']);
const R = 6371000;
const rad = Math.PI / 180;

export function distM(a, b) {
  const x = (b[1] - a[1]) * rad * Math.cos(((a[0] + b[0]) / 2) * rad);
  const y = (b[0] - a[0]) * rad;
  return Math.sqrt(x * x + y * y) * R;
}

/** Checks the stops from the planner: [{ lat, lon, name, kind, id? }], at most MAX_STOPS. */
export function cleanStops(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new PlanError('Ongeldige tussenstops.');
  if (raw.length > MAX_STOPS) throw new PlanError(`Hooguit ${MAX_STOPS} tussenstops.`);
  return raw.map((s) => {
    const lat = Number(s?.lat), lon = Number(s?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new PlanError('Ongeldige tussenstop.');
    const kind = KINDS.has(s.kind) ? s.kind : 'own';
    const name = String(s.name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || (kind === 'own' ? 'Tussenstop' : kind === 'smoke' ? 'Smokespot' : 'Café');
    const out = { name, kind, lat, lon };
    if (typeof s.id === 'string' && /^[nw]\d{1,15}$/.test(s.id)) out.id = s.id;
    return out;
  });
}

/**
 * Puts each stop into a list of points (first and last stay first and last) where it makes
 * the smallest detour, in straight lines. Returns [{ p: [lat, lon], stop? }].
 */
export function insertStops(points, stops) {
  const list = points.map((p) => ({ p: [+p[0], +p[1]] }));
  for (const stop of stops) {
    const q = [stop.lat, stop.lon];
    let best = 1, cost = Infinity;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1].p, b = list[i].p;
      const c = distM(a, q) + distM(q, b) - distM(a, b);
      if (c < cost) { cost = c; best = i; }
    }
    if (list.length < 2) list.push({ p: q, stop }); else list.splice(best, 0, { p: q, stop });
  }
  return list;
}

/**
 * Like insertStops, but keeps the stops in the order given (you dragged them in that order):
 * each goes where it makes the smallest detour, after the stop before it.
 */
export function insertStopsOrdered(points, stops) {
  const list = points.map((p) => ({ p: [+p[0], +p[1]] }));
  let after = 1;
  for (const stop of stops) {
    const q = [stop.lat, stop.lon];
    if (list.length < 2) { list.push({ p: q, stop }); after = list.length; continue; }
    let best = after, cost = Infinity;
    for (let i = after; i < list.length; i++) {
      const a = list[i - 1].p, b = list[i].p;
      const c = distM(a, q) + distM(q, b) - distM(a, b);
      if (c < cost) { cost = c; best = i; }
    }
    list.splice(best, 0, { p: q, stop });
    after = best + 1;
  }
  return list;
}

/**
 * The route as a list, in riding order: start, junctions and stops with the metres along the
 * route where you pass them, and the end. nodes: [{ ref, at }], stops: [{ name, kind, at }].
 * A junction at the start or end becomes part of it; a stop at a junction keeps both.
 */
export function itinerary({ lengthM, nodes = [], stops = [], loop = false }) {
  const items = [];
  for (const n of nodes) items.push({ type: 'node', ref: n.ref, at: Math.round(n.at) });
  for (const st of stops) items.push({ type: 'stop', name: st.name, kind: st.kind, at: Math.round(st.at) });
  items.sort((a, b) => a.at - b.at || (a.type === 'node' ? -1 : 1));
  const first = items[0] && items[0].type === 'node' && items[0].at < 60 ? items.shift() : null;
  const lastI = items.length - 1;
  const last = items[lastI] && items[lastI].type === 'node' && lengthM - items[lastI].at < 60 ? items.pop() : null;
  return [
    { type: 'start', ref: first ? first.ref : null, at: 0 },
    ...items,
    { type: 'end', ref: last ? last.ref : loop && first ? first.ref : null, at: Math.round(lengthM), loop },
  ];
}

/**
 * Takes out-and-back bits out of a loop: where the route rides into a street and comes back to
 * the same spot (a dead end, or a turn round a block) within maxM, that piece is cut. A piece
 * with one of your stops in it stays: there you wanted to go. points: [[lat, lon, ele], ...].
 */
export function removeSpurs(points, keep = [], maxM = 1500) {
  // Cutting one bit can bring the two ends of another together: repeat until nothing changes.
  let cur = points;
  for (let k = 0; k < 5; k++) {
    const next = cutSpursOnce(cur, keep, maxM);
    if (next.length === cur.length) return next;
    cur = next;
  }
  return cur;
}
function cutSpursOnce(points, keep, maxM) {
  if (points.length < 4) return points;
  const total = points.reduce((t, p, i) => (i ? t + distM(points[i - 1], p) : 0), 0);
  const limit = Math.min(maxM, total * 0.3);
  const kept = (a, b) => keep.some((s) => {
    for (let k = a; k <= b; k++) if (distM(points[k], [s.lat, s.lon]) < 60) return true;
    return false;
  });
  const out = [];
  let i = 0;
  while (i < points.length) {
    out.push(points[i]);
    // The furthest point within reach that is back at this spot.
    let len = 0, back = -1;
    for (let j = i + 1; j < points.length - 1; j++) {
      len += distM(points[j - 1], points[j]);
      if (len > limit) break;
      if (len > 40 && distM(points[i], points[j]) < 12) back = j;
    }
    if (back > 0 && !kept(i + 1, back)) i = back + 1; else i++;
  }
  return out;
}

/** Bearing from a to b in radians (0 = north, clockwise). */
export function bearing(a, b) {
  const y = (b[1] - a[1]) * Math.cos(((a[0] + b[0]) / 2) * rad);
  return Math.atan2(y, b[0] - a[0]);
}

/**
 * Order for a loop: points sorted by their direction from the centre, starting just after the
 * start and going round, so the loop does not cross itself.
 */
export function orderAround(center, start, items, posOf) {
  const a0 = bearing(center, start);
  const turn = (x) => ((bearing(center, posOf(x)) - a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  return [...items].sort((x, y) => turn(x) - turn(y));
}

/** Direction from the start towards the middle of the stops (radians), or null without stops. */
export function towardsStops(start, stops) {
  if (!stops.length) return null;
  const c = [stops.reduce((t, s) => t + s.lat, 0) / stops.length, stops.reduce((t, s) => t + s.lon, 0) / stops.length];
  return distM(start, c) < 20 ? null : bearing(start, c);
}

/**
 * Where the route passes each stop, in the order given: metres along the route at the point
 * closest to the stop, never before the previous stop. Returns the stops with at (metres) and
 * off (metres from the route at that point).
 */
export function stopsAlong(points, stops) {
  if (!stops.length || points.length < 2) return stops.map((s) => ({ ...s, at: 0, off: 0 }));
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + distM(points[i - 1], points[i]));
  let from = 0;
  return stops.map((s) => {
    const q = [s.lat, s.lon];
    let bi = from, bd = Infinity;
    for (let i = from; i < points.length; i++) {
      const d = distM(points[i], q);
      if (d < bd) { bd = d; bi = i; }
    }
    from = bi;
    return { ...s, at: Math.round(cum[bi]), off: Math.round(bd) };
  });
}

/**
 * The order of the stops along a planned route (they may have been sorted around a loop):
 * by where the route passes closest. Used when the planner reorders them.
 */
export function sortAlong(points, stops) {
  const at = stops.map((s) => {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < points.length; i++) { const d = distM(points[i], [s.lat, s.lon]); if (d < bd) { bd = d; bi = i; } }
    return bi;
  });
  return stops.map((s, i) => [s, at[i]]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
}

/**
 * Metres of a route that ride over road it already rode (back the same way, or the same stretch
 * twice), sampled every ~20 m. Close parallel streets within ~18 m count too; a crossing does not
 * add up to much. points: [[lat, lon, ...], ...].
 */
export function retraced(points, stepM = 20, nearM = 18) {
  const samples = [];   // [lat, lon, metres from the start]
  let along = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], d = distM(a, b);
    for (let s = samples.length ? (samples[samples.length - 1][2] + stepM - along) : 0; s < d; s += stepM) {
      const t = d ? s / d : 0;
      samples.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, along + s]);
    }
    along += d;
  }
  const cell = 0.0004, grid = new Map(), key = (la, lo) => `${Math.floor(la / cell)},${Math.floor(lo / cell * 0.63)}`;
  let again = 0;
  for (const p of samples) {
    let hit = false;
    const ci = Math.floor(p[0] / cell), cj = Math.floor(p[1] / cell * 0.63);
    for (let di = -1; di <= 1 && !hit; di++) for (let dj = -1; dj <= 1 && !hit; dj++) {
      for (const q of grid.get(`${ci + di},${cj + dj}`) || []) {
        // Only what was ridden a while ago: the stretch just behind you is always near.
        if (p[2] - q[2] > 150 && distM(p, q) < nearM) { hit = true; break; }
      }
    }
    if (hit) again += stepM;
    const k = key(p[0], p[1]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(p);
  }
  return Math.min(again, along);
}
