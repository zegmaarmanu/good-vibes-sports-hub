// Routing over the official node networks (knooppunten): the network_links graph.
// A route between two junctions follows the signposted links, not just any road.
import { sql, getSetting, setSetting } from './db.js';
import { isJunctionRef } from './nodes.js';

const R = 6371000;
const rad = Math.PI / 180;

/** Distance in metres between [lat, lon] pairs. */
export function distM(a, b) {
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Google encoded polyline (precision 1e5) -> [[lat, lon], ...]. */
export function decodeLine(str) {
  const out = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += d; else lon += d;
    }
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

// --- storage -------------------------------------------------------------------------

const genCache = new Map();   // net -> active generation ('' = none)

async function activeGen(net) {
  if (!genCache.has(net)) genCache.set(net, (await getSetting(`links_gen:${net}`, '')) || '');
  return genCache.get(net);
}

/** Adds links of an import generation: [[a, b, lengthM, s, w, n, e, polyline, pavedM?, unpavedM?], ...]. */
export async function storeLinks(net, gen, links) {
  const rows = [];
  for (const l of links) {
    if (!Array.isArray(l) || l.length < 8 || typeof l[7] !== 'string' || !l[7]) continue;
    const pts = decodeLine(l[7]);
    if (pts.length < 2 || !Number.isFinite(+l[2])) continue;
    const [a, b] = [pts[0], pts[pts.length - 1]];
    rows.push({ net, gen, a: String(l[0]), b: String(l[1]), alat: a[0], alon: a[1], blat: b[0], blon: b[1],
      length_m: +l[2], s: +l[3], w: +l[4], n: +l[5], e: +l[6], line: l[7],
      paved_m: Math.max(0, +l[8] || 0), unpaved_m: Math.max(0, +l[9] || 0) });
  }
  for (let i = 0; i < rows.length; i += 2000) {
    const part = rows.slice(i, i + 2000);
    await sql`INSERT INTO network_links ${sql(part, 'net', 'gen', 'a', 'b', 'alat', 'alon', 'blat', 'blon', 'length_m', 's', 'w', 'n', 'e', 'line', 'paved_m', 'unpaved_m')}`;
  }
  return rows.length;
}

/** Switches a network to a complete import generation and drops the older ones. */
export async function commitLinks(net, gen, total) {
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM network_links WHERE net = ${net} AND gen = ${gen}`;
  if (count < total * 0.98 || count < 1) {
    await sql`DELETE FROM network_links WHERE net = ${net} AND gen = ${gen}`;
    return { ok: false, count };
  }
  await setSetting(`links_gen:${net}`, gen);
  genCache.delete(net);
  await sql`DELETE FROM network_links WHERE net = ${net} AND gen <> ${gen}`;
  return { ok: true, count };
}

export async function hasNetwork(net) { return !!(await activeGen(net)); }

/** Links touching a box, as drawn lines for the planner map; null when there are too many. */
export async function linesInBox({ net, south, west, north, east, max = 6000 }) {
  const gen = await activeGen(net);
  if (!gen) return [];
  const rows = await sql`SELECT line FROM network_links WHERE net = ${net} AND gen = ${gen}
    AND s <= ${north} AND n >= ${south} AND w <= ${east} AND e >= ${west} LIMIT ${max + 1}`;
  if (rows.length > max) return null;
  return rows.map((r) => decodeLine(r.line).map(([la, lo]) => [+la.toFixed(5), +lo.toFixed(5)]));
}

// --- graph and shortest paths ---------------------------------------------------------

/**
 * Graph of a network inside a box: { adj: Map(vertex -> [{ to, len, cost, paved, unpaved, id, fwd }]), pos }.
 * unpaved: wanted share of unpaved road (0..1), or null for plain shortest paths.
 */
export async function loadGraph(net, [south, west, north, east], unpaved = null) {
  const gen = await activeGen(net);
  if (!gen) return null;
  const rows = await sql`SELECT id, a, b, alat, alon, blat, blon, length_m, paved_m, unpaved_m FROM network_links
    WHERE net = ${net} AND gen = ${gen} AND s <= ${north} AND n >= ${south} AND w <= ${east} AND e >= ${west}`;
  return buildGraph(rows, unpaved);
}

const STEER = 3;   // how hard the wanted surface pulls: the wrong surface costs up to 1 + STEER times its length

/** How far a link is from the wanted surface mix: 0 = exactly right, 1 = all wrong; unknown counts half. */
export function surfaceMismatch(len, paved, unpaved, want) {
  if (want === null || want === undefined || !(len > 0)) return 0;
  const p = Math.min(paved, len) / len, u = Math.min(unpaved, len - Math.min(paved, len)) / len;
  return p * want + u * (1 - want) + (1 - p - u) * 0.5;
}

export function buildGraph(rows, unpaved = null) {
  const adj = new Map(), pos = new Map();
  const add = (v, e) => { if (!adj.has(v)) adj.set(v, []); adj.get(v).push(e); };
  for (const r of rows) {
    const a = String(r.a), b = String(r.b), id = String(r.id);
    const paved = +r.paved_m || 0, unp = +r.unpaved_m || 0;
    const cost = r.length_m * (1 + STEER * surfaceMismatch(r.length_m, paved, unp, unpaved));
    pos.set(a, [r.alat, r.alon]); pos.set(b, [r.blat, r.blon]);
    add(a, { to: b, len: r.length_m, cost, paved, unpaved: unp, id, fwd: true });
    add(b, { to: a, len: r.length_m, cost, paved, unpaved: unp, id, fwd: false });
  }
  return { adj, pos };
}

/** Metres paved, unpaved and unknown over a list of edges. */
export function surfaceOfEdges(edges) {
  const out = { paved: 0, unpaved: 0, unknown: 0 };
  for (const e of edges) {
    const p = Math.min(e.paved || 0, e.len), u = Math.min(e.unpaved || 0, e.len - p);
    out.paved += p; out.unpaved += u; out.unknown += e.len - p - u;
  }
  return out;
}

/** Nearest vertex to [lat, lon]: { v, d } or null. Prefers the given vertices (junctions) within preferM. */
export function nearestVertex(g, p, prefer = null, preferM = 40) {
  let best = null, bd = Infinity, pbest = null, pbd = preferM;
  for (const [v, q] of g.pos) {
    const d = distM(p, q);
    if (d < bd) { bd = d; best = v; }
    if (prefer && prefer.has(v) && d < pbd) { pbd = d; pbest = v; }
  }
  if (pbest) return { v: pbest, d: pbd };
  return best ? { v: best, d: bd } : null;
}

/** Dijkstra from a to b. used: Map(edge id -> times used), makes a loop avoid riding a link twice. */
export function shortestPath(g, a, b, used = null) {
  if (a === b) return { edges: [], lengthM: 0 };
  const dist = new Map([[a, 0]]), prev = new Map();
  const heap = [[0, a]];
  const push = (x) => {
    heap.push(x);
    for (let i = heap.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  const done = new Set();
  while (heap.length) {
    const [d, v] = pop();
    if (done.has(v)) continue;
    if (v === b) break;
    done.add(v);
    for (const e of g.adj.get(v) || []) {
      const w = (e.cost ?? e.len) * (used && used.get(e.id) ? 4 : 1);
      const nd = d + w;
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, { from: v, e }); push([nd, e.to]); }
    }
  }
  if (!prev.has(b)) return null;
  const edges = [];
  let lengthM = 0;
  for (let v = b; v !== a;) { const p = prev.get(v); edges.push({ ...p.e, from: p.from }); lengthM += p.e.len; v = p.from; }
  edges.reverse();
  return { edges, lengthM };
}

/** Points of a path: the stored lines, turned the right way and joined. */
export async function pathPoints(edges) {
  if (!edges.length) return [];
  const ids = [...new Set(edges.map((e) => e.id))];
  const rows = await sql`SELECT id, line FROM network_links WHERE id = ANY(${ids}::bigint[])`;
  const lines = new Map(rows.map((r) => [String(r.id), decodeLine(r.line)]));
  const out = [];
  for (const e of edges) {
    let pts = lines.get(e.id) || [];
    if (!e.fwd) pts = [...pts].reverse();
    out.push(...(out.length ? pts.slice(1) : pts));
  }
  return out;
}

/** Junction numbers on a vertex sequence, in order, without repeats in a row. */
export async function refsOnPath(net, vertices) {
  if (!vertices.length) return [];
  const rows = await sql`SELECT osm_id, ref FROM network_nodes WHERE net = ${net} AND osm_id = ANY(${[...new Set(vertices)]}::bigint[])`;
  const ref = new Map(rows.map((r) => [String(r.osm_id), r.ref]));
  const out = [];
  for (const v of vertices) {
    const r = ref.get(v);
    if (r && isJunctionRef(r) && out[out.length - 1] !== r) out.push(r);
  }
  return out;
}

export async function junctionsIn(net, [south, west, north, east]) {
  const rows = await sql`SELECT osm_id, ref FROM network_nodes WHERE net = ${net}
    AND lat BETWEEN ${south} AND ${north} AND lon BETWEEN ${west} AND ${east}`;
  return new Set(rows.filter((r) => isJunctionRef(r.ref)).map((r) => String(r.osm_id)));
}
