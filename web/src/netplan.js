// Planning over the official node network: chosen junctions, and round trips.
import { PlanError, planRoute, plannerConfigured, NETWORKS } from './planner.js';
import { orderAround } from './stops.js';
import { loadGraph, nearestVertex, shortestPath, pathPoints, refsOnPath, junctionsIn, distM, surfaceOfEdges, surfaceMismatch } from './network.js';

const SNAP_M = 60;   // a stop further than this from the network gets a link along ordinary roads
const SPUR_M = 1500; // a café further than this from a junction cannot be reached via the network

function boxAround(points, minMargin = 0.03) {
  let s = 90, w = 180, n = -90, e = -180;
  for (const [la, lo] of points) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
  const m = Math.max(minMargin, (n - s) * 0.25, (e - w) * 0.25);
  return [s - m, w - m, n + m, e + m];
}

// Stretch from a point off the network to the network: ordinary roads when the planner
// is set up, otherwise a straight line.
async function connector(from, to, profile) {
  if (distM(from, to) < 5) return [from, to];
  if (plannerConfigured()) {
    try { return (await planRoute({ profile, points: [from, to] })).points.map((p) => [p[0], p[1]]); } catch { /* straight below */ }
  }
  return [from, to];
}

function join(out, pts) {
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
}

const lengthOf = (pts) => pts.reduce((t, p, i) => (i ? t + distM(pts[i - 1], p) : 0), 0);

// Out and back from a junction to a stop (café, own stop) along ordinary roads.
async function spur(out, from, stop, profile) {
  const there = await connector(from, [stop.lat, stop.lon], profile);
  join(out, there);
  join(out, [...there].reverse());
}

// Surface of a network route: the links' own split, and whatever is not on a link (stretches
// along ordinary roads to and from the network) as unknown.
function routeSurface(edges, totalM) {
  const s = surfaceOfEdges(edges);
  s.unknown += Math.max(0, totalM - s.paved - s.unpaved - s.unknown);
  return s;
}

/**
 * Route through chosen junctions (stops: [[lat, lon], ...], the first may be "my location")
 * over the official links. Returns { points, distanceM, refs, offNetwork } or null when there
 * is no network copy for this area (the caller then plans along ordinary roads).
 * via: index -> stop (café or own stop) for points that are not junctions: the route rides
 * over the network to the junction nearest to it, out to the stop and back.
 */
export async function planOnNetwork({ net, stops, profile, unpaved = null, via = new Map() }) {
  if (!NETWORKS[net]) throw new PlanError('Onbekend netwerk.');
  if (!Array.isArray(stops) || stops.length < 2) throw new PlanError('Kies minstens twee knooppunten (of één, vanaf je locatie).');
  const box = boxAround(stops);
  const g = await loadGraph(net, box, unpaved);
  if (!g || !g.pos.size) return null;
  const junc = await junctionsIn(net, box);
  const snaps = stops.map((p, i) => nearestVertex(g, p, junc, via.has(i) ? SPUR_M : 40));
  for (const [i, stop] of via) {
    if (snaps[i].d > SPUR_M) throw new PlanError(`${stop.name} ligt te ver van het knooppuntennetwerk. Kies "Gewone wegen" om er langs gewone wegen te rijden.`);
  }
  // The chosen junctions are not on the mapped links here: plan along ordinary roads.
  // An end point off the network is fine: the last stretch runs over ordinary roads (below).
  if (snaps.slice(1, -1).some((s, i) => !via.has(i + 1) && s.d > 300)) return null;
  const out = [], verts = [], offNetwork = [], ridden = [];
  const used = new Map();

  if (snaps[0].d > SNAP_M) join(out, await connector(stops[0], g.pos.get(snaps[0].v), profile));
  for (let i = 0; i + 1 < snaps.length; i++) {
    const a = snaps[i].v, b = snaps[i + 1].v;
    const path = shortestPath(g, a, b, used);
    if (path) {
      for (const e of path.edges) { used.set(e.id, (used.get(e.id) || 0) + 1); verts.push(e.from); ridden.push(e); }
      verts.push(b);
      join(out, path.edges.length ? await pathPoints(path.edges) : [g.pos.get(a)]);
    } else {
      // Not connected over the network here (another regional network): ordinary roads.
      offNetwork.push(i);
      verts.push(a, b);
      join(out, await connector(g.pos.get(a), g.pos.get(b), profile));
    }
    if (via.has(i + 1)) await spur(out, g.pos.get(b), via.get(i + 1), profile);
  }
  const last = snaps.length - 1;
  if (!via.has(last) && snaps[last].d > SNAP_M) join(out, await connector(g.pos.get(snaps[last].v), stops[last], profile));
  if (out.length < 2) throw new PlanError('Kies twee verschillende knooppunten.');
  const points = out.map(([la, lo]) => [la, lo, 0]);
  const distanceM = lengthOf(out);
  return { points, distanceM, refs: await refsOnPath(net, verts), offNetwork, surface: routeSurface(ridden, distanceM) };
}

/**
 * Direction of a round trip (radians): the chosen heading in degrees, a little different per
 * seed so "another loop" varies; without a heading the seed picks the direction.
 */
export function loopHeading(heading, seed = 0) {
  const h = Number(heading);
  if (heading !== null && heading !== '' && Number.isFinite(h)) return ((h + (((seed % 5) + 5) % 5 - 2) * 12) * Math.PI) / 180;
  return (((seed * 137) % 360) * Math.PI) / 180;
}

function offset([lat, lon], d, bearing) {
  const dLat = (d * Math.cos(bearing)) / 111320;
  const dLon = (d * Math.sin(bearing)) / (111320 * Math.cos(lat * Math.PI / 180));
  return [lat + dLat, lon + dLon];
}

/**
 * Round trip of about km over the official links, from start and back. Picks junctions on a
 * circle through the start (direction from seed), joins them over the network while avoiding
 * links already ridden, and corrects the circle when the length is off. Null without a copy.
 */
export async function planNetworkLoop({ net, start, km, seed = 0, heading = null, profile, unpaved = null, via = [], ordered = false }) {
  if (!NETWORKS[net]) throw new PlanError('Onbekend netwerk.');
  const s0 = [+start?.[0], +start?.[1]];
  if (!Number.isFinite(s0[0]) || !Number.isFinite(s0[1])) throw new PlanError('Kies een vertrekpunt.');
  const target = Math.min(Math.max(Number(km) || 0, 3), net === 'rwn' ? 60 : 150) * 1000;
  const dir = loopHeading(heading, seed);
  const radius0 = target / (2 * Math.PI * 1.25);
  const maxR = target / 4;
  const bigBox = boxAround([offset(s0, maxR * 2.2, 0), offset(s0, maxR * 2.2, Math.PI), offset(s0, maxR * 2.2, Math.PI / 2), offset(s0, maxR * 2.2, -Math.PI / 2)], 0.01);
  const g = await loadGraph(net, bigBox, unpaved);
  if (!g || !g.pos.size) return null;
  const junc = new Set([...(await junctionsIn(net, bigBox))].filter((v) => g.pos.has(v)));
  const home = nearestVertex(g, s0, junc, 400);
  if (!home || home.d > 3000) return null;
  // Only junctions reachable from the start: walking networks are separate islands.
  const reach = new Set([home.v]);
  for (const st = [home.v]; st.length;) for (const e of g.adj.get(st.pop()) || []) if (!reach.has(e.to)) { reach.add(e.to); st.push(e.to); }
  // Loop points only on real crossings (3+ links), so the loop does not ride into a dead end and back.
  const jlist = [...junc].filter((v) => reach.has(v) && (g.adj.get(v) || []).length >= 3).map((v) => [v, g.pos.get(v)]);
  // With a wanted surface, a loop point near links of that surface wins over a slightly closer one.
  const fit = new Map(jlist.map(([v]) => {
    const es = g.adj.get(v) || [];
    const m = es.reduce((t, e) => t + surfaceMismatch(e.len, e.paved, e.unpaved, unpaved), 0) / Math.max(es.length, 1);
    return [v, 1 + 1.5 * m];
  }));
  if (jlist.length < 4) return null;
  // Stops (cafés, own stops): the nearest reachable junction becomes a fixed loop point, with an
  // out-and-back to the stop. The loop around them is shorter by those detours.
  const fixed = new Map();   // vertex -> [stops]
  let spurM = 0;
  for (const stop of via) {
    let near = null, nd = SPUR_M;
    for (const v of junc) {
      if (!reach.has(v)) continue;
      const d = distM([stop.lat, stop.lon], g.pos.get(v));
      if (d < nd) { nd = d; near = v; }
    }
    if (!near) throw new PlanError(`${stop.name} ligt te ver van het knooppuntennetwerk. Kies "Gewone wegen" om er langs te rijden.`);
    if (!fixed.has(near)) fixed.set(near, []);
    fixed.get(near).push(stop);
    spurM += 2 * 1.3 * nd;
  }
  const loopTarget = Math.max(target - spurM, target * 0.3);

  const tryLoop = (dir) => {
  let radius = radius0;
  let best = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const center = offset(s0, radius, dir);
    const n = Math.min(Math.max(Math.round(loopTarget / 4000), 3), 12);
    const back = dir + Math.PI;
    let picks = [];
    for (let i = 1; i < n; i++) {
      const p = offset(center, radius, back + (2 * Math.PI * i) / n);
      // No loop point right next to a stop's junction: the loop would ride there twice.
      if ([...fixed.keys()].some((v) => distM(p, g.pos.get(v)) < radius * 0.35)) continue;
      let near = null, nd = radius * 0.5;
      for (const [v, q] of jlist) { const d = distM(p, q) * fit.get(v); if (d < nd) { nd = d; near = v; } }
      if (near && near !== home.v && !picks.includes(near)) picks.push(near);
    }
    for (const v of fixed.keys()) if (v !== home.v && !picks.includes(v)) picks.push(v);
    if (fixed.size) picks = orderAround(center, g.pos.get(home.v), picks, (v) => g.pos.get(v));
    // Put in an order by hand (the route list): the stops' junctions keep it, the loop points
    // around keep their places between them.
    if (ordered && fixed.size > 1) {
      const mine = [...fixed.keys()].filter((v) => v !== home.v);
      let k = 0;
      picks = picks.map((v) => (fixed.has(v) && v !== home.v ? mine[k++] : v));
    }
    picks = [home.v, ...picks, home.v];
    if (picks.length < 4) { radius *= 1.4; continue; }
    const used = new Map(), verts = [], edges = [], legs = [];
    let ok = true;
    for (let i = 0; i + 1 < picks.length; i++) {
      const path = shortestPath(g, picks[i], picks[i + 1], used);
      if (!path) { ok = false; break; }
      for (const e of path.edges) { used.set(e.id, (used.get(e.id) || 0) + 1); verts.push(e.from); edges.push(e); }
      legs.push({ edges: path.edges, to: picks[i + 1], last: i + 2 === picks.length });
    }
    verts.push(home.v);
    if (!ok || !edges.length) { radius *= 0.8; continue; }
    const lengthM = edges.reduce((t, e) => t + e.len, 0) + spurM;
    if (!best || Math.abs(lengthM - target) < Math.abs(best.lengthM - target)) best = { lengthM, edges, verts, legs };
    const ratio = lengthM / target;
    if (ratio > 0.88 && ratio < 1.12) break;
    radius = Math.min(radius * Math.sqrt(loopTarget / Math.max(lengthM - spurM, 1)), maxR);
  }
  return best;
  };
  // Without a surface wish: one loop in the asked direction. With one: also a few turned a little
  // to each side, and keep the loop whose length and unpaved share come closest.
  // A free direction may turn all the way round; a chosen one only a little (±25° and ±50°).
  const free = heading === null || heading === undefined || heading === '' || !Number.isFinite(Number(heading));
  const turns = unpaved === null ? [0] : free ? [0, 1.26, 2.51, 3.77, 5.03] : [0, -0.45, 0.45, -0.9, 0.9];
  let best = null, bestScore = Infinity;
  for (const t of turns) {
    const cand = tryLoop(dir + t);
    if (!cand) continue;
    const sf = surfaceOfEdges(cand.edges), all = sf.paved + sf.unpaved + sf.unknown || 1;
    const lenOff = Math.abs(cand.lengthM - target) / target;
    const score = Math.max(0, lenOff - 0.1) * 3 + (unpaved === null ? 0 : Math.abs(sf.unpaved / all - unpaved));
    if (score < bestScore) { bestScore = score; best = cand; }
  }
  if (!best) return null;
  const out = [];
  const lead = home.d > SNAP_M ? await connector(s0, g.pos.get(home.v), profile) : null;
  if (lead) join(out, lead);
  // A stop at the start's own junction: its detour right at the start.
  if (fixed.has(home.v)) for (const st of fixed.get(home.v)) await spur(out, g.pos.get(home.v), st, profile);
  for (const leg of best.legs) {
    join(out, leg.edges.length ? await pathPoints(leg.edges) : [g.pos.get(leg.to)]);
    if (!leg.last && fixed.has(leg.to)) for (const st of fixed.get(leg.to)) await spur(out, g.pos.get(leg.to), st, profile);
  }
  if (lead) join(out, [...lead].reverse());
  const distanceM = lengthOf(out);
  return { points: out.map(([la, lo]) => [la, lo, 0]), distanceM, refs: await refsOnPath(net, best.verts), offNetwork: [],
    surface: routeSurface(best.edges, distanceM) };
}

/**
 * Somewhere else over the junctions, but longer than the shortest way (a nicer or longer ride),
 * like planLongerTo along ordinary roads: the longest leg bends out to one side over three
 * junctions on an arc, wide enough for about km kilometres. The side follows the chosen direction
 * (0 = north, clockwise), else the seed. At or under the shortest way (+10 %) the shortest way it is.
 */
export async function planOnNetworkLonger({ net, stops, profile, unpaved = null, via = new Map(), km = 0, heading = null, seed = 0 }) {
  const shortest = await planOnNetwork({ net, stops, profile, unpaved, via });
  if (!shortest) return null;
  const dir = heading === null || heading === undefined || heading === '' || !Number.isFinite(Number(heading)) ? null : Number(heading);
  let target = Math.min(Math.max(Number(km) || 0, 0), 300) * 1000;
  if (dir !== null && target <= shortest.distanceM * 1.1) target = shortest.distanceM * 1.3;
  if (stops.length < 2 || target <= shortest.distanceM * 1.1) return shortest;
  const pts = stops.map((p) => [+p[0], +p[1]]);
  let leg = 0;
  for (let i = 1; i < pts.length - 1; i++) if (distM(pts[i], pts[i + 1]) > distM(pts[leg], pts[leg + 1])) leg = i;
  const a = pts[leg], b = pts[leg + 1], d = Math.max(distM(a, b), 200);
  const extra = target - shortest.distanceM;
  const road = Math.max(shortest.distanceM / Math.max(distM(pts[0], pts[pts.length - 1]), 1), 1.1);
  const bearing = Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]);
  const side = dir !== null ? (Math.cos(bearing + Math.PI / 2 - dir * Math.PI / 180) >= 0 ? 1 : -1) : seed % 2 ? -1 : 1;
  let h = Math.sqrt(Math.max(((d * Math.min(road, 1.6) + extra) / (2 * Math.min(road, 1.6))) ** 2 - (d / 2) ** 2, (d / 4) ** 2));
  // Junctions to bend over: those in a box wide enough for the biggest bulge we may try.
  const big = boxAround([...pts, ...[0.5].map((t) => offset([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], h * 3, bearing + side * Math.PI / 2))]);
  const g = await loadGraph(net, big, unpaved);
  if (!g) return shortest;
  // Only real crossings (3+ links): a dead-end junction would be ridden to and back.
  const junc = [...(await junctionsIn(net, big))].filter((v) => g.pos.has(v) && (g.adj.get(v) || []).length >= 3);
  if (!junc.length) return shortest;
  const nearestJunction = (p) => { let best = null, bd = Infinity; for (const v of junc) { const q = g.pos.get(v), dd = distM(p, q); if (dd < bd) { bd = dd; best = q; } } return best; };
  // Out and back to a junction (12-34-12) is a poor ride: each one weighs as 1 km off the length.
  const score = (p) => Math.abs(p.distanceM - target) + 1000 * (p.refs || []).filter((r, i, x) => i > 1 && x[i - 2] === r).length;
  let best = shortest;
  for (let attempt = 0; attempt < 4; attempt++) {
    const at = (t) => nearestJunction(offset([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], h * Math.sin(Math.PI * t), bearing + side * Math.PI / 2));
    // Three junctions on the arc, or only the middle one (fewer turns, fewer chances to ride back).
    let plan = null;
    for (const bend of [[0.25, 0.5, 0.75].map(at), [at(0.5)]]) {
      const sh = new Map([...via].map(([i, st]) => [i > leg ? i + bend.length : i, st]));
      const p = await planOnNetwork({ net, stops: [...stops.slice(0, leg + 1), ...bend, ...stops.slice(leg + 1)], profile, unpaved, via: sh }).catch(() => null);
      if (p && (!plan || score(p) < score(plan))) plan = p;
    }
    if (plan && score(plan) < score(best)) best = plan;
    const ratio = (plan ? plan.distanceM : shortest.distanceM) / target;
    if (ratio > 0.9 && ratio < 1.1) break;
    h *= Math.min(Math.max((target / Math.max(plan ? plan.distanceM : 1, 1)) ** 1.5, 0.4), 3);
  }
  return best;
}
