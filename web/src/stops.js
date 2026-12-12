// Stops on a route (tussenstops): a café or food place from the map layers, or a place you
// marked and named yourself. The route must pass them; the watch announces them.
import { PlanError } from './planner.js';

export const MAX_STOPS = 5;
const KINDS = new Set(['cafe', 'coffee', 'food', 'own']);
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
    const name = String(s.name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || (kind === 'own' ? 'Tussenstop' : 'Café');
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
