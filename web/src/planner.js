// Route planning: openrouteservice computes the route, the Overpass API (OpenStreetMap)
// gives the junctions of the walking and cycling node networks (knooppunten).
// The API key stays on the server (ORS_API_KEY); the phone and browser never see it.

import { orderAround, towardsStops, retraced } from './stops.js';

const ORS_URL = (process.env.ORS_URL || 'https://api.heigit.org/openrouteservice').replace(/\/$/, '');
const OVERPASS_URL = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const UA = 'GoodVibesSportsHUB/1.0 (route planner)';
const NOMINATIM_URL = (process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
const PHOTON_URL = (process.env.PHOTON_URL || 'https://photon.komoot.io').replace(/\/$/, '');
const geoCache = new Map();   // query -> { at, list }
let lastGeo = 0;

/** openrouteservice profiles, in the order shown. */
export const PROFILES = {
  'cycling-regular': 'Fiets',
  'cycling-road': 'Racefiets',
  'cycling-mountain': 'Mountainbike',
  'cycling-electric': 'E-bike',
  'foot-walking': 'Wandelen',
  'foot-hiking': 'Trektocht',
};
/** What the planner form offers: sport and surface; together they pick the profile. */
export const SPORTS = { bike: 'Fiets', ebike: 'E-bike', walk: 'Wandelen' };
export const SURFACES = { paved: 'Verhard', mixed: 'Gemengd', offroad: 'Offroad' };
const PROFILE_OF = {
  bike:  { paved: 'cycling-road', mixed: 'cycling-regular',  offroad: 'cycling-mountain' },
  ebike: { paved: 'cycling-road', mixed: 'cycling-electric', offroad: 'cycling-mountain' },
  walk:  { paved: 'foot-walking', mixed: 'foot-walking',     offroad: 'foot-hiking' },
};
/**
 * openrouteservice profile for a sport and surface. "paved" picks the road-bike profile,
 * which keeps to paved roads; "offroad" the mountain-bike or hiking profile, which takes
 * dirt roads and paths. Walking has no paved-only profile in openrouteservice.
 */
export function profileFor(sport, surface) {
  return PROFILE_OF[SPORTS[sport] ? sport : 'bike'][SURFACES[surface] ? surface : 'mixed'];
}
/** Short name of a planned route, e.g. "Fiets offroad". */
export function sportLabel(sport, surface) {
  const s = SPORTS[sport] || SPORTS.bike;
  return surface === 'offroad' ? `${s} offroad` : surface === 'paved' ? `${s} verhard` : s;
}

/** Node networks: rcn = cycling (fietsknooppunten), rwn = walking (wandelknooppunten). */
export const NETWORKS = { rcn: 'Fietsknooppunten', rwn: 'Wandelknooppunten' };

export const plannerConfigured = () => !!process.env.ORS_API_KEY;

export class PlanError extends Error {}
/** openrouteservice takes no more requests for now: retryS says when to try again. */
export class BusyError extends PlanError {
  constructor(retryS) { super('Even te veel routes na elkaar berekend.'); this.retryS = retryS; }
}

// The free openrouteservice plan allows a limited number of requests a minute (and 2000 a day).
// Trying other lengths, sides and surfaces asks the same thing often, so answers are kept a while,
// and the count of the last minute says when to stop trying for something better.
const ORS_PER_MIN = Number(process.env.ORS_PER_MIN) || 38;
const MINUTE = 60_000, ROUTE_TTL = 3600_000;
const routeCache = new Map();   // request -> { at, plan: Promise }
let sent = [], busyUntil = 0;
/** Requests to openrouteservice still free in this minute. */
export function orsRoom(now = Date.now()) {
  if (now < busyUntil) return 0;
  sent = sent.filter((t) => now - t < MINUTE);
  return Math.max(0, ORS_PER_MIN - sent.length);
}
function busySeconds(now = Date.now()) {
  const until = now < busyUntil ? busyUntil : sent.length ? sent[0] + MINUTE : now;
  return Math.min(Math.max(Math.ceil((until - now) / 1000), 5), 60);
}
/** For tests: forget the kept answers and the count. */
export function resetOrs() { routeCache.clear(); sent = []; busyUntil = 0; }
/** A better try for a route that is already there: none when the minute is used up. */
async function tryMore(best, plan) {
  try { return await plan(); } catch (e) { if (best && e instanceof BusyError) return null; throw e; }
}

const validLatLon = (p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1])
  && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

/**
 * Plans a route. points: [[lat, lon], ...] (2-50; 1 for a round trip with roundTripKm).
 * Returns { points: [[lat, lon, ele], ...], distanceM }.
 */
export async function planRoute({ profile, points, roundTripKm = 0, seed = 0, alternatives = 0 }, fetchImpl = fetch) {
  // "+flat" behind a profile: avoid climbs where the profile can (cycling only).
  const flat = String(profile).endsWith('+flat');
  if (flat) profile = profile.slice(0, -5);
  if (!plannerConfigured()) throw new PlanError('De routeplanner is nog niet ingesteld (ORS_API_KEY ontbreekt).');
  if (!PROFILES[profile]) throw new PlanError('Onbekende soort route.');
  if (!Array.isArray(points) || !points.every(validLatLon)) throw new PlanError('Ongeldige punten.');
  const round = roundTripKm > 0;
  if (round ? points.length < 1 : points.length < 2) throw new PlanError(round ? 'Kies een vertrekpunt.' : 'Kies minstens een vertrek- en eindpunt.');
  if (points.length > 50) throw new PlanError('Maximaal 50 punten.');
  const body = {
    coordinates: (round ? points.slice(0, 1) : points).map((p) => [+p[1], +p[0]]),
    elevation: true,
    instructions: false,
    extra_info: ['surface', 'waytype'],
  };
  if (round) body.options = { round_trip: { length: Math.min(Math.max(roundTripKm, 1), 200) * 1000, points: 5, seed: seed | 0 } };
  if (flat && profile.startsWith('cycling-')) body.options = { ...body.options, profile_params: { weightings: { steepness_difficulty: 0 } } };
  if (alternatives > 1 && !round && points.length === 2) body.alternative_routes = { target_count: Math.min(alternatives, 3), share_factor: 0.6, weight_factor: 1.6 };
  const text = JSON.stringify(body), key = profile + text;
  const hit = routeCache.get(key);
  if (hit && Date.now() - hit.at < ROUTE_TTL) return hit.plan;
  const plan = askOrs(profile, text, fetchImpl);
  if (routeCache.size >= 200) routeCache.delete(routeCache.keys().next().value);
  const entry = { at: Date.now(), plan };
  routeCache.set(key, entry);
  // A failed request is not an answer to keep.
  plan.catch(() => { if (routeCache.get(key) === entry) routeCache.delete(key); });
  return plan;
}

async function askOrs(profile, body, fetchImpl) {
  if (orsRoom() < 1) throw new BusyError(busySeconds());
  sent.push(Date.now());
  const res = await fetchImpl(`${ORS_URL}/v2/directions/${profile}/geojson`, {
    method: 'POST',
    headers: { authorization: process.env.ORS_API_KEY, 'content-type': 'application/json', accept: 'application/geo+json', 'user-agent': UA },
    body,
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = data?.error?.message || data?.error || `HTTP ${res.status}`;
    if (res.status === 429 || /rate limit/i.test(String(msg))) {
      // The day is used up as well: waiting half a minute does not help then.
      if (res.headers.get('x-ratelimit-remaining') === '0' && Number(res.headers.get('x-ratelimit-limit')) > 500) throw new PlanError('De routeplanner heeft zijn aantal routes voor vandaag bereikt. Morgen kan het weer; routes over knooppunten kunnen nu wel nog.');
      busyUntil = Date.now() + Math.min(Math.max(Number(res.headers.get('retry-after')) || 30, 5), 60) * 1000;
      throw new BusyError(busySeconds());
    }
    throw new PlanError(`De routeplanner gaf een fout: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  const [first, ...rest] = (data?.features || []).map(routeOf).filter(Boolean);
  if (!first) throw new PlanError('Geen route gevonden tussen die punten.');
  return rest.length ? { ...first, others: rest } : first;
}

function routeOf(f) {
  const coords = f?.geometry?.coordinates || [];
  if (coords.length < 2) return null;
  return {
    points: coords.map((c) => [c[1], c[0], Number.isFinite(c[2]) ? c[2] : 0]),
    distanceM: f.properties?.summary?.distance || 0,
    surface: surfaceSplit(coords, f.properties?.extras),
  };
}

// openrouteservice surface codes (extra_info "surface") and way types ("waytype").
const PAVED = new Set([1, 3, 4, 5, 6, 7, 14, 18]);          // paved, asphalt, concrete, cobbles, metal, wood, paving stones, grass paver
const UNPAVED = new Set([2, 8, 9, 10, 11, 12, 13, 15, 16, 17]); // unpaved, gravel kinds, dirt, ground, ice, sand, woodchips, grass
const PAVED_WAYS = new Set([1, 2, 3, 6]);                    // state road, road, street, cycleway: almost always paved here
const UNPAVED_WAYS = new Set([4, 5, 7, 8]);                  // path, track, footway, steps

/**
 * Metres paved, unpaved and unknown along a route, from openrouteservice's extras. Where
 * OpenStreetMap has no surface (a third to half of the roads in Flanders), the way type decides:
 * roads, streets and cycleways count as paved, tracks and paths as unpaved.
 */
export function surfaceSplit(coords, extras) {
  const out = { paved: 0, unpaved: 0, unknown: 0 };
  const sv = extras?.surface?.values, wv = extras?.waytype?.values;
  if (!Array.isArray(sv) || coords.length < 2) return null;
  const segLen = [];
  for (let i = 1; i < coords.length; i++) segLen.push(distM([coords[i - 1][1], coords[i - 1][0]], [coords[i][1], coords[i][0]]));
  const way = new Array(coords.length).fill(0);
  for (const [a, b, v] of wv || []) for (let i = a; i < b; i++) way[i] = v;
  for (const [a, b, v] of sv) {
    for (let i = a; i < b && i < segLen.length; i++) {
      const k = PAVED.has(v) ? 'paved' : UNPAVED.has(v) ? 'unpaved'
        : PAVED_WAYS.has(way[i]) ? 'paved' : UNPAVED_WAYS.has(way[i]) ? 'unpaved' : 'unknown';
      out[k] += segLen[i];
    }
  }
  return out;
}

// Junction cache: per 0.1° tile and network, a day long.
const nodeCache = new Map();
const DAY = 24 * 3600 * 1000;

/** Junctions of a node network inside a bounding box: [{ ref, lat, lon }]. */
let nodeSource = null;
/** Own copy of the junctions (see nodes.js); networkNodes falls back to Overpass without one. */
export function setNodeSource(fn) { nodeSource = fn; }

export async function networkNodes({ net, south, west, north, east, maxSpan = 0.4 }, fetchImpl = fetch) {
  if (!NETWORKS[net]) throw new PlanError('Onbekend netwerk.');
  const b = [south, west, north, east].map(Number);
  if (!b.every(Number.isFinite) || b[0] >= b[2] || b[1] >= b[3]) throw new PlanError('Ongeldig gebied.');
  if (b[2] - b[0] > maxSpan || b[3] - b[1] > maxSpan * 1.5) throw new PlanError('Zoom verder in om de knooppunten te zien.');
  // Snap outwards to 0.1° tiles so nearby views share the cache.
  const s = Math.floor(b[0] * 10) / 10, w = Math.floor(b[1] * 10) / 10;
  const n = Math.ceil(b[2] * 10) / 10, e = Math.ceil(b[3] * 10) / 10;
  const key = `${net}:${s},${w},${n},${e}`;
  const hit = nodeCache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.nodes;

  const local = nodeSource ? await nodeSource({ net, south: s, west: w, north: n, east: e }) : null;
  if (local) return local;

  const q = `[out:json][timeout:25];node["${net}_ref"](${s},${w},${n},${e});out;`;
  const res = await fetchImpl(OVERPASS_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
    body: new URLSearchParams({ data: q }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new PlanError(`Knooppunten ophalen lukte niet (HTTP ${res.status}). Probeer het zo opnieuw.`);
  const data = await res.json();
  const nodes = (data.elements || [])
    .filter((el) => el.type === 'node' && el.tags?.[`${net}_ref`])
    .map((el) => ({ ref: String(el.tags[`${net}_ref`]).slice(0, 8), lat: el.lat, lon: el.lon }));
  if (nodeCache.size > 300) nodeCache.delete(nodeCache.keys().next().value);
  nodeCache.set(key, { at: Date.now(), nodes });
  return nodes;
}

const R_EARTH = 6371000;
function offset([lat, lon], distM, bearingRad) {
  const dLat = (distM * Math.cos(bearingRad)) / R_EARTH;
  const dLon = (distM * Math.sin(bearingRad)) / (R_EARTH * Math.cos((lat * Math.PI) / 180));
  return [lat + (dLat * 180) / Math.PI, lon + (dLon * 180) / Math.PI];
}
function distM(a, b) {
  const x = ((b[1] - a[1]) * Math.PI / 180) * Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180);
  const y = (b[0] - a[0]) * Math.PI / 180;
  return Math.sqrt(x * x + y * y) * R_EARTH;
}

/**
 * Round trip of about km kilometres over a junction network (rcn = cycling, rwn = walking),
 * starting and ending at start. Picks junctions on a circle through the start (direction
 * from seed), lets openrouteservice ride between them, and corrects the circle once when
 * the length is off by more than 15 %. Returns { points, distanceM, refs }.
 */
export async function planNodeLoop({ net, start, km, seed = 0, heading = null, surface = 'mixed' }, fetchImpl = fetch) {
  if (!NETWORKS[net]) throw new PlanError('Onbekend netwerk.');
  if (!validLatLon(start)) throw new PlanError('Kies een vertrekpunt.');
  const target = Math.min(Math.max(Number(km) || 0, 3), net === 'rwn' ? 60 : 150) * 1000;
  const profile = profileFor(net === 'rwn' ? 'walk' : 'bike', surface);
  const s0 = [+start[0], +start[1]];
  const dir = loopDir(heading, seed);                       // chosen direction, or one from the seed
  let radius = target / (2 * Math.PI * 1.3);                 // roads are ~30 % longer than the circle
  let best = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const center = offset(s0, radius, dir);
    const box = [offset(center, radius * 1.5, Math.PI)[0], offset(center, radius * 1.5, -Math.PI / 2)[1],
      offset(center, radius * 1.5, 0)[0], offset(center, radius * 1.5, Math.PI / 2)[1]];
    const nodes = await networkNodes({ net, south: box[0], west: box[1], north: box[2], east: box[3], maxSpan: 1.2 }, fetchImpl);
    const n = Math.min(Math.max(Math.round(target / 3500), 3), 14);
    const back = dir + Math.PI;                              // direction from the centre to the start
    const picked = [];
    for (let i = 1; i < n; i++) {
      const p = offset(center, radius, back + (2 * Math.PI * i) / n);
      let near = null, nd = Infinity;
      for (const nd0 of nodes) {
        const d = distM(p, [nd0.lat, nd0.lon]);
        if (d < nd) { nd = d; near = nd0; }
      }
      if (near && nd < radius * 0.6 && !picked.some((q) => q.ref === near.ref && q.lat === near.lat)) picked.push(near);
    }
    if (picked.length < 2) throw new PlanError('Te weinig knooppunten in de buurt voor zo\'n rondje. Kies een ander vertrekpunt of een andere lengte.');
    const plan = await tryMore(best, () => planRoute({ profile, points: [s0, ...picked.map((q) => [q.lat, q.lon]), s0] }, fetchImpl));
    if (!plan) break;
    const result = { ...plan, refs: picked.map((q) => q.ref) };
    if (!best || Math.abs(result.distanceM - target) < Math.abs(best.distanceM - target)) best = result;
    const ratio = result.distanceM / target;
    if (ratio > 0.85 && ratio < 1.15) break;
    radius *= target / Math.max(result.distanceM, 1);
  }
  return best;
}

function loopDir(heading, seed) {
  const h = Number(heading);
  if (heading !== null && heading !== '' && heading !== undefined && Number.isFinite(h)) return ((h + (((seed % 5) + 5) % 5 - 2) * 12) * Math.PI) / 180;
  return (((seed * 137) % 360) * Math.PI) / 180;
}

/**
 * Round trip along ordinary roads in a chosen direction: openrouteservice's own round trip
 * cannot be steered, so this rides via three points on a circle on that side of the start.
 */
/**
 * How far a route is from what was asked: metres off the wanted length, plus every metre it rides
 * back over road it already rode, counted three times (nobody wants to ride the same road twice).
 */
export function routeCost(plan, target) {
  if (plan.again === undefined) plan.again = retraced(plan.points);
  return Math.abs(plan.distanceM - target) + 3 * plan.again;
}
const better = (plan, best, target) => !best || routeCost(plan, target) < routeCost(best, target);

/** A loop without out-and-back bits, with its length counted again. */
async function tidyLoop(planP, keep = []) {
  const { removeSpurs, distM } = await import('./stops.js');
  const plan = await planP;
  const points = removeSpurs(plan.points, keep);
  if (points.length === plan.points.length) return plan;
  let d = 0;
  for (let i = 1; i < points.length; i++) d += distM(points[i - 1], points[i]);
  return { ...plan, points, distanceM: Math.round(d) };
}

export async function planDirectedLoop({ profile, start, km, heading, seed = 0 }, fetchImpl = fetch) {
  if (!validLatLon(start)) throw new PlanError('Kies een vertrekpunt.');
  const target = Math.min(Math.max(Number(km) || 0, 1), 200) * 1000;
  const dir = loopDir(heading, seed);
  const s0 = [+start[0], +start[1]];
  let radius = target / (2 * Math.PI * 1.3), best = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const center = offset(s0, radius, dir);
    const via = [1, 2, 3].map((i) => offset(center, radius, dir + Math.PI + (2 * Math.PI * i) / 4));
    // Measured without the bits it would ride in and out of a dead end, so the length still fits.
    const plan = await tryMore(best, () => tidyLoop(planRoute({ profile, points: [s0, ...via, s0] }, fetchImpl)));
    if (!plan) break;
    if (better(plan, best, target)) best = plan;
    const ratio = plan.distanceM / target;
    if (ratio > 0.85 && ratio < 1.15) break;
    radius *= target / Math.max(plan.distanceM, 1);
  }
  return best;
}

/**
 * Round trip along ordinary roads that passes the chosen stops (cafés, own stops). Without a
 * chosen direction the loop leans towards the stops. The stops are fixed; points on a circle
 * fill the loop up to the wanted length. When the stops alone make a longer loop, that loop is
 * the answer and minKm says so.
 */
export async function planLoopVia({ profile, start, km, heading = null, seed = 0, stops, ordered = false }, fetchImpl = fetch) {
  if (!validLatLon(start)) throw new PlanError('Kies een vertrekpunt.');
  const target = Math.min(Math.max(Number(km) || 0, 1), 200) * 1000;
  const s0 = [+start[0], +start[1]];
  const stopPts = stops.map((s) => [s.lat, s.lon]);
  const free = heading === null || heading === undefined || heading === '' || !Number.isFinite(Number(heading));
  const lean = towardsStops(s0, stops);
  const dir = free && lean !== null ? lean + ((((seed % 5) + 5) % 5) - 2) * 0.2 : loopDir(heading, seed);
  // The shortest loop past the stops first: if that is already long enough, it is the loop.
  const center0 = [(s0[0] + stopPts.reduce((t, p) => t + p[0], 0)) / (stopPts.length + 1), (s0[1] + stopPts.reduce((t, p) => t + p[1], 0)) / (stopPts.length + 1)];
  // Put in an order by hand (the route list): the stops keep it; the fill points around the loop
  // keep their places between them.
  const keep = (list) => { let k = 0; return list.map((p) => (stopPts.includes(p) ? stopPts[k++] : p)); };
  const bare = ordered ? stopPts.slice() : orderAround(center0, s0, stopPts, (p) => p);
  const min = await planRoute({ profile, points: [s0, ...bare, s0] }, fetchImpl);
  if (min.distanceM >= target * 0.9) return { ...min, minKm: Math.round(min.distanceM / 1000) };
  let radius = target / (2 * Math.PI * 1.3), best = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const center = offset(s0, radius, dir);
    // Fillers on the circle, but none right next to a stop (that would ride back and forth).
    const fill = [1, 2, 3].map((i) => offset(center, radius, dir + Math.PI + (2 * Math.PI * i) / 4))
      .filter((f) => stopPts.every((p) => distM(f, p) > radius * 0.5));
    const around = orderAround(center, s0, [...stopPts, ...fill], (p) => p);
    const via = ordered ? keep(around) : around;
    const plan = await tryMore(best || min, () => tidyLoop(planRoute({ profile, points: [s0, ...via, s0] }, fetchImpl), stops));
    if (!plan) break;
    if (better(plan, best, target)) best = plan;
    const ratio = plan.distanceM / target;
    if (ratio > 0.85 && ratio < 1.15) break;
    radius *= target / Math.max(plan.distanceM, 1);
  }
  if (!best) return min;
  return better(min, best, target) ? min : best;
}

/**
 * Somewhere else, but longer than the shortest way (a nicer or longer ride): the longest leg
 * bends out to one side over three points on an arc, wide enough for about km kilometres.
 * At or under the shortest way (+10 %) the shortest way is the answer. The side follows the seed.
 */
export async function planLongerTo({ profile, points, km, seed = 0, heading = null }, fetchImpl = fetch) {
  const dir = heading === null || heading === undefined || heading === '' || !Number.isFinite(Number(heading)) ? null : Number(heading);
  const pts = (points || []).map((p) => [+p[0], +p[1]]);
  let target = Math.min(Math.max(Number(km) || 0, 1), 300) * 1000;
  const shortest = await planRoute({ profile, points: pts }, fetchImpl);
  // A chosen direction at the shortest length: a third longer, so there is room to go that way.
  if (dir !== null && target <= shortest.distanceM * 1.1) target = shortest.distanceM * 1.3;
  if (pts.length < 2 || target <= shortest.distanceM * 1.1) return shortest;
  // The leg that bends: the longest straight one.
  let leg = 0;
  for (let i = 1; i < pts.length - 1; i++) if (distM(pts[i], pts[i + 1]) > distM(pts[leg], pts[leg + 1])) leg = i;
  const a = pts[leg], b = pts[leg + 1], d = Math.max(distM(a, b), 200);
  const extra = target - shortest.distanceM;                  // what the bend has to add
  const road = Math.max(shortest.distanceM / Math.max(distM(pts[0], pts[pts.length - 1]), 1), 1.1);
  const legRoad = d * Math.min(road, 1.6);
  const bearing = Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]);
  // The bend goes to the side of the chosen direction (0 = north, clockwise), else the seed picks.
  const side = dir !== null ? (Math.cos(bearing + Math.PI / 2 - dir * Math.PI / 180) >= 0 ? 1 : -1) : seed % 2 ? -1 : 1;
  // Half an ellipse: half the extra length over the road factor gives the first guess of the bulge.
  const halfP = (legRoad + extra) / Math.min(road, 1.6);       // wanted length of the half ellipse in a straight line
  let h = Math.max(halfP / (Math.PI / 2 * 1.75), d / 4);
  if (h * 0.75 < d / 2) h = Math.max(halfP / (Math.PI / 2) - d / 2, d / 4);
  let best = shortest;
  // The bend is at least about as wide as it is deep: a thin tongue rides out and back on
  // neighbouring (or the same) roads. When the leg is short, the bend starts behind a and ends past b.
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const arc = (h, ts, tilt) => {
    const w = Math.max(d / 2, h * 0.75);
    return ts.map((t) => {
      const along = offset(mid, (t - 0.5) * 2 * w, bearing);
      return offset(along, h * Math.sin(Math.PI * t), bearing + side * (Math.PI / 2 + tilt));
    });
  };
  const ride = (via) => tryMore(best, () => tidyLoop(planRoute({ profile, points: [...pts.slice(0, leg + 1), ...via, ...pts.slice(leg + 1)] }, fetchImpl), pts.map((p) => ({ lat: p[0], lon: p[1] }))));
  const good = (plan) => plan.distanceM / target > 0.9 && plan.distanceM / target < 1.1 && plan.again < plan.distanceM * 0.05;
  for (let attempt = 0; attempt < 3; attempt++) {
    const plan = await ride(arc(h, [0.25, 0.5, 0.75], 0));
    if (!plan) break;
    if (better(plan, best, target)) best = plan;
    if (good(plan)) break;
    // The bulge grows faster than the length: correct a bit more than the ratio.
    h *= Math.min(Math.max((target / Math.max(plan.distanceM, 1)) ** 1.5, 0.4), 3);
  }
  // Still riding a stretch twice (a via point behind a river or in a dead end): the same bulge
  // leaning forward and backward finds other roads. Only with requests to spare this minute.
  if (best !== shortest && !good(best)) {
    const hb = h;
    for (const tilt of [0.35, -0.35]) {
      if (orsRoom() < 10) break;
      const plan = await ride(arc(hb, [0.2, 0.5, 0.8], tilt));
      if (!plan) break;
      if (better(plan, best, target)) best = plan;
      if (good(best)) break;
    }
  }
  return best;
}

// --- as flat as possible ---------------------------------------------------------------

/**
 * The flattest of a few routes: metres climbed, plus a price for being off the wanted length (a
 * round trip, targetM) or longer than the shortest one (somewhere else), and for riding back over
 * the same road. Routes without heights (ascentM null) only win when no route has them.
 */
export function flattest(plans, targetM = 0) {
  const short = Math.min(...plans.map((p) => p.distanceM));
  const cost = (p) => {
    const again = p.again === undefined ? (p.again = retraced(p.points)) : p.again;
    const length = targetM > 0 ? Math.max(0, Math.abs(p.distanceM - targetM) - 0.12 * targetM) * 0.02 : (p.distanceM - short) * 0.008;
    return (p.ascentM === null ? 1e6 : p.ascentM) + length + again * 0.02;
  };
  return plans.reduce((best, p) => (cost(p) < cost(best) ? p : best));
}

/**
 * Heights for a route over the junction network, which has none of its own: openrouteservice
 * rides past up to 48 points of it and each point takes the height of the nearest spot on that ride.
 * Returns the points with heights, or null when the ride differs too much to trust.
 */
export async function withHeights({ points, distanceM }, profile, fetchImpl = fetch) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + distM(points[i - 1], points[i]));
  const total = cum[cum.length - 1], n = Math.min(48, Math.max(2, Math.round(total / 400)));
  const via = [];
  for (let k = 0, i = 0; k < n; k++) {
    while (i < points.length - 1 && cum[i] < (total * k) / (n - 1)) i++;
    via.push([points[i][0], points[i][1]]);
  }
  const ride = await planRoute({ profile, points: via }, fetchImpl);
  if (Math.abs(ride.distanceM - distanceM) > 0.25 * distanceM) return null;
  const rc = [0];
  for (let i = 1; i < ride.points.length; i++) rc.push(rc[i - 1] + distM(ride.points[i - 1], ride.points[i]));
  const rt = rc[rc.length - 1] || 1, slack = Math.max(800, rt * 0.08);
  let lo = 0;
  return points.map((p, i) => {
    // Only the ride's piece around the same distance: a loop passes the same place more than once.
    const at = (cum[i] / (total || 1)) * rt;
    while (lo < rc.length - 1 && rc[lo] < at - slack) lo++;
    let best = ride.points[lo], bd = Infinity;
    for (let j = lo; j < rc.length && rc[j] <= at + slack; j++) { const d = distM(p, ride.points[j]); if (d < bd) { bd = d; best = ride.points[j]; } }
    return [p[0], p[1], best[2]];
  });
}

/**
 * Address search (OpenStreetMap Nominatim): [{ name, lat, lon }], at most 6.
 * Results lean towards the map view (viewbox) without being limited to it. Cached 24 h;
 * at most one request per second to the public service, as its usage policy asks.
 */
export async function searchAddress({ q, south, west, north, east }, fetchImpl = fetch) {
  const text = String(q || '').trim().slice(0, 200);
  if (text.length < 3) throw new PlanError('Typ minstens 3 tekens.');
  const box = [west, north, east, south].map(Number);
  const key = text.toLowerCase() + '|' + (box.every(Number.isFinite) ? box.map((v) => v.toFixed(1)).join(',') : '');
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.list;
  const wait = lastGeo + 1000 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastGeo = Date.now();
  const qs = new URLSearchParams({ q: text, format: 'jsonv2', limit: '6', addressdetails: '0', 'accept-language': 'nl' });
  if (box.every(Number.isFinite)) qs.set('viewbox', box.join(','));
  const res = await fetchImpl(`${NOMINATIM_URL}/search?${qs}`, { headers: { 'user-agent': UA, accept: 'application/json' } });
  if (!res.ok) throw new Error(`nominatim ${res.status}`);
  const list = (await res.json()).map((r) => ({ name: String(r.display_name || '').slice(0, 160), lat: Number(r.lat), lon: Number(r.lon) }))
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon));
  if (geoCache.size > 500) geoCache.clear();
  geoCache.set(key, { at: Date.now(), list });
  return list;
}

/**
 * Suggestions while typing (Photon by Komoot, OpenStreetMap data; Nominatim does not allow
 * search-as-you-type): [{ name, lat, lon }], at most 6, leaning towards the map centre.
 * Cached 24 h. A failing Photon gives an empty list: the "Zoek" button still uses Nominatim.
 */
export async function suggestAddress({ q, lat, lon, zoom }, fetchImpl = fetch) {
  const text = String(q || '').trim().slice(0, 120);
  if (text.length < 3) return [];
  const at = [Number(lat), Number(lon)];
  const near = at.every(Number.isFinite) && Math.abs(at[0]) <= 90 && Math.abs(at[1]) <= 180;
  const key = 's|' + text.toLowerCase() + '|' + (near ? at.map((v) => v.toFixed(1)).join(',') : '');
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.list;
  const qs = new URLSearchParams({ q: text, limit: '10' });
  if (near) {
    qs.set('lat', at[0].toFixed(4)); qs.set('lon', at[1].toFixed(4));
    const z = Math.round(Number(zoom));
    if (z >= 1 && z <= 18) qs.set('zoom', String(z));
  }
  let list = [];
  try {
    const res = await fetchImpl(`${PHOTON_URL}/api/?${qs}`, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const body = await res.json();
    const seen = new Set();
    for (const f of body.features || []) {
      const [x, y] = (f.geometry && f.geometry.coordinates) || [];
      const name = photonLabel(f.properties || {});
      if (!Number.isFinite(x) || !Number.isFinite(y) || !name || seen.has(name)) continue;
      seen.add(name);
      list.push({ name, lat: y, lon: x });
    }
    // Photon only leans towards the map: what lies within 75 km comes first, in Photon's order.
    if (near) {
      const far = (r) => Math.hypot(r.lat - at[0], (r.lon - at[1]) * Math.cos(at[0] * Math.PI / 180)) * 111 > 75;
      list = [...list.filter((r) => !far(r)), ...list.filter(far)];
    }
    list = list.slice(0, 6);
  } catch { return []; }
  if (geoCache.size > 500) geoCache.clear();
  geoCache.set(key, { at: Date.now(), list });
  return list;
}

/**
 * A short name for a tapped spot (Photon reverse search): "Kerkstraat 12, Gentbrugge", or the
 * name of what is there. '' when nothing is known or Photon fails. Cached 24 h per ~10 m.
 */
export async function nameAt({ lat, lon }, fetchImpl = fetch) {
  const at = [Number(lat), Number(lon)];
  if (!at.every(Number.isFinite) || Math.abs(at[0]) > 90 || Math.abs(at[1]) > 180) return '';
  const key = 'r|' + at.map((v) => v.toFixed(4)).join(',');
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.list;
  let name = '';
  try {
    const qs = new URLSearchParams({ lat: at[0].toFixed(5), lon: at[1].toFixed(5), limit: '1', radius: '0.15' });
    const res = await fetchImpl(`${PHOTON_URL}/reverse?${qs}`, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return '';
    const f = ((await res.json()).features || [])[0];
    if (f) name = photonLabel(f.properties || {}).split(', ').slice(0, 2).join(', ').slice(0, 60);
  } catch { return ''; }
  if (geoCache.size > 500) geoCache.clear();
  geoCache.set(key, { at: Date.now(), list: name });
  return name;
}

// "Sint-Petruskerk, Kerkstraat 1, Dikkelvenne": the place's name, street and number, town.
export function photonLabel(p) {
  const street = p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : '';
  const town = p.city || p.district || p.county || p.state || '';
  const parts = [];
  for (const v of [p.name, street, town, p.countrycode && p.countrycode !== 'BE' ? p.country : '']) {
    const t = String(v || '').trim();
    if (t && !parts.some((x) => x.toLowerCase() === t.toLowerCase())) parts.push(t);
  }
  return parts.join(', ').slice(0, 160);
}

// A route name that starts with its junction numbers ("12-34-56 fietsen") lists them the other way
// round once the route is reversed; any other name stays as it is.
export function reverseRefName(name) {
  return String(name).replace(/^(\d{1,3}[A-Za-z]?(?:-\d{1,3}[A-Za-z]?)+)(?=\s|$)/, (refs) => refs.split('-').reverse().join('-'));
}
