// Own copy of the node network junctions (knooppunten), see the network_nodes table.
import { sql } from './db.js';

const known = new Map();   // net -> true once the table holds junctions for it

/** Junctions in an area from the own copy, or null when there is no copy for this network yet. */
/**
 * A real junction number: 1 to 3 digits, with at most two letters before or one after (B10, W16, 4a).
 * OpenStreetMap also holds placeholders for points without a sign, such as -9999, * and ?.
 */
export const isJunctionRef = (ref) => /^[A-Za-z]{0,2}\d{1,3}[A-Za-z]?$/.test(String(ref ?? '').trim());

export async function localNodes({ net, south, west, north, east, limit = 30000 }) {
  if (!known.get(net)) {
    const [row] = await sql`SELECT 1 FROM network_nodes WHERE net = ${net} LIMIT 1`;
    if (!row) return null;
    known.set(net, true);
  }
  return (await sql`SELECT ref, lat, lon FROM network_nodes
    WHERE net = ${net} AND lat BETWEEN ${south} AND ${north} AND lon BETWEEN ${west} AND ${east}
    LIMIT ${limit}`).filter((r) => isJunctionRef(r.ref)).map((r) => ({ ref: r.ref, lat: r.lat, lon: r.lon }));
}

/** Replaces all junctions of one network. list: [[osmId, ref, lat, lon], ...]. Returns the count. */
export async function replaceNodes(net, list) {
  const rows = list
    .filter((n) => Array.isArray(n) && Number.isInteger(+n[0]) && String(n[1] ?? '').trim() && Number.isFinite(+n[2]) && Number.isFinite(+n[3]))
    .map((n) => ({ net, osm_id: +n[0], ref: String(n[1]).trim().slice(0, 8), lat: +n[2], lon: +n[3] }));
  await sql.begin(async (tx) => {
    await tx`DELETE FROM network_nodes WHERE net = ${net}`;
    for (let i = 0; i < rows.length; i += 2000) {
      await tx`INSERT INTO network_nodes ${tx(rows.slice(i, i + 2000), 'net', 'osm_id', 'ref', 'lat', 'lon')} ON CONFLICT DO NOTHING`;
    }
  });
  known.delete(net);
  return rows.length;
}

const R = 6371000;
const rad = Math.PI / 180;

/**
 * The junctions a route passes, in order: [{ ref, lat, lon, at }] with at = metres along
 * the route. A junction counts when the route comes within NEAR_M of it; passing the same
 * junction again later (a loop back to the start) counts again.
 */
// The same number twice in a row counts once, unless the route comes back to it after a real detour:
// one junction is often drawn as several points, some hundreds of metres apart.
const SAME_AGAIN_M = 1500;
export function nodesAlongRoute(points, candidates, NEAR_M = 25) {
  if (!points.length || !candidates.length) return [];
  const lat0 = points[0][0] * rad, kx = Math.cos(lat0) * R * rad, ky = R * rad;
  const xy = (lat, lon) => [(lon - points[0][1]) * kx, (lat - points[0][0]) * ky];
  // Grid of 100 m cells so each route point only looks at junctions nearby.
  const grid = new Map();
  const cell = (x, y) => `${Math.floor(x / 100)},${Math.floor(y / 100)}`;
  for (const c of candidates) {
    if (!isJunctionRef(c.ref)) continue;
    const [x, y] = xy(c.lat, c.lon);
    const k = cell(x, y);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ ...c, x, y });
  }
  const out = [];
  let along = 0, prev = null;
  // A junction is "passed" at the route point closest to it, while within NEAR_M.
  let open = null;   // { node, d, at }
  // Walk the route in steps of at most 10 m, so long straight segments do not skip a junction.
  const samples = [];
  for (let i = 0; i < points.length; i++) {
    const p = xy(points[i][0], points[i][1]);
    if (i > 0) {
      const q = samples[samples.length - 1];
      const steps = Math.min(Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 10), 2000);
      for (let k = 1; k < steps; k++) samples.push([q[0] + (p[0] - q[0]) * k / steps, q[1] + (p[1] - q[1]) * k / steps]);
    }
    samples.push(p);
  }
  for (const [x, y] of samples) {
    if (prev) along += Math.hypot(x - prev[0], y - prev[1]);
    prev = [x, y];
    let best = null, bd = NEAR_M;
    const cx = Math.floor(x / 100), cy = Math.floor(y / 100);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const c of grid.get(`${cx + dx},${cy + dy}`) || []) {
        const d = Math.hypot(c.x - x, c.y - y);
        if (d <= bd) { bd = d; best = c; }
      }
    }
    if (open && (!best || best !== open.node)) {
      // Left the junction (or reached another one): record the pass.
      const last = out[out.length - 1];
      if (!last || last.ref !== open.node.ref || open.at - last.at > SAME_AGAIN_M) {
        out.push({ ref: open.node.ref, lat: open.node.lat, lon: open.node.lon, at: Math.round(open.at) });
      }
      open = null;
    }
    if (best && (!open || bd < open.d)) open = { node: best, d: bd, at: along };
  }
  if (open) {
    const last = out[out.length - 1];
    if (!last || last.ref !== open.node.ref || open.at - last.at > SAME_AGAIN_M) out.push({ ref: open.node.ref, lat: open.node.lat, lon: open.node.lon, at: Math.round(open.at) });
  }
  return out;
}

/** Junctions along a stored route: tries both networks and keeps the one with most passes. */
export async function routeNodes(points, nets = ['rcn', 'rwn']) {
  if (!Array.isArray(points) || points.length < 2) return { net: null, nodes: [] };
  let s = 90, w = 180, n = -90, e = -180;
  for (const p of points) { s = Math.min(s, p[0]); n = Math.max(n, p[0]); w = Math.min(w, p[1]); e = Math.max(e, p[1]); }
  const m = 0.001;
  let best = { net: null, nodes: [] };
  for (const net of nets) {
    const cands = await localNodes({ net, south: s - m, west: w - m, north: n + m, east: e + m, limit: 50000 });
    if (!cands) continue;
    const nodes = nodesAlongRoute(points, cands);
    if (nodes.length >= 2 && nodes.length > best.nodes.length) best = { net, nodes };
  }
  return best;
}
