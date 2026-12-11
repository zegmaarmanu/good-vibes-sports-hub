import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityStats, ascentOf, hrZones, routeLength } from '../src/stats.js';
import { parseActivityGpx, parseRouteGpx, activityToGpx, safeFileName } from '../src/gpx.js';
import { lineChart } from '../src/charts.js';
import { html, raw } from '../src/views.js';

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
