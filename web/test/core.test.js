import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityStats, ascentOf, hrZones, routeLength, routeKind, mergeRides } from '../src/stats.js';
import { parseActivityGpx, parseRouteGpx, activityToGpx, safeFileName } from '../src/gpx.js';
import { lineChart, barChart, routeThumb } from '../src/charts.js';
import { periodStats, weeksOf, yearSpan } from '../src/health.js';
import { html, raw } from '../src/views.js';
import { analyse, cleanProfile, ageOf, bmrOf, modelInput, proseHtml } from '../src/analysis.js';
import { decodeLine, buildGraph, shortestPath } from '../src/network.js';
import { cleanStops, insertStops, orderAround, stopsAlong, sortAlong, towardsStops } from '../src/stops.js';

// 1 km north at 5 m/s with one point per second, then a 2 minute pause, then 500 m more.
function ride() {
  const pts = [];
  const t0 = Date.UTC(2026, 11, 11, 8, 0, 0);
  const dLat = 5 / 111195;
  for (let i = 0; i <= 200; i++) pts.push([t0 + i * 1000, 51 + i * dLat, 4, 10 + (i < 100 ? i * 0.1 : 10)]);
  for (let i = 1; i <= 100; i++) pts.push([t0 + 320000 + i * 1000, 51 + (200 + i) * dLat, 4, 20]);
  return pts;
}

test('stats skip pauses and match the phone rules', () => {
  const s = activityStats(ride(), [[Date.UTC(2026, 11, 11, 8, 0, 0), 120], [Date.UTC(2026, 11, 11, 8, 1, 0), 140]]);
  assert.ok(Math.abs(s.distanceM - 1500) < 15, `distance ${s.distanceM}`);
  assert.equal(s.durationS, 299);   // 200 + 99 one-second steps; the 121 s pause does not count
  assert.equal(s.elapsedS, 420);
  assert.ok(Math.abs(s.avgSpeedMs - 5) < 0.1);
  assert.equal(s.avgHr, 130);
  assert.equal(s.maxHr, 140);
  assert.ok(Math.abs(s.ascentM - 10) < 0.5, `ascent ${s.ascentM}`);
});

test('sparse imported points (one every 15 s) still count', () => {
  const t0 = Date.UTC(2026, 11, 6, 9, 0, 0);
  const dLat = 75 / 111195;   // 75 m per 15 s = 5 m/s
  const pts = [];
  for (let i = 0; i <= 40; i++) pts.push([t0 + i * 15000, 51 + i * dLat, 4, 10]);
  pts.push([t0 + 40 * 15000 + 60000, 51 + 40 * dLat, 4, 10]);   // a minute standing still
  const s = activityStats(pts);
  assert.ok(Math.abs(s.distanceM - 3000) < 30, `distance ${s.distanceM}`);
  assert.equal(s.durationS, 600);
});

test('ascent ignores small noise', () => {
  assert.equal(ascentOf([10, 11, 10, 12, 10, 11]), 0);
  assert.equal(ascentOf([10, 20, 15, 25]), 20);
});

test('heart-rate zones', () => {
  const hr = [];
  for (let i = 0; i <= 60; i++) hr.push([i * 1000, i < 30 ? 120 : 175]);
  const z = hrZones(hr, 190);  // 120/190 = 63 % (Z2), 175/190 = 92 % (Z5)
  assert.deepEqual(z, [0, 30, 0, 0, 30]);
});

test('GPX round trip keeps points, time and heart rate', () => {
  const pts = ride().slice(0, 50);
  const hr = pts.map((p, i) => [p[0], 100 + i]);
  const gpx = activityToGpx({ name: 'Rondje <Schelde> & terug', sport: 'cycling', points: pts, hr });
  const back = parseActivityGpx(gpx);
  assert.equal(back.name, 'Rondje <Schelde> & terug');
  assert.equal(back.sport, 'cycling');
  assert.equal(back.points.length, 50);
  assert.equal(back.points[10][0], pts[10][0]);
  assert.ok(Math.abs(back.points[10][1] - pts[10][1]) < 1e-6);
  assert.equal(back.hr.length, 50);
  assert.equal(back.hr[5][1], 105);
});

test('route GPX: track points, else route points', () => {
  const rte = `<gpx><rte><name>Knooppunten</name><rtept lat="51.0" lon="4.0"/><rtept lat="51.01" lon="4.0"><ele>5</ele></rtept></rte></gpx>`;
  const r = parseRouteGpx(rte);
  assert.equal(r.name, 'Knooppunten');
  assert.equal(r.points.length, 2);
  assert.ok(Math.abs(routeLength(r.points) - 1112) < 5);
});

test('Strava export with ns prefixes and Garmin heart rate', () => {
  const g = `<gpx><trk><name>Morning Run</name><type>running</type><trkseg>
    <trkpt lat="51.1" lon="4.1"><ele>3.0</ele><time>2026-12-01T07:00:00Z</time><extensions><ns3:TrackPointExtension><ns3:hr>150</ns3:hr></ns3:TrackPointExtension></extensions></trkpt>
    <trkpt lat="51.1001" lon="4.1"><ele>3.2</ele><time>2026-12-01T07:00:01Z</time></trkpt></trkseg></trk></gpx>`;
  const a = parseActivityGpx(g);
  assert.equal(a.sport, 'running');
  assert.equal(a.points.length, 2);
  assert.deepEqual(a.hr, [[Date.parse('2026-12-01T07:00:00Z'), 150]]);
});

test('html escapes values', () => {
  assert.equal(String(html`<b>${'<i>&'}</b>${raw('<br>')}`), '<b>&lt;i&gt;&amp;</b><br>');
});

test('charts render and survive flat or empty data', () => {
  assert.match(String(lineChart({ xs: [0, 1, 2], ys: [5, 5, 5], title: 'Hoogte' })), /<svg/);
  assert.equal(String(lineChart({ xs: [0], ys: [1], title: 'x' })), '');
  assert.equal(safeFileName('Één rit: Gent/Brugge'), 'Een_rit_GentBrugge.gpx');
});

test('planner: openrouteservice request and answer', async () => {
  const { planRoute, networkNodes, PlanError } = await import('../src/planner.js');
  delete process.env.ORS_API_KEY;
  await assert.rejects(planRoute({ profile: 'cycling-regular', points: [[51, 4], [51.1, 4.1]] }), PlanError);
  process.env.ORS_API_KEY = 'k';
  let seen;
  const fake = async (url, init) => {
    seen = { url, body: JSON.parse(init.body), auth: init.headers.authorization };
    return new Response(JSON.stringify({ features: [{ geometry: { coordinates: [[4, 51, 10], [4.1, 51.1, 12]] }, properties: { summary: { distance: 13000 } } }] }), { status: 200 });
  };
  const r = await planRoute({ profile: 'foot-hiking', points: [[51, 4], [51.1, 4.1]] }, fake);
  assert.match(seen.url, /\/v2\/directions\/foot-hiking\/geojson$/);
  assert.deepEqual(seen.body.coordinates, [[4, 51], [4.1, 51.1]]);
  assert.equal(seen.auth, 'k');
  assert.deepEqual(r.points, [[51, 4, 10], [51.1, 4.1, 12]]);
  assert.equal(r.distanceM, 13000);
  await planRoute({ profile: 'cycling-road', points: [[51, 4]], roundTripKm: 40, seed: 3 }, fake);
  assert.deepEqual(seen.body.options, { round_trip: { length: 40000, points: 5, seed: 3 } });
  await assert.rejects(planRoute({ profile: 'nope', points: [[51, 4], [51, 5]] }, fake), /Onbekende/);
  const bad = async () => new Response(JSON.stringify({ error: { code: 2010, message: 'Could not find point' } }), { status: 404 });
  await assert.rejects(planRoute({ profile: 'cycling-regular', points: [[51, 4], [51, 5]] }, bad), /Could not find point/);

  // Junctions from Overpass, cached per tile.
  let calls = 0;
  const op = async (url, init) => {
    calls++;
    assert.match(String(init.body), /rwn_ref/);
    return new Response(JSON.stringify({ elements: [{ type: 'node', lat: 51.01, lon: 4.02, tags: { rwn_ref: '12' } }, { type: 'node', lat: 51, lon: 4, tags: {} }] }));
  };
  const n1 = await networkNodes({ net: 'rwn', south: 51.0, west: 4.0, north: 51.05, east: 4.05 }, op);
  const n2 = await networkNodes({ net: 'rwn', south: 51.01, west: 4.01, north: 51.04, east: 4.04 }, op);
  assert.deepEqual(n1, [{ ref: '12', lat: 51.01, lon: 4.02 }]);
  assert.deepEqual(n2, n1); assert.equal(calls, 1);
  await assert.rejects(networkNodes({ net: 'rwn', south: 50, west: 3, north: 51, east: 5 }, op), /Zoom/);
});

test('planner: round trip over junctions of about the asked length', async () => {
  const { planNodeLoop } = await import('../src/planner.js');
  process.env.ORS_API_KEY = 'k';
  const nodes = [];
  let ref = 1;
  for (let la = 50.6; la < 51.4; la += 0.02) for (let lo = 3.6; lo < 5.0; lo += 0.03) nodes.push({ type: 'node', lat: la, lon: lo, tags: { rcn_ref: String(ref++ % 99) } });
  const R = 6371000;
  const d = (a, b) => Math.hypot((b[0] - a[0]) * Math.PI / 180, (b[1] - a[1]) * Math.PI / 180 * Math.cos(a[1] * Math.PI / 180)) * R;
  let orsBody;
  const fake = async (url, init) => {
    if (String(url).includes('directions')) {
      orsBody = JSON.parse(init.body);
      const c = orsBody.coordinates;
      let m = 0;
      for (let i = 1; i < c.length; i++) m += d([c[i - 1][1], c[i - 1][0]], [c[i][1], c[i][0]]) * 1.3;
      return new Response(JSON.stringify({ features: [{ geometry: { coordinates: c.map((x) => [...x, 5]) }, properties: { summary: { distance: m } } }] }));
    }
    return new Response(JSON.stringify({ elements: nodes }));
  };
  const r = await planNodeLoop({ net: 'rcn', start: [51.0, 4.3], km: 40, seed: 1 }, fake);
  assert.ok(r.distanceM > 40000 * 0.8 && r.distanceM < 40000 * 1.2, `length ${r.distanceM}`);
  assert.ok(r.refs.length >= 2);
  const c = orsBody.coordinates;
  assert.deepEqual(c[0], [4.3, 51.0]); assert.deepEqual(c[c.length - 1], [4.3, 51.0]);   // back to the start
});

test('address search: viewbox, mapping, cache, short query', async () => {
  const { searchAddress, PlanError } = await import('../src/planner.js');
  let calls = 0, url = '';
  const f = async (u) => { calls++; url = u; return { ok: true, json: async () => [{ display_name: 'Korenmarkt, Gent, België', lat: '51.0546', lon: '3.7213' }, { display_name: 'x', lat: 'nan', lon: '1' }] }; };
  const a = await searchAddress({ q: 'Korenmarkt Gent', south: 51, west: 3.6, north: 51.1, east: 3.8 }, f);
  assert.deepEqual(a, [{ name: 'Korenmarkt, Gent, België', lat: 51.0546, lon: 3.7213 }]);
  assert.match(url, /viewbox=3\.6%2C51\.1%2C3\.8%2C51/);
  await searchAddress({ q: 'korenmarkt gent ', south: 51, west: 3.6, north: 51.1, east: 3.8 }, f);
  assert.equal(calls, 1);
  await assert.rejects(searchAddress({ q: 'ab' }, f), PlanError);
});

test('address suggestions (Photon): label, bias, dedupe, cache, failure is empty', async () => {
  const { suggestAddress, photonLabel } = await import('../src/planner.js');
  let calls = 0, url = '';
  const feat = (props, x, y) => ({ properties: props, geometry: { coordinates: [x, y] } });
  const f = async (u) => { calls++; url = u; return { ok: true, json: async () => ({ features: [
    feat({ street: 'Kerkstraat', housenumber: '1', city: 'Gent', countrycode: 'BE' }, 3.75, 51.04),
    feat({ street: 'Kerkstraat', housenumber: '1', city: 'Gent', countrycode: 'BE' }, 3.76, 51.05),
    feat({ name: 'De Frietdroom', street: 'Kerkstraat', housenumber: '1', city: 'Deinze', countrycode: 'BE' }, 3.57, 51.05),
    feat({ name: 'x' }, 'nan', 1),
  ] }) }; };
  const a = await suggestAddress({ q: 'Kerkstraat 1', lat: 51.05, lon: 3.72, zoom: 13 }, f);
  assert.deepEqual(a.map((r) => r.name), ['Kerkstraat 1, Gent', 'De Frietdroom, Kerkstraat 1, Deinze']);
  assert.match(url, /\/api\/\?q=Kerkstraat\+1&limit=10&lat=51\.0500&lon=3\.7200&zoom=13/);
  await suggestAddress({ q: 'kerkstraat 1 ', lat: 51.05, lon: 3.72 }, f);
  assert.equal(calls, 1);
  assert.deepEqual(await suggestAddress({ q: 'ke' }, f), []);
  assert.deepEqual(await suggestAddress({ q: 'stuk' }, async () => { throw new Error('down'); }), []);
  assert.equal(photonLabel({ name: 'Gent', city: 'Gent', state: 'Oost-Vlaanderen', countrycode: 'BE' }), 'Gent');
  assert.equal(photonLabel({ street: 'Markt', city: 'Sluis', country: 'Nederland', countrycode: 'NL' }), 'Markt, Sluis, Nederland');
});

test('name of a tapped spot (Photon reverse): street and town, empty on failure', async () => {
  const { nameAt } = await import('../src/planner.js');
  let url = '';
  const f = async (u) => { url = u; return { ok: true, json: async () => ({ features: [{ properties: { street: 'Graslei', housenumber: '15', city: 'Gent', countrycode: 'BE' } }] }) }; };
  assert.equal(await nameAt({ lat: 51.0543, lon: 3.721 }, f), 'Graslei 15, Gent');
  assert.match(url, /\/reverse\?lat=51\.05430&lon=3\.72100/);
  assert.equal(await nameAt({ lat: 50.1, lon: 4.1 }, async () => ({ ok: false })), '');
  assert.equal(await nameAt({ lat: 'x', lon: 4 }, f), '');
});

test('profileFor: sport and surface pick the openrouteservice profile', async () => {
  const { profileFor, sportLabel } = await import('../src/planner.js');
  assert.equal(profileFor('bike', 'offroad'), 'cycling-mountain');
  assert.equal(profileFor('bike', 'paved'), 'cycling-road');
  assert.equal(profileFor('ebike', 'mixed'), 'cycling-electric');
  assert.equal(profileFor('walk', 'offroad'), 'foot-hiking');
  assert.equal(profileFor('nonsense', 'nonsense'), 'cycling-regular');
  assert.equal(sportLabel('walk', 'offroad'), 'Wandelen offroad');
  assert.equal(sportLabel('bike', 'mixed'), 'Fiets');
});

test('nodesAlongRoute: junctions in order, a loop passes the start twice', async () => {
  const { nodesAlongRoute } = await import('../src/nodes.js');
  const d = 0.001;   // ~111 m north
  // Out north 1 km on lon 4, east, and back south on lon 4.01; start = end.
  const route = [[51, 4], [51 + 10 * d, 4], [51 + 10 * d, 4.01], [51, 4.01], [51, 4]];
  const cands = [
    { ref: '1', lat: 51, lon: 4 },
    { ref: '2', lat: 51 + 5 * d, lon: 4.0001 },        // ~7 m beside the first leg
    { ref: '3', lat: 51 + 10 * d, lon: 4.005 },
    { ref: '9', lat: 51 + 5 * d, lon: 4.005 },          // in the middle, far from the route
  ];
  const got = nodesAlongRoute(route, cands);
  assert.deepEqual(got.map((n) => n.ref), ['1', '2', '3', '1']);
  assert.ok(got[1].at > 500 && got[1].at < 600);
  assert.ok(got[3].at > got[2].at);
  assert.deepEqual(nodesAlongRoute(route, []), []);
  // Placeholders from the map data (-9999, *, ?) are no junctions; B10 and 06 are.
  const odd = nodesAlongRoute(route, [...cands, { ref: '-9999', lat: 51 + 2 * d, lon: 4 }, { ref: '?', lat: 51 + 3 * d, lon: 4 }, { ref: 'B10', lat: 51 + 8 * d, lon: 4 }]);
  assert.deepEqual(odd.map((n) => n.ref), ['1', '2', 'B10', '3', '1']);
  // One junction drawn as two points 400 m apart counts once.
  const twice = nodesAlongRoute(route, [{ ref: '14', lat: 51 + 2 * d, lon: 4 }, { ref: '14', lat: 51 + 5.6 * d, lon: 4 }, { ref: '3', lat: 51 + 10 * d, lon: 4.005 }]);
  assert.deepEqual(twice.map((n) => n.ref), ['14', '3']);
});

test('decodeLine reads Google encoded polylines', () => {
  assert.deepEqual(decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
});

test('shortestPath follows the network and avoids links already used', () => {
  const row = (id, a, b, len) => ({ id, a, b, length_m: len, alat: 0, alon: 0, blat: 0, blon: 0 });
  const g = buildGraph([row(1, 'A', 'B', 100), row(2, 'B', 'C', 100), row(3, 'A', 'D', 150), row(4, 'D', 'C', 150)]);
  const p = shortestPath(g, 'A', 'C');
  assert.deepEqual(p.edges.map((e) => e.id), ['1', '2']);
  assert.equal(p.lengthM, 200);
  // Back to A: the way out is "used", so the other side is taken (a loop, not out-and-back).
  const used = new Map(p.edges.map((e) => [e.id, 1]));
  assert.deepEqual(shortestPath(g, 'C', 'A', used).edges.map((e) => e.id), ['4', '3']);
  assert.equal(shortestPath(g, 'A', 'Z'), null);
});

test('reverseRefName: junction numbers the other way round, other names unchanged', async () => {
  const { reverseRefName } = await import('../src/planner.js');
  assert.equal(reverseRefName('12-34-56 fietsen'), '56-34-12 fietsen');
  assert.equal(reverseRefName('04-17-04 rondje 30 km'), '04-17-04 rondje 30 km');
  assert.equal(reverseRefName('E-bike 20 km'), 'E-bike 20 km');
  assert.equal(reverseRefName('Rondje 30 km fiets'), 'Rondje 30 km fiets');
  assert.equal(reverseRefName('7-8'), '8-7');
});

test('surfaceSplit: surface codes first, way type where the surface is unknown', async () => {
  const { surfaceSplit } = await import('../src/planner.js');
  // four segments of ~111 m along a meridian
  const coords = [[4, 50], [4, 50.001], [4, 50.002], [4, 50.003], [4, 50.004]];
  const extras = {
    surface: { values: [[0, 1, 3], [1, 2, 10], [2, 4, 0]] },   // asphalt, gravel, unknown x2
    waytype: { values: [[0, 3, 2], [3, 4, 5]] },                // road, road, road, track
  };
  const s = surfaceSplit(coords, extras);
  assert.equal(Math.round(s.paved), 222);    // asphalt + unknown on a road
  assert.equal(Math.round(s.unpaved), 222);  // gravel + unknown on a track
  assert.equal(s.unknown, 0);
  assert.equal(surfaceSplit(coords, undefined), null);
});

test('network: a wanted share of unpaved road steers the path, and the split is counted', async () => {
  const { buildGraph, shortestPath, surfaceOfEdges } = await import('../src/network.js');
  const row = (id, a, b, len, paved, unpaved) => ({ id, a, b, alat: 0, alon: 0, blat: 0, blon: 0, length_m: len, paved_m: paved, unpaved_m: unpaved });
  const rows = [row(1, 'A', 'B', 1000, 1000, 0), row(2, 'A', 'C', 600, 0, 600), row(3, 'C', 'B', 600, 0, 600)];
  const viaPaved = shortestPath(buildGraph(rows, 0), 'A', 'B');
  assert.deepEqual(viaPaved.edges.map((e) => e.id), ['1']);
  const viaGravel = shortestPath(buildGraph(rows, 1), 'A', 'B');
  assert.deepEqual(viaGravel.edges.map((e) => e.id), ['2', '3']);
  assert.equal(viaGravel.lengthM, 1200);                       // real length, not the weighted cost
  assert.deepEqual(surfaceOfEdges(viaGravel.edges), { paved: 0, unpaved: 1200, unknown: 0 });
  assert.deepEqual(shortestPath(buildGraph(rows), 'A', 'B').edges.map((e) => e.id), ['1']);   // no wish: shortest
});

test('stops: checked, put in where the detour is smallest, ordered round a loop, found along the route', () => {
  assert.deepEqual(cleanStops(undefined), []);
  assert.throws(() => cleanStops(Array(6).fill({ lat: 51, lon: 4 })), /Hooguit 5/);
  assert.throws(() => cleanStops([{ lat: 'x', lon: 4 }]), /Ongeldige/);
  assert.deepEqual(cleanStops([{ lat: 51, lon: 4, name: '  De   Zwaan ', kind: 'cafe', id: 'n1' }, { lat: 51, lon: 4, kind: 'bier', id: 'x' }]),
    [{ name: 'De Zwaan', kind: 'cafe', lat: 51, lon: 4, id: 'n1' }, { name: 'Tussenstop', kind: 'own', lat: 51, lon: 4 }]);
  // A -> B -> C along a line north; a stop beside the second half goes between B and C.
  const merged = insertStops([[51, 4], [51.01, 4], [51.02, 4]], [{ lat: 51.015, lon: 4.001, name: 'X' }]);
  assert.deepEqual(merged.map((m) => m.stop ? 'X' : m.p[0]), [51, 51.01, 'X', 51.02]);
  // Round a centre, starting after the start, clockwise: east, south, west.
  const c = [51, 4], start = [51.01, 4];
  const order = orderAround(c, start, [[50.99, 4], [51, 3.98], [51, 4.02]], (p) => p);
  assert.deepEqual(order, [[51, 4.02], [50.99, 4], [51, 3.98]]);
  assert.ok(Math.abs(towardsStops([51, 4], [{ lat: 51, lon: 4.01 }]) - Math.PI / 2) < 0.01, 'east');
  // Along a 2 km line north: stops at ~500 m and ~1500 m, and in riding order.
  const line = []; for (let i = 0; i <= 20; i++) line.push([51 + i * 0.0009, 4]);
  const st = [{ name: 'late', lat: 51.0135, lon: 4.0003 }, { name: 'early', lat: 51.0045, lon: 3.9997 }];
  const along = stopsAlong(line, sortAlong(line, st));
  assert.deepEqual(along.map((s) => s.name), ['early', 'late']);
  assert.ok(Math.abs(along[0].at - 500) < 60 && Math.abs(along[1].at - 1500) < 60, JSON.stringify(along));
  assert.ok(along[0].off < 30);
});

test('planLoopVia: a road loop past the stops, filled up to the length, or the shortest loop when the stops are far', async () => {
  const { planLoopVia } = await import('../src/planner.js');
  const { resetOrs } = await import('../src/planner.js'); resetOrs();
  const { distM } = await import('../src/stops.js');
  const old = process.env.ORS_API_KEY; process.env.ORS_API_KEY = 'test';
  const calls = [];
  // Fake openrouteservice: a straight line through the points, 1.3 x longer than straight.
  const fake = async (url, init) => {
    const pts = JSON.parse(init.body).coordinates;
    calls.push(pts.map(([lo, la]) => [la, lo]));
    let d = 0; for (let i = 1; i < pts.length; i++) d += distM([pts[i - 1][1], pts[i - 1][0]], [pts[i][1], pts[i][0]]);
    return { ok: true, json: async () => ({ features: [{ geometry: { coordinates: pts.map((p) => [...p, 0]) }, properties: { summary: { distance: d * 1.3 } } }] }) };
  };
  try {
    const start = [51, 4];
    const cafe = { lat: 51.02, lon: 4.01, name: 'De Zwaan', kind: 'cafe' };
    const r = await planLoopVia({ profile: 'cycling-regular', start, km: 30, stops: [cafe] }, fake);
    const via = calls[calls.length - 1];
    assert.ok(via.some((p) => p[0] === cafe.lat && p[1] === cafe.lon), 'the loop passes the café');
    assert.deepEqual(via[0], start); assert.deepEqual(via[via.length - 1], start);
    assert.ok(Math.abs(r.distanceM - 30000) < 30000 * 0.25, `about 30 km, got ${Math.round(r.distanceM)}`);
    assert.equal(r.minKm, undefined);
    // Two cafés 15 km away: even the shortest loop is longer than 10 km; that loop it is.
    calls.length = 0; resetOrs();
    const far = await planLoopVia({ profile: 'cycling-regular', start, km: 10, stops: [{ ...cafe, lat: 51.13 }, { ...cafe, lat: 51.12, lon: 4.08 }] }, fake);
    assert.equal(calls.length, 1);
    assert.ok(far.minKm >= 30, `minKm ${far.minKm}`);
    // Put in an order by hand: the loop passes the stops in that order, both ways round.
    const a = { ...cafe, lat: 51.13 }, b = { ...cafe, lat: 51.12, lon: 4.08 };
    for (const order of [[a, b], [b, a]]) {
      calls.length = 0; resetOrs();
      await planLoopVia({ profile: 'cycling-regular', start, km: 10, stops: order, ordered: true }, fake);
      assert.deepEqual(calls[0].slice(1, -1), order.map((x) => [x.lat, x.lon]));
    }
  } finally { if (old === undefined) delete process.env.ORS_API_KEY; else process.env.ORS_API_KEY = old; }
});

test('stops: a loop loses its out-and-back bits, except where a stop is', async () => {
  const { removeSpurs } = await import('../src/stops.js');
  // East 600 m, a 200 m dead end north and back, on east, then home round the block.
  const P = (n, e) => [50.85 + n / 111320, 4.0 + e / 70300, 0];
  const pts = [P(0, 0), P(0, 300), P(0, 600), P(100, 600), P(200, 600), P(100, 600), P(0, 600), P(0, 900),
    P(-400, 900), P(-400, 0), P(0, 0)];
  const cut = removeSpurs(pts);
  assert.equal(cut.length, pts.length - 4);
  assert.ok(!cut.some((p) => Math.abs(p[0] - P(200, 600)[0]) < 1e-9));
  // A café at the end of that street: the spur stays.
  const end = P(200, 600);
  assert.equal(removeSpurs(pts, [{ lat: end[0], lon: end[1] }]).length, pts.length);
});

test('routeKind: round trip, somewhere else, target, junction network', () => {
  const a = [50.83, 4.08, 0], near = [50.8305, 4.0805, 0], far = [50.9, 4.2, 0];
  assert.deepEqual(routeKind({ source: 'plan-loop-rcn', n: 50, a, b: near }), { trip: 'loop', net: 'rcn' });
  assert.deepEqual(routeKind({ source: 'plan-loop', n: 50, a, b: near }), { trip: 'loop', net: null });
  assert.deepEqual(routeKind({ source: 'plan-nodes-rwn', n: 50, a, b: far }), { trip: 'to', net: 'rwn' });
  assert.deepEqual(routeKind({ source: 'plan-nodes', n: 50, a, b: far }), { trip: 'to', net: 'rcn' });
  assert.deepEqual(routeKind({ source: 'plan-point', n: 50, a, b: far }), { trip: 'to', net: null });
  assert.deepEqual(routeKind({ source: 'plan-target', n: 1, a, b: a }), { trip: 'target', net: null });
  // A GPX file: a loop when it ends where it starts.
  assert.deepEqual(routeKind({ source: 'gpx', n: 80, a, b: near }), { trip: 'loop', net: null });
  assert.deepEqual(routeKind({ source: 'gpx', n: 80, a, b: far }), { trip: 'to', net: null });
});

test('mergeRides: time order, overlap dropped, name and sport of the earliest', () => {
  const a = { name: 'Later', sport: 'walking', points: [[3000, 51, 4, 0], [4000, 51, 4, 0]], hr: [[3000, 100]] };
  const b = { name: 'Eerst', sport: 'cycling', points: [[1000, 51, 4, 0], [3000, 51, 4, 0]], hr: [[1000, 90], [3000, 95]] };
  const m = mergeRides([a, b]);
  assert.deepEqual(m.points.map((p) => p[0]), [1000, 3000, 4000]);
  assert.deepEqual(m.hr.map((h) => h[0]), [1000, 3000]);
  assert.equal(m.name, 'Eerst (samengevoegd)'); assert.equal(m.sport, 'cycling');
  assert.equal(mergeRides([{ ...b, name: 'Eerst (samengevoegd)' }, a]).name, 'Eerst (samengevoegd)');
  assert.equal(mergeRides([]), null);
});

test('planLongerTo: a chosen direction bends the route to that side, also at the shortest length', async () => {
  const { planLongerTo, resetOrs } = await import('../src/planner.js');
  process.env.ORS_API_KEY = 'k'; resetOrs();
  const asked = [];
  const R = 6371000, rad = Math.PI / 180;
  const fake = async (url, init) => {
    const c = JSON.parse(init.body).coordinates;   // [lon, lat]; the "road" is the straight line
    asked.push(c);
    let d = 0;
    for (let i = 1; i < c.length; i++) {
      const x = (c[i][0] - c[i - 1][0]) * rad * Math.cos(c[i][1] * rad), y = (c[i][1] - c[i - 1][1]) * rad;
      d += Math.hypot(x, y) * R;
    }
    return new Response(JSON.stringify({ features: [{ geometry: { coordinates: c.map((p) => [p[0], p[1], 0]) }, properties: { summary: { distance: d } } }] }));
  };
  for (const [heading, east] of [[90, true], [270, false]]) {
    asked.length = 0; resetOrs();
    await planLongerTo({ profile: 'cycling-regular', points: [[51, 4], [51.1, 4]], km: 0, heading }, fake);
    assert.ok(asked.length >= 2, 'the route was bent');
    const mids = asked[1].slice(1, -1);
    assert.ok(mids.length && mids.every((p) => (p[0] > 4) === east), `bent to the ${east ? 'east' : 'west'}`);
  }
  asked.length = 0; resetOrs();
  await planLongerTo({ profile: 'cycling-regular', points: [[51, 4], [51.1, 4]], km: 0 }, fake);
  assert.equal(asked.length, 1);   // no direction, shortest: just the shortest way
});

test('openrouteservice limit: answers are kept, a good route survives a 429, and busy says when to retry', async () => {
  const { planRoute, planLongerTo, BusyError, PlanError, orsRoom, resetOrs } = await import('../src/planner.js');
  process.env.ORS_API_KEY = 'k'; resetOrs();
  const ok = () => new Response(JSON.stringify({ features: [{ geometry: { coordinates: [[4, 51, 0], [4, 51.1, 0]] }, properties: { summary: { distance: 11000 } } }] }));
  const limited = (headers = {}) => new Response(JSON.stringify({ error: 'Rate Limit Exceeded' }), { status: 429, headers });
  let n = 0;
  const ask = { profile: 'cycling-regular', points: [[51, 4], [51.1, 4]] };
  await Promise.all([1, 2, 3].map(() => planRoute(ask, async () => { n++; return ok(); })));
  assert.equal(n, 1);                                       // the same question goes out once
  assert.equal(orsRoom(), 37);
  // The shortest way is known; the longer try is refused: the shortest way is still an answer.
  const r = await planLongerTo({ ...ask, km: 30 }, async () => limited());
  assert.equal(r.distanceM, 11000);
  // Nothing to fall back on: busy, with the seconds to wait, and no new request meanwhile.
  assert.equal(orsRoom(), 0);
  n = 0;
  await assert.rejects(planRoute({ ...ask, points: [[51, 4], [51.2, 4]] }, async () => { n++; return ok(); }), (e) => e instanceof BusyError && e.retryS >= 5 && e.retryS <= 60);
  assert.equal(n, 0);
  resetOrs();
  // A failed request is not kept, and an empty day is told as such.
  await assert.rejects(planRoute(ask, async () => limited({ 'x-ratelimit-remaining': '0', 'x-ratelimit-limit': '2000' })), (e) => e instanceof PlanError && !(e instanceof BusyError) && /vandaag/.test(e.message));
  assert.equal((await planRoute(ask, async () => ok())).distanceM, 11000);
  resetOrs();
});

test('retraced: riding back the same way counts, a clean loop does not', async () => {
  const { retraced } = await import('../src/stops.js');
  const line = (n, lat0 = 51, lon0 = 4) => Array.from({ length: n }, (_, i) => [lat0 + i * 0.001, lon0, 0]);
  const out = line(21);                                            // ~2.2 km north
  const back = [...out, ...out.slice(0, -1).reverse()];
  const r = retraced(back);
  assert.ok(r > 1900 && r < 2300, `out and back: ${Math.round(r)} m`);
  const square = [[51, 4], [51.01, 4], [51.01, 4.016], [51, 4.016], [51, 4.0001]];
  assert.ok(retraced(square) < 60, `a loop: ${Math.round(retraced(square))} m`);
});

test('planLongerTo: a short leg bends wide, not in a thin tongue out and back', async () => {
  const { planLongerTo, resetOrs } = await import('../src/planner.js');
  const { distM } = await import('../src/stops.js');
  process.env.ORS_API_KEY = 'k'; resetOrs();
  const asked = [];
  const fake = async (url, init) => {
    const c = JSON.parse(init.body).coordinates;
    asked.push(c.map(([lo, la]) => [la, lo]));
    let d = 0; for (let i = 1; i < c.length; i++) d += distM([c[i - 1][1], c[i - 1][0]], [c[i][1], c[i][0]]);
    return new Response(JSON.stringify({ features: [{ geometry: { coordinates: c.map((p) => [p[0], p[1], 0]) }, properties: { summary: { distance: d * 1.2 } } }] }));
  };
  const a = [51, 4], b = [51.006, 4];                               // 670 m apart, 10 km wanted
  await planLongerTo({ profile: 'cycling-regular', points: [a, b], km: 10, heading: 90 }, fake);
  const via = asked[1].slice(1, -1);
  const deep = Math.max(...via.map((p) => distM([p[0], 4], p)));
  const wide = distM(via[0], [via[0][0], 4]) > 0 ? distM([via[0][0], 4], [via[via.length - 1][0], 4]) : 0;
  // The old half ellipse kept its via points within the 670 m leg: a tongue 3 km deep.
  assert.ok(wide > deep * 0.6 && wide > 3 * 670, `wide (${Math.round(wide)} m) for its depth (${Math.round(deep)} m)`);
  resetOrs();
});

test('flat: the least climbing wins, unless it is far off the wanted length', async () => {
  const { flattest } = await import('../src/planner.js');
  const line = (d) => [[51, 3, 0], [51 + d / 111195, 3, 0]];
  const p = (id, distanceM, ascentM) => ({ id, distanceM, ascentM, points: line(distanceM), again: 0 });
  assert.equal(flattest([p('a', 30000, 210), p('b', 31000, 120), p('c', 29000, 160)], 30000).id, 'b');
  assert.equal(flattest([p('a', 30000, 150), p('b', 55000, 20)], 30000).id, 'a');       // much too long
  assert.equal(flattest([p('a', 10000, 60), p('b', 11000, 20)]).id, 'b');               // 1 km more saves 40 m
  assert.equal(flattest([p('a', 10000, 60), p('b', 20000, 40)]).id, 'a');               // 10 km more for 20 m: no
  assert.equal(flattest([p('a', 10000, null), p('b', 10500, 80)]).id, 'b');             // unknown never beats known
});

test('flat: openrouteservice avoids climbs by bike, gives other ways, and network routes get heights', async () => {
  const { planRoute, withHeights, resetOrs } = await import('../src/planner.js');
  const { planFlat } = await import('../src/flat.js');
  process.env.ORS_API_KEY = 'test';
  resetOrs();
  const asked = [];
  const route = (hill, dLon = 0) => ({ geometry: { coordinates: [[3, 51, 10], [3 + dLon, 51.005, 10 + hill], [3, 51.01, 10]] }, properties: { summary: { distance: 1112 } } });
  const ors = async (url, o) => { asked.push([url, JSON.parse(o.body)]); return new Response(JSON.stringify({ features: [route(40), route(5, 0.002)] })); };
  const best = await planFlat([() => planRoute({ profile: 'cycling-regular+flat', points: [[51, 3], [51.01, 3]], alternatives: 3 }, ors)]);
  assert.match(asked[0][0], /cycling-regular\/geojson$/);
  assert.equal(asked[0][1].options.profile_params.weightings.steepness_difficulty, 0);
  assert.equal(asked[0][1].alternative_routes.target_count, 3);
  assert.deepEqual([best.ascentM, best.compared, best.steepestM], [5, 2, 40]);
  await planRoute({ profile: 'foot-hiking+flat', points: [[51, 3], [51.01, 3]] }, ors);
  assert.equal(asked[1][1].options, undefined);                                          // walking has no such setting
  const flat0 = { points: [[51, 3, 0], [51.005, 3, 0], [51.01, 3, 0]], distanceM: 1112 };
  assert.deepEqual((await withHeights(flat0, 'cycling-road', ors)).map((p) => p[2]), [10, 50, 10]);
  assert.equal(await withHeights({ ...flat0, distanceM: 3000 }, 'cycling-road', ors), null);   // rode somewhere else
  const unknown = await planFlat([async () => flat0], { network: true });
  assert.equal(unknown.ascentM, null);
  resetOrs();
});

test('health summaries: averages over days with a value, weeks from a Monday', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, steps: i < 2 ? 0 : 1000 * i, sleep: i === 3 ? 0 : 25200 + i * 60, rest_hr: i % 2 ? 50 + i : null }));
  const s = periodStats(rows);
  assert.equal(s.steps.days, 8); assert.equal(s.steps.avg, 5500); assert.equal(s.steps.total, 44000);
  assert.deepEqual([s.steps.best.day, s.steps.best.steps], ['2026-12-10', 9000]);
  assert.equal(s.sleep.nights, 9); assert.equal(s.sleep.short.day, '2026-12-01'); assert.equal(s.sleep.long.day, '2026-12-10');
  assert.deepEqual([s.rest.avg, s.rest.low.rest_hr, s.rest.high.rest_hr], [55, 51, 59]);
  const none = periodStats([{ day: '2026-12-01', steps: 0, sleep: 0, rest_hr: null }]);
  assert.deepEqual([none.steps.avg, none.sleep.avg, none.rest.avg, none.steps.best], [null, null, null, null]);
  const w = weeksOf(rows);
  assert.equal(w.length, 2); assert.equal(w[1].week, '2026-12-08'); assert.equal(w[0].steps, 4000); assert.equal(w[1].rest_hr, 58);
  assert.equal(yearSpan('2026-12-28'), 358);   // a Monday: 51 weeks and that day
  assert.equal(yearSpan('2026-12-31'), 361);
  assert.equal(yearSpan('2027-01-03'), 364);   // a Sunday: 52 whole weeks
});

test('bar chart with an axis: numbers on the left, only the given labels, one bar marked', () => {
  const values = Array.from({ length: 30 }, (_, i) => ({ label: i % 5 ? '' : `d${i}`, value: i * 400 }));
  const svg = barChart({ values, title: 'Stappen', axis: true, fmt: (v) => v / 1000 + 'k' });
  assert.equal((svg.match(/<rect/g) || []).length, 30);
  assert.equal((svg.match(/class="bar accent"/g) || []).length, 1);
  assert.match(svg, />d25</); assert.doesNotMatch(svg, />11\.6k</);   // no number on every bar
  assert.match(svg, /class="grid"/); assert.match(svg, />10k</);
  assert.equal((barChart({ values, title: 'x', axis: true, mark: -1 }).match(/bar accent/g) || []).length, 0);
  assert.match(barChart({ values: [{ label: 'a', value: 0 }], title: 'leeg' }), /<svg/);
});

test('routeThumb: a route shape that fits its box', () => {
  assert.equal(routeThumb([]), ''); assert.equal(routeThumb([[51, 4]]), '');
  const long = Array.from({ length: 1000 }, (_, i) => [51 + i / 10000, 4 + Math.sin(i / 100) / 100, 0]);
  const svg = routeThumb(long);
  assert.match(svg, /^<svg class="rthumb" viewBox="0 0 96 64"/);
  const nums = svg.match(/d="([^"]+)"/)[1].split(/[ML ]/).filter(Boolean).map(Number);
  assert.ok(nums.length <= 2 * 81);                               // at most 80 points are drawn
  for (let i = 0; i < nums.length; i += 2) { assert.ok(nums[i] >= 0 && nums[i] <= 96); assert.ok(nums[i + 1] >= 0 && nums[i + 1] <= 64); }
  assert.match(routeThumb([[51, 4], [51, 4]]), /<svg/);          // two equal points do not break it
});

test('weatherAdvice: into the wind, unless rain is likely there and another side is drier', async () => {
  const { weatherAdvice, rideHours, planWeather } = await import('../src/weather.js');
  assert.equal(rideHours(30), 2); assert.equal(rideHours(10, 'walk'), 2); assert.equal(rideHours(400), 8); assert.equal(rideHours(1), 1);
  const same = (p) => Array.from({ length: 8 }, () => [p, p]);
  // Wind from the south-west, dry everywhere: leave to the south-west.
  let a = weatherAdvice({ wind: [{ speed: 20, dir: 220 }, { speed: 24, dir: 230 }], rainHere: [10, 10], rainBy: same(10) });
  assert.equal(a.heading, 225); assert.equal(a.why, 'wind'); assert.equal(a.wind.kmh, 22); assert.equal(a.text, 'Wind 22 km/u uit ZW · tegenwind eerst · regenkans 10 %');
  // 350° and 10° are north, not south.
  a = weatherAdvice({ wind: [{ speed: 15, dir: 350 }, { speed: 15, dir: 10 }], rainHere: [0], rainBy: same(0) });
  assert.equal(a.heading, 0);
  // Rain likely into the wind, the east much drier: go east.
  const by = same(80); by[2] = [30, 30];
  a = weatherAdvice({ wind: [{ speed: 20, dir: 225 }], rainHere: [80], rainBy: by });
  assert.equal(a.heading, 90); assert.equal(a.why, 'rain'); assert.equal(a.rain.there, 30); assert.match(a.text, /^Droogst richting O: regenkans 30 % \(80 % tegen de wind in\)/);
  // A little drier elsewhere is not enough against the wind.
  const by2 = same(40); by2[2] = [25, 25];
  assert.equal(weatherAdvice({ wind: [{ speed: 20, dir: 225 }], rainHere: [40], rainBy: by2 }).why, 'wind');
  // Hardly any wind: the drier side wins sooner.
  assert.equal(weatherAdvice({ wind: [{ speed: 4, dir: 225 }], rainHere: [40], rainBy: by2 }).heading, 90);
  assert.throws(() => weatherAdvice({ wind: [], rainHere: [], rainBy: [] }));

  // The request: nine rounded places, as many hours as the trip takes; an outage gives a clear message.
  let url = '';
  const place = (dir) => ({ hourly: { wind_speed_10m: [18, 18], wind_direction_10m: [dir, dir], precipitation_probability: [5, 5] } });
  const ok = async (u) => { url = String(u); return { ok: true, json: async () => Array.from({ length: 9 }, () => place(270)) }; };
  const w = await planWeather({ start: [50.12345, 4.98765], km: 40, sport: 'bike' }, ok);
  assert.equal(w.heading, 270); assert.equal(w.hours, 2);
  const q = new URL(url).searchParams;
  assert.equal(q.get('latitude').split(',').length, 9); assert.equal(q.get('latitude').split(',')[0], '50.12'); assert.equal(q.get('forecast_hours'), '2');
  await assert.rejects(planWeather({ start: [51.5, 3.5], km: 40 }, async () => ({ ok: false, status: 500 })), /niet bereikbaar/);
  await assert.rejects(planWeather({ start: ['x', 4], km: 40 }, ok), /vertrekpunt/);
});

test('smokespots: a place kind with its reasons and score, and a kind of stop', async () => {
  const { toPoi, POI_KINDS } = await import('../src/pois.js');
  const { cleanStops } = await import('../src/stops.js');
  assert.equal(POI_KINDS.smoke, 'Smokespots');
  const p = toPoi({ kind: 'smoke', osm_id: 'n12', amenity: 'picnic', name: '', lat: 50.8, lon: 4.1, hours: 'picknicktafel · water op 10 m', brand: '6.5', cuisine: null, cycling: false, food: false });
  assert.deepEqual([p.kind, p.type, p.why, p.score, p.hours, p.plain], ['smoke', 'picnic', 'picknicktafel · water op 10 m', 6.5, null, false]);
  // No name in OpenStreetMap: a title from the seat and the strongest reason; a real name stays.
  assert.equal(p.name, 'Picknicktafel aan het water');
  const { smokeTitle } = await import('../src/pois.js');
  assert.equal(smokeTitle('bench', 'bank · water op 90 m · open zicht'), 'Bank met open zicht');
  assert.equal(smokeTitle('viewpoint', 'uitkijkpunt · open zicht · aan fietspad of veldweg'), 'Uitkijkpunt langs het fietspad');
  assert.equal(smokeTitle('shelter', 'schuilhut'), 'Schuilhut');
  assert.equal(toPoi({ kind: 'smoke', osm_id: 'n13', amenity: 'viewpoint', name: 'De Slokkert', lat: 50.8, lon: 4.1, hours: 'uitkijkpunt', brand: '8' }).name, 'De Slokkert');
  assert.deepEqual(cleanStops([{ lat: 50.8, lon: 4.1, kind: 'smoke', id: 'n12' }]), [{ name: 'Smokespot', kind: 'smoke', lat: 50.8, lon: 4.1, id: 'n12' }]);
});

test('route page: stops sit between the junctions, in riding order', async () => {
  const V = await import('../src/views.js');
  const r = { id: 7, name: 'Nieuwheidsloopje', distance_m: 9000, ascent_m: 40, points: [[50.9, 4.0, 0], [50.91, 4.0, 0], [50.9, 4.0, 0]],
    stops: [{ name: 'Bank aan het water', kind: 'smoke', lat: 50.905, lon: 4.0, at: 4200 }] };
  const nodes = [{ ref: '12', at: 0 }, { ref: '34', at: 3000 }, { ref: '56', at: 6000 }];
  const page = String(V.routePage({ r, chart: '', geo: {}, csrf: 'x', nodes, net: 'rwn' }));
  const row = page.slice(page.indexOf('class="noderow"'), page.indexOf('</p>', page.indexOf('class="noderow"')));
  const order = ['>12<', '>34<', 'Bank aan het water', '>56<'].map((t) => row.indexOf(t));
  assert.ok(order.every((i) => i > 0), 'all four are in the row');
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(row, /en tussenstops/);
  // Without stops the row is as before.
  assert.doesNotMatch(String(V.routePage({ r: { ...r, stops: [] }, chart: '', geo: {}, csrf: 'x', nodes, net: 'rwn' })), /nodestop/);
});

test('health analysis: findings from fixed rules, fitted to the profile', () => {
  const day = (i) => new Date(Date.UTC(2026, 10, 1) + i * 86400000).toISOString().slice(0, 10);
  // 60 days: the first 30 calm (9,000 steps, 7u30, 52), the last 30 worse (5,000 steps, 6u, 58).
  const rows = Array.from({ length: 60 }, (_, i) => ({ day: day(i), steps: i < 30 ? 9000 : 5000, sleep: i < 30 ? 27000 : 21600,
    rest_hr: i < 30 ? 52 : 58, kcal: 2400, active_s: 1800, spo2: null }));
  const profile = cleanProfile({ birthYear: '1985', sex: 'm', heightCm: '180', weightKg: '82,5' }, 2026);
  assert.deepEqual(profile, { birthYear: 1985, sex: 'm', heightCm: 180, weightKg: 82.5 });
  assert.equal(ageOf(profile, '2026-12-30'), 41);
  assert.equal(bmrOf(profile, '2026-12-30'), Math.round(10 * 82.5 + 6.25 * 180 - 5 * 41 + 5));
  const f = analyse({ rows, profile, today: day(59), sport: { now: { n: 3, seconds: 10800, km: 60 }, before: { n: 6, seconds: 21600, km: 120 } }, maxHr: 190 });
  const by = Object.fromEntries(f.map((x) => [x.key, x]));
  assert.equal(by.slaap.tone, 'note'); assert.match(by.slaap.text, /minder dan de 7 tot 9 uur/); assert.match(by.slaap.text, /1u30 minder/);
  assert.equal(by.stappen.tone, 'note'); assert.match(by.stappen.text, /3\.000 onder/); assert.match(by.stappen.text, /44 % minder/);
  assert.equal(by.rusthartslag.tone, 'note'); assert.match(by.rusthartslag.text, /6 hoger dan de 30 dagen ervoor/);
  assert.equal(by.actief.tone, 'good');                       // 30 min a day = 210 min a week
  assert.match(by.sport.text, /6 activiteiten/);
  assert.match(by.calorieen.text, /1,4 keer je rustverbruik: licht actief/);
  assert.equal(by.bmi.value, '25,5'); assert.equal(by.bmi.tone, 'note');
  assert.match(by.maxhartslag.text, /ongeveer 179/);          // Tanaka for 41, against 190 set
  // The maximum heart rate: measured values go before the estimate for the age (179 here).
  const top = (maxHr, peakHr, p = profile) => analyse({ rows, profile: p, today: day(59), maxHr, peakHr }).find((x) => x.key === 'maxhartslag');
  assert.equal(top(190, 192).tone, 'good'); assert.match(top(190, 192).text, /drie dagen 192 of meer.*190 past daarbij/); assert.doesNotMatch(top(190, 192).text, /179 dichter/);
  assert.equal(top(180, 192).tone, 'note'); assert.match(top(180, 192).text, /te laag.*op ongeveer 192/);
  assert.match(top(200, 170).text, /hoogstens twee dagen boven 170.*179 dichter/);   // never went to the limit: the estimate
  assert.match(top(200, 188).text, /188 dichter/);              // measured above the estimate: that one
  assert.equal(top(182, 176), undefined); assert.equal(top(182, null), undefined);
  assert.equal(top(190, 170, {}), undefined);                   // no age: a low measured value proves nothing
  assert.match(top(180, 192, {}).text, /te laag/); assert.doesNotMatch(top(180, 192, {}).text, /null|Tanaka/);
  assert.equal(by.profiel, undefined); assert.equal(by.dekking, undefined); assert.equal(by.zuurstof, undefined);
  // Without a profile and with hardly any data: it says so and draws no conclusions.
  const thin = analyse({ rows: rows.map((r, i) => (i > 33 ? { ...r, steps: 0, sleep: 0, rest_hr: null, kcal: null, active_s: null } : r)), profile: cleanProfile({ birthYear: '1700', sex: 'x' }), today: day(59) });
  assert.deepEqual(thin.map((x) => x.key), ['dekking', 'profiel']);
  // What the language model gets: figures only, and the model's text comes back as safe HTML.
  const input = modelInput({ rows, profile, today: day(59), findings: f, maxHr: 190 });
  assert.equal(input.profiel.leeftijd, 41); assert.equal(input.laatste_30_dagen.length, 30); assert.equal(input.laatste_30_dagen[0].slaap_uur, 6);
  assert.equal(JSON.stringify(input).includes('1985'), false);
  assert.equal(proseHtml('Kort.\n## Slaap <b>\n- **6u** per nacht\n- <script>x</script>\n\nKlaar'),
    '<p>Kort.</p><h3>Slaap &lt;b&gt;</h3><ul><li><b>6u</b> per nacht</li><li>&lt;script&gt;x&lt;/script&gt;</li></ul><p>Klaar</p>');
});
