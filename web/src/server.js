import crypto from 'node:crypto';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { sql, migrate, getSetting, setSetting } from './db.js';
import * as auth from './auth.js';
import * as V from './views.js';
import { DEFAULT_LOOK, normalizeLook, watchFont, cleanFont } from './look.js';
import { fontList, fontCategory, fontCss, fontNamesCss, fontTtf, fontFile } from './fonts.js';
import { activityStats, ascentOf, hrPerPoint, hrZones, routeLength, routeKind, mergeRides } from './stats.js';
import { parseActivityGpx, parseRouteGpx, activityToGpx, routeToGpx, safeFileName } from './gpx.js';
import { lineChart, barChart, routeThumb } from './charts.js';
import { cleanHealth, saveHealth, hasHealth, healthDay, healthTrend, periodStats, weeksOf, yearSpan, healthLast, healthFirstDay, healthMonths, HEALTH_SOURCES } from './health.js';
import { analyse, cleanProfile, modelInput } from './analysis.js';
import { coachConfigured, writeAnalysis, CoachError } from './coach.js';
import { localNodes, replaceNodes, routeNodes } from './nodes.js';
import { POI_KINDS, PoiError, poisIn, replacePois } from './pois.js';
import { cleanStops, insertStops, insertStopsOrdered, stopsAlong, sortAlong, itinerary, removeSpurs } from './stops.js';
import { storeLinks, commitLinks, linesInBox } from './network.js';
import { planOnNetwork, planOnNetworkLonger, planNetworkLoop } from './netplan.js';
import { planFlat } from './flat.js';
import { planWeather, WeatherError } from './weather.js';
import { setNodeSource, SPORTS, SURFACES, profileFor, sportLabel, NETWORKS, PlanError, BusyError, orsRoom, planRoute, planNodeLoop, planDirectedLoop, planLoopVia, planLongerTo, networkNodes, plannerConfigured, searchAddress, suggestAddress, nameAt, reverseRefName } from './planner.js';

export const app = new Hono();
const SPORT_KEYS = ['cycling', 'running', 'walking'];
const IMPORT_SOURCES = ['garmin', 'googlefit', 'strava'];
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://sport.zegmaarmanu.be').replace(/\/$/, '');

app.use('*', secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    imgSrc: ["'self'", 'data:', 'https://tile.openstreetmap.org'],
    styleSrc: ["'self'", "'unsafe-inline'"],   // Leaflet sets inline styles
    scriptSrc: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
  },
  referrerPolicy: 'strict-origin-when-cross-origin',   // OSM tile policy wants a referer
}));
app.use('*', bodyLimit({ maxSize: 25 * 1024 * 1024, onError: (c) => c.text('Bestand te groot (max. 25 MB)', 413) }));

// Scripts and styles change with every deploy: the browser and the app ask again each time
// (answered with "not changed" when they are the same), so nobody keeps an old planner.
app.use('/static/*', async (c, next) => { await next(); c.header('Cache-Control', 'no-cache'); });
app.use('/static/leaflet/*', serveStatic({ root: './node_modules/leaflet/dist', rewriteRequestPath: (p) => p.replace(/^\/static\/leaflet/, '') }));
app.use('/static/*', serveStatic({ root: './public', rewriteRequestPath: (p) => p.replace(/^\/static/, '') }));

// The look (accent colour and font) for site, phone and watch, kept in memory.
let lookCache = null;
export async function currentLook() {
  if (!lookCache) lookCache = normalizeLook(await getSetting('look', DEFAULT_LOOK));
  return lookCache;
}
async function saveLook(v) { lookCache = normalizeLook(v); await setSetting('look', lookCache); return lookCache; }

// Theme (per device, in a cookie) and CSRF token for the layout.
app.use('*', async (c, next) => {
  if (c.req.path.startsWith('/static/') || c.req.path.startsWith('/font/')) return next();
  const look = await currentLook().catch(() => DEFAULT_LOOK);
  const t = getCookie(c, 'gvs_theme');
  const theme = t === 'light' || t === 'auto' ? t : 'dark';
  const app = getCookie(c, 'gvs_app') === '1';
  return V.requestCtx.run({ theme, app, look, csrf: auth.hasSession(c) ? auth.csrfToken(c) : '', path: c.req.path }, next);
});

// Fonts from Google, served from here (see fonts.js). The chosen font for everyone; any font
// only for the settings page preview, after login.
const fontHeaders = { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=86400' };
app.get('/font/look.css', async (c) => {
  const { font, font2 } = await currentLook();
  const css = await Promise.all([...new Set([font, font2])].filter(Boolean).map((f) => fontCss(f).catch(() => null)));
  return c.body(css.filter(Boolean).join('\n'), 200, fontHeaders);
});
// A cut-down font file: the letters of one font's name, for the list in the settings.
app.get('/font/kit', async (c) => {
  const q = ['kit', 'skey', 'v'].filter((k) => c.req.query(k)).map((k) => `${k}=${c.req.query(k)}`).join('&');
  const f = await fontFile(`l/font?${q}`).catch(() => null);
  if (!f) return c.notFound();
  return c.body(f.body, 200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'public, max-age=31536000, immutable' });
});
app.get('/font/file/*', async (c) => {
  const f = await fontFile(c.req.path.slice('/font/file/'.length)).catch(() => null);
  if (!f) return c.text('Niet gevonden', 404);
  return c.body(f.body, 200, { 'Content-Type': f.type, 'Cache-Control': 'public, max-age=31536000, immutable' });
});

app.get('/healthz', async (c) => { await sql`SELECT 1`; return c.text('ok'); });

const ip = (c) => (c.req.header('x-forwarded-for') || '').split(',')[0].trim() || 'local';

// === Login ===

app.get('/login', (c) => c.html(V.loginPage({ next: safeNext(c.req.query('next')) })));
app.post('/login', async (c) => {
  const body = await c.req.parseBody();
  const next = safeNext(body.next);
  if (!auth.loginAllowed(ip(c))) return c.html(V.loginPage({ error: 'Te veel pogingen. Probeer het over 15 minuten opnieuw.', next }), 429);
  if (!auth.checkPassword(body.password || '')) {
    auth.loginFailed(ip(c));
    return c.html(V.loginPage({ error: 'Dat wachtwoord klopt niet.', next }), 401);
  }
  auth.loginSucceeded(ip(c));
  auth.startSession(c);
  return c.redirect(next);
});
// The Android app opens the site in a WebView: its first request carries the phone's
// bearer token, which starts a normal web session.
app.get('/app-login', async (c) => {
  if (!(await auth.tokenValid(c.req.header('authorization')))) return c.redirect('/login');
  auth.startSession(c);
  return c.redirect(safeNext(c.req.query('next')));
});
/** True when the elevations differ by at least 1 m (a GPX without elevation has all zeros). */
function hasRelief(eles) {
  let lo = Infinity, hi = -Infinity;
  for (const e of eles) { if (e < lo) lo = e; if (e > hi) hi = e; }
  return hi - lo >= 1;
}
function safeNext(n) { return typeof n === 'string' && /^\/(?!\/)/.test(n) ? n : '/'; }

// === API for the phone (bearer token) ===

setNodeSource(localNodes);

const api = new Hono();
api.use('*', async (c, next) => {
  if (!(await auth.tokenValid(c.req.header('authorization')))) return c.json({ error: 'unauthorized' }, 401);
  await next();
});
// The app also takes the max. heart rate from here, for the zones on the watch.
api.get('/ping', async (c) => c.json({ ok: true, maxHr: await getSetting('maxHr', 190), look: await lookForPhone() }));

/** The look for the phone app and the watch: accent, both fonts and their TrueType files, watch font. */
async function lookForPhone() {
  const look = await currentLook();
  const category = look.font ? await fontCategory(look.font).catch(() => null) : null;
  const ttf = look.font ? await fontTtf(look.font).catch(() => null) : null;
  // The second font's files only when it is another one (the app from 2.13.0-beta.14 uses it for plain text).
  const ttf2 = look.font2 && look.font2 !== look.font ? await fontTtf(look.font2).catch(() => null) : null;
  return { ...look, ttf, ttf2, watchFont: watchFont(look.font, category) };
}

// Health data from the watch, collected by the phone. Body: { minutes: [[t, steps, hr, vmc, light]],
// days: [{ day, steps, ... }], sessions: [{ kind, start, duration }], source? }; t and start in unix
// seconds. source 'garmin' or 'googlefit' comes from scripts/import-*.py; without it the watch.
api.post('/health', async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!b || (Array.isArray(b.minutes) && b.minutes.length > 50000)) return c.json({ error: 'invalid body' }, 400);
  const source = HEALTH_SOURCES.includes(b.source) ? b.source : 'pebble';
  trendCache = null;
  return c.json({ ok: true, ...(await saveHealth(cleanHealth(b), source)) });
});

// What the phone did to fetch health from the watch at night (HealthSync.log on the phone):
// the last 60 lines, shown on the settings page.
api.post('/phone-log', async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!b || !Array.isArray(b.log)) return c.json({ error: 'invalid body' }, 400);
  const log = b.log.slice(-60).filter((e) => Array.isArray(e) && Number.isFinite(+e[0]) && typeof e[1] === 'string')
    .map((e) => [Number(e[0]), e[1].slice(0, 200)]);
  await setSetting('phoneLog', { at: Date.now(), log });
  return c.json({ ok: true });
});

api.post('/activities', async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!b || !Array.isArray(b.points) || b.points.length > 300000) return c.json({ error: 'invalid body' }, 400);
  const points = b.points.filter(validPoint).map((p) => [Number(p[0]), Number(p[1]), Number(p[2]), Number(p[3]) || 0]);
  const hr = (Array.isArray(b.hr) ? b.hr : []).filter((h) => Array.isArray(h) && h.length >= 2 && Number.isFinite(+h[0]) && +h[1] > 0 && +h[1] < 260).map((h) => [Number(h[0]), Number(h[1])]);
  if (points.length < 2) return c.json({ error: 'too few points' }, 400);
  // History from an export (scripts/import-garmin.py, import-googlefit.py, import-strava.py): skipped
  // when an activity from any source (an export can even hold one twice) is the same one: they
  // overlap for at least 60% of the shorter one, and the distances differ by less than 30% or they
  // start within 5 minutes of each other (a sparse old track measures shorter).
  const source = IMPORT_SOURCES.includes(b.source) ? b.source : 'phone';
  const clientId = typeof b.clientId === 'string' ? b.clientId.slice(0, 100) : null;
  if (source !== 'phone') {
    let lo = Infinity, hi = -Infinity;
    for (const p of points) { if (p[0] < lo) lo = p[0]; if (p[0] > hi) hi = p[0]; }
    const t0 = new Date(lo), t1 = new Date(hi), len = (hi - lo) / 1000;
    const d = activityStats([...points].sort((x, y) => x[0] - y[0]), []).distanceM;
    const [dup] = await sql`
      WITH c AS (
        SELECT id, distance_m, started_at AS a0, started_at + make_interval(secs => greatest(elapsed_s, duration_s, 1)) AS a1
        FROM activities
        WHERE client_id IS DISTINCT FROM ${clientId} AND started_at < ${t1} AND started_at > ${t0}::timestamptz - interval '2 days')
      SELECT id FROM c
      WHERE a1 > ${t0}
        AND extract(epoch FROM least(a1, ${t1}::timestamptz) - greatest(a0, ${t0}::timestamptz))
            >= 0.6 * least(extract(epoch FROM a1 - a0), ${len}::float8)
        AND (${d}::float8 < 100 OR distance_m BETWEEN 0.7 * ${d}::float8 AND 1.3 * ${d}::float8
             OR abs(extract(epoch FROM a0 - ${t0}::timestamptz)) < 300)
      ORDER BY abs(extract(epoch FROM a0 - ${t0}::timestamptz)) LIMIT 1`;
    if (dup) {
      // A name the person chose (from Strava) replaces an automatic one on the ride already here.
      if (b.customName === true && typeof b.name === 'string' && b.name.trim()) {
        await sql`UPDATE activities SET name = ${b.name.trim().slice(0, 120)}, updated_at = now() WHERE id = ${dup.id}
          AND (source <> 'phone' OR name ~ '^(Ochtend|Middag|Avond)(rit|loop|wandeling|activiteit)$')`;
      }
      return c.json({ id: String(dup.id), skipped: true });
    }
  }
  const id = await saveActivity({
    clientId,
    sport: SPORT_KEYS.includes(b.sport) ? b.sport : 'cycling',
    name: typeof b.name === 'string' ? b.name.slice(0, 120) : '',
    points, hr, source, interrupted: !!b.interrupted,
  });
  // Sending an export again also brings its (corrected) name.
  if (source !== 'phone' && typeof b.name === 'string' && b.name.trim()) await sql`UPDATE activities SET name = ${b.name.trim().slice(0, 120)} WHERE id = ${id}`;
  // An export carries the device's own climbing figure (barometer): better than one from GPS heights.
  const ascent = Number(b.ascentM);
  if (source !== 'phone' && Number.isFinite(ascent) && ascent >= 0 && ascent < 20000) await sql`UPDATE activities SET ascent_m = ${ascent} WHERE id = ${id}`;
  return c.json({ id });
});

api.get('/routes', async (c) => c.json(
  (await sql`SELECT id, name, distance_m, updated_at FROM routes ORDER BY created_at DESC`)
    .map((r) => ({ id: String(r.id), name: r.name, distanceM: r.distance_m, updatedAt: r.updated_at })),
));
/**
 * Junctions of a saved route: only for a route planned over junctions (on that network). A route
 * the planner made over ordinary roads has none, even where it happens to pass some; for an
 * imported GPX it is unknown how it was made, so the network it follows best.
 */
function junctionsOf(r, want) {
  const src = r.source || '';
  const m = /^plan-(?:loop|nodes)-(rcn|rwn)$/.exec(src);
  if (src.startsWith('plan-') && !m) return Promise.resolve({ net: null, nodes: [] });
  return routeNodes(r.points, m ? [m[1]] : want).catch(() => ({ net: null, nodes: [] }));
}
api.get('/routes/:id{[0-9]+}', async (c) => {
  const [r] = await sql`SELECT id, name, points, stops, source, updated_at FROM routes WHERE id = ${c.req.param('id')}`;
  if (!r) return c.json({ error: 'not found' }, 404);
  // Junctions the route passes, for the watch's "next junction" box.
  const { net, nodes } = await junctionsOf(r);
  // Stops (tussenstops): [[name, lat, lon, at, kind], ...], in riding order.
  const stops = (r.stops || []).map((s) => [s.name, s.lat, s.lon, s.at, s.kind]);
  return c.json({ id: String(r.id), name: r.name, points: r.points, net, nodes, stops, updatedAt: r.updated_at });
});
// Own copy of the junctions, sent by scripts/import-nodes.py: { net, nodes: [[osmId, ref, lat, lon], ...] }.
// Own copy of places to stop (map layers), sent by scripts/import-pois.py: { kind, pois: [[osmId, amenity, name, lat, lon, hours, brand, cuisine, cycling, food], ...] }.
api.post('/pois', async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!b || !POI_KINDS[b.kind] || !Array.isArray(b.pois) || b.pois.length < 100 || b.pois.length > 300000) {
    return c.json({ error: 'invalid body' }, 400);
  }
  try {
    return c.json({ kind: b.kind, count: await replacePois(b.kind, b.pois) });
  } catch (e) {
    if (e instanceof PoiError) return c.json({ error: e.message }, 400);
    throw e;
  }
});
api.post('/nodes', async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!b || !NETWORKS[b.net] || !Array.isArray(b.nodes) || b.nodes.length < 100 || b.nodes.length > 500000) {
    return c.json({ error: 'invalid body' }, 400);
  }
  return c.json({ net: b.net, count: await replaceNodes(b.net, b.nodes) });
});
// Official links between the junctions, sent in parts by scripts/import-nodes.py; the
// commit switches the planner to the new set once all parts arrived.
api.post('/links', async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!b || !NETWORKS[b.net] || !/^\d{8,20}$/.test(String(b.gen)) || !Array.isArray(b.links) || !b.links.length || b.links.length > 50000) {
    return c.json({ error: 'invalid body' }, 400);
  }
  return c.json({ net: b.net, stored: await storeLinks(b.net, String(b.gen), b.links) });
});
api.post('/links/commit', async (c) => {
  const b = await c.req.json().catch(() => null);
  if (!b || !NETWORKS[b.net] || !/^\d{8,20}$/.test(String(b.gen)) || !(Number(b.total) > 0)) return c.json({ error: 'invalid body' }, 400);
  const r = await commitLinks(b.net, String(b.gen), Number(b.total));
  return c.json({ net: b.net, ...r }, r.ok ? 200 : 400);
});
app.route('/api', api);

function validPoint(p) {
  return Array.isArray(p) && p.length >= 3 && Number.isFinite(+p[0]) &&
    Math.abs(+p[1]) <= 90 && Math.abs(+p[2]) <= 180 && Number.isFinite(+p[1]) && Number.isFinite(+p[2]);
}

/** Inserts or updates (same clientId) an activity, with all statistics computed here. */
export async function saveActivity({ clientId, sport, name, points, hr, source, interrupted = false }) {
  points.sort((a, b) => a[0] - b[0]);
  hr.sort((a, b) => a[0] - b[0]);
  const s = activityStats(points, hr);
  const row = {
    client_id: clientId, sport, name: name || defaultName(sport, points[0][0]),
    started_at: new Date(points[0][0]), duration_s: s.durationS, elapsed_s: s.elapsedS,
    distance_m: s.distanceM, ascent_m: s.ascentM, avg_speed_ms: s.avgSpeedMs, max_speed_ms: s.maxSpeedMs,
    avg_hr: s.avgHr, max_hr: s.maxHr, points: sql.json(points), hr: sql.json(hr), source, interrupted,
  };
  const [r] = clientId
    ? await sql`INSERT INTO activities ${sql(row)} ON CONFLICT (client_id) DO UPDATE SET
        sport = EXCLUDED.sport, started_at = EXCLUDED.started_at, duration_s = EXCLUDED.duration_s,
        elapsed_s = EXCLUDED.elapsed_s, distance_m = EXCLUDED.distance_m, ascent_m = EXCLUDED.ascent_m,
        avg_speed_ms = EXCLUDED.avg_speed_ms, max_speed_ms = EXCLUDED.max_speed_ms, avg_hr = EXCLUDED.avg_hr,
        max_hr = EXCLUDED.max_hr, points = EXCLUDED.points, hr = EXCLUDED.hr, interrupted = EXCLUDED.interrupted,
        updated_at = now()
      RETURNING id`
    : await sql`INSERT INTO activities ${sql(row)} RETURNING id`;
  return String(r.id);
}

function defaultName(sport, t) {
  const h = Number(new Intl.DateTimeFormat('nl-BE', { timeZone: 'Europe/Brussels', hour: 'numeric', hourCycle: 'h23' }).format(new Date(t)));
  const part = h < 12 ? 'Ochtend' : h < 18 ? 'Middag' : 'Avond';
  return `${part}${{ cycling: 'rit', running: 'loop', walking: 'wandeling' }[sport] || 'activiteit'}`;
}

// === Web pages (session) ===

const web = new Hono();
web.use('*', async (c, next) => {
  // Mounted at '/': let public paths through (they have their own handlers above).
  if (/^\/(login|app-login|healthz|static\/|api\/)/.test(c.req.path)) return next();
  if (!auth.hasSession(c)) {
    if (c.req.method !== 'GET') return c.text('Niet ingelogd', 401);
    return c.redirect(`/login?next=${encodeURIComponent(c.req.path)}`);
  }
  if (c.req.method === 'POST') {
    const ct = c.req.header('content-type') || '';
    if (ct.includes('form')) {
      const body = await c.req.parseBody({ all: true });
      if (!auth.csrfValid(c, body.csrf)) return c.text('Formulier verlopen, laad de pagina opnieuw.', 403);
      c.set('body', body);
    }
  }
  await next();
});
const csrf = (c) => auth.csrfToken(c);

// Distance in the parts of a period: the days of this week or month, the months of this year.
const WEEKDAYS = ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'];
// Overzicht and Activiteiten are one page: a period (week, month, year, everything) and a sport
// are chosen at the top; the numbers and a chart for that choice on one side, its activities
// on the other. ?periode=week|maand|jaar|alles &sport= &op=YYYY-MM-DD (a day in the period) &pagina=
const PERIODS = { week: 'week', maand: 'month', jaar: 'year', alles: null };
const actThumbCache = new Map();   // activity id -> { key, svg }
const activitiesOverview = async (c) => {
  const q = c.req.query();
  const sport = SPORT_KEYS.includes(q.sport) ? q.sport : null;
  const today = localToday();
  let periode = Object.hasOwn(PERIODS, q.periode) ? q.periode : null;
  if (!periode) {
    // Nothing chosen: the shortest period that has the latest activity in it, so the page never opens empty.
    const [last] = await sql`SELECT (date_trunc('week', ${today}::date) <= d) AS week, (date_trunc('month', ${today}::date) <= d) AS maand, (date_trunc('year', ${today}::date) <= d) AS jaar
      FROM (SELECT (max(started_at) AT TIME ZONE 'Europe/Brussels')::date AS d FROM activities WHERE ${sport}::text IS NULL OR sport = ${sport}) x`;
    periode = !last || last.week === null || last.week ? 'week' : last.maand ? 'maand' : last.jaar ? 'jaar' : 'alles';
  }
  const unit = PERIODS[periode];
  const on = /^\d{4}-\d{2}-\d{2}$/.test(q.op || '') && q.op <= today ? q.op : today;
  // The period's first day, the first day after it, and the periods before and after.
  let span = { a: null, b: null, prev: null, next: null, before: null };
  if (unit) {
    [span] = await sql`SELECT to_char(s, 'YYYY-MM-DD') AS a, to_char(s + i, 'YYYY-MM-DD') AS b,
        to_char(s - i, 'YYYY-MM-DD') AS prev, to_char(s + i, 'YYYY-MM-DD') AS next
      FROM (SELECT date_trunc(${unit}, ${on}::date)::date AS s, ('1 ' || ${unit})::interval AS i) x`;
    if (span.next > today) span.next = null;
  }
  const inSpan = (col) => (unit
    ? sql`${col} >= (${span.a}::timestamp AT TIME ZONE 'Europe/Brussels') AND ${col} < (${span.b}::timestamp AT TIME ZONE 'Europe/Brussels')`
    : sql`true`);
  const bySport = sql`(${sport}::text IS NULL OR sport = ${sport})`;
  const [tot] = await sql`SELECT count(*)::int AS count, coalesce(sum(distance_m), 0) AS distance, coalesce(sum(duration_s), 0)::int AS duration,
      coalesce(sum(ascent_m), 0) AS ascent, coalesce(max(distance_m), 0) AS longest
    FROM activities WHERE ${inSpan(sql`started_at`)} AND ${bySport}`;
  // The same period before this one, to say whether it is more or less.
  let before = null;
  if (unit) {
    [before] = await sql`SELECT coalesce(sum(distance_m), 0) AS distance, count(*)::int AS count FROM activities
      WHERE started_at >= (${span.prev}::timestamp AT TIME ZONE 'Europe/Brussels') AND started_at < (${span.a}::timestamp AT TIME ZONE 'Europe/Brussels') AND ${bySport}`;
  }
  // The chart: days of a week or month, months of a year, years of everything.
  const bucket = unit === 'year' ? 'month' : unit ? 'day' : 'year';
  const parts = unit
    ? await sql`SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(sum(a.distance_m), 0) AS distance
        FROM generate_series(${span.a}::timestamp, ${span.b}::timestamp - ('1 ' || ${bucket})::interval, ('1 ' || ${bucket})::interval) AS d
        LEFT JOIN activities a ON date_trunc(${bucket}, a.started_at AT TIME ZONE 'Europe/Brussels') = d AND (${sport}::text IS NULL OR a.sport = ${sport})
        GROUP BY d ORDER BY d`
    : await sql`SELECT to_char(date_trunc('year', started_at AT TIME ZONE 'Europe/Brussels'), 'YYYY-MM-DD') AS day, sum(distance_m) AS distance
        FROM activities WHERE ${bySport} GROUP BY 1 ORDER BY 1`;
  const dayNo = (r) => Number(r.day.slice(8, 10));
  const chart = tot.count ? String(barChart({
    title: unit === 'year' ? 'Afstand per maand' : unit ? 'Afstand per dag' : 'Afstand per jaar',
    fmt: (v) => Math.round(v / 1000), axis: true, h: 300,
    mark: parts.findIndex((r) => (unit === 'year' ? r.day.slice(0, 7) === today.slice(0, 7) : unit ? r.day === today : r.day.slice(0, 4) === today.slice(0, 4))),
    values: parts.map((r, i) => ({
      label: unit === 'week' ? WEEKDAYS[i] : unit === 'year' ? MONTHS[i] : unit ? (dayNo(r) % 7 === 1 ? String(dayNo(r)) : '') : r.day.slice(0, 4),
      value: r.distance,
      title: `${unit === 'year' ? MONTHS[i] : unit ? V.dateShort(r.day) : r.day.slice(0, 4)}: ${V.km(r.distance)}`,
    })),
  })) : '';
  // The list, in pages, each ride with a little map (kept per ride until the ride changes).
  const per = 6;
  const pages = Math.max(1, Math.ceil(tot.count / per));
  const page = Math.min(Math.max(Math.floor(Number(q.pagina)) || 1, 1), pages);
  const list = await sql`SELECT id, name, sport, started_at, updated_at, distance_m, duration_s, avg_hr, ascent_m, avg_speed_ms FROM activities
    WHERE ${inSpan(sql`started_at`)} AND ${bySport} ORDER BY started_at DESC LIMIT ${per} OFFSET ${(page - 1) * per}`;
  const key = (a) => String(new Date(a.updated_at).getTime());
  const miss = list.filter((a) => (actThumbCache.get(String(a.id)) || {}).key !== key(a));
  if (miss.length) {
    for (const p of await sql`SELECT id, points FROM activities WHERE id IN ${sql(miss.map((a) => a.id))}`) {
      const a = miss.find((x) => String(x.id) === String(p.id));
      actThumbCache.set(String(p.id), { key: key(a), svg: routeThumb((p.points || []).map((pt) => [pt[1], pt[2]])) });
    }
    while (actThumbCache.size > 600) actThumbCache.delete(actThumbCache.keys().next().value);
  }
  for (const a of list) a.thumb = (actThumbCache.get(String(a.id)) || {}).svg || '';
  const [{ any }] = await sql`SELECT EXISTS (SELECT 1 FROM activities) AS any`;
  const health = (await hasHealth()) ? await healthDay(today) : null;
  return c.html(V.activitiesPage({
    list, sport, periode, on: on === today ? null : on, span, tot, before, chart, page, pages, any, today: health, csrf: csrf(c),
  }));
};
web.get('/', activitiesOverview);

// Before 2026-12-16 this section was called Ritten (/ritten): old links, bookmarks and older
// app versions still land on the right page.
const oldRides = (c) => {
  const u = new URL(c.req.url);
  return c.redirect(u.pathname.replace(/^\/ritten/, '/activiteiten') + u.search, c.req.method === 'GET' ? 301 : 307);
};
web.all('/ritten', oldRides);
web.all('/ritten/*', oldRides);

web.get('/activiteiten', activitiesOverview);

web.post('/activiteiten/import', async (c) => {
  const body = c.get('body');
  const files = [].concat(body.files || []).filter((f) => f && typeof f.text === 'function');
  const fallbackSport = SPORT_KEYS.includes(body.sport) ? body.sport : 'cycling';
  for (const f of files) {
    const g = parseActivityGpx(await f.text());
    if (g.points.length < 2) continue;
    const start = new Date(g.points[0][0]);
    const [dup] = await sql`SELECT id FROM activities WHERE abs(extract(epoch FROM started_at - ${start})) < 60 LIMIT 1`;
    if (dup) continue;
    await saveActivity({ clientId: null, sport: g.sport || fallbackSport, name: g.name, points: g.points, hr: g.hr, source: 'gpx' });
  }
  return c.redirect('/activiteiten');
});

const idParam = '/:id{[0-9]+}';

web.get(`/activiteiten${idParam}`, async (c) => {
  const [a] = await sql`SELECT * FROM activities WHERE id = ${c.req.param('id')}`;
  if (!a) return c.html(V.notFoundPage(true), 404);
  const s = activityStats(a.points, a.hr);
  const xs = s.series.dist.map((d) => d / 1000);
  const fmtKm = (x) => `${Math.round(x * 10) / 10}`;
  // Each chart with its tab name: the ride page shows one at a time.
  const charts = [
    ['Hoogte', hasRelief(a.points.map((p) => p[3])) ? lineChart({ xs, ys: a.points.map((p) => p[3]), title: 'Hoogte', unit: 'm', fmtX: fmtKm, fill: true }) : ''],
    ['Snelheid', lineChart({ xs, ys: s.series.speed.map((v) => v * 3.6), title: 'Snelheid', unit: 'km/u', fmtX: fmtKm })],
    ['Hartslag', a.hr.length ? lineChart({ xs, ys: hrPerPoint(a.points, a.hr), title: 'Hartslag', unit: 'bpm', fmtX: fmtKm, accent: true }) : ''],
  ].filter(([, svg]) => svg).map(([label, svg]) => ({ label, svg: String(svg) }));
  const maxHr = await getSetting('maxHr', 190);
  return c.html(V.activityPage({ a, charts, zones: hrZones(a.hr, maxHr), maxHr, geo: geoOf(a.points.map((p) => [p[1], p[2]])), csrf: csrf(c) }));
});

web.get('/activiteiten/:file{[0-9]+\\.gpx}', async (c) => {
  const id = c.req.param('file').replace('.gpx', '');
  const [a] = await sql`SELECT name, sport, points, hr FROM activities WHERE id = ${id}`;
  if (!a) return c.notFound();
  return gpxResponse(c, activityToGpx(a), safeFileName(a.name));
});

web.post(`/activiteiten${idParam}/naam`, async (c) => {
  const body = c.get('body');
  // The title form sends only the name, the sport menu only the sport.
  const name = body.name === undefined ? null : String(body.name).trim().slice(0, 120);
  const sport = SPORT_KEYS.includes(body.sport) ? body.sport : null;
  await sql`UPDATE activities SET name = coalesce(${name}, name), sport = coalesce(${sport}, sport), updated_at = now() WHERE id = ${c.req.param('id')}`;
  return c.redirect(`/activiteiten/${c.req.param('id')}`);
});

// Several rides chosen in the list: merge them into one new ride (the chosen rides stay),
// or delete them all.
web.post('/activiteiten/selectie', async (c) => {
  const body = c.get('body');
  const ids = [...new Set([].concat(body.ids || []).map(String).filter((x) => /^[0-9]{1,18}$/.test(x)))];
  const back = SPORT_KEYS.includes(body.sport) ? `/activiteiten?sport=${body.sport}` : '/activiteiten';
  if (body.do === 'delete' && ids.length) {
    await sql`DELETE FROM activities WHERE id IN ${sql(ids)}`;
    return c.redirect(back);
  }
  if (body.do === 'merge' && ids.length >= 2) {
    const rows = await sql`SELECT name, sport, points, hr FROM activities WHERE id IN ${sql(ids)}`;
    const m = rows.length >= 2 ? mergeRides(rows) : null;
    if (m && m.points.length >= 2) {
      const id = await saveActivity({ clientId: null, sport: m.sport, name: m.name, points: m.points, hr: m.hr, source: 'merge' });
      return c.redirect(`/activiteiten/${id}`);
    }
  }
  return c.redirect(back);
});

web.post(`/activiteiten${idParam}/verwijderen`, async (c) => {
  await sql`DELETE FROM activities WHERE id = ${c.req.param('id')}`;
  return c.redirect('/activiteiten');
});

// === Routes ===

const thumbCache = new Map();   // route id -> { key, svg }
web.get('/routes', async (c) => {
  const list = (await sql`SELECT id, name, distance_m, ascent_m, created_at, source, jsonb_array_length(points) AS n,
      jsonb_array_length(stops) AS nstops, points->0 AS a, points->-1 AS b FROM routes ORDER BY created_at DESC`).map((r) => ({ ...r, ...routeKind(r) }));
  // A little map per route. The points are only read for routes whose picture is not kept yet.
  const key = (r) => `${r.n}:${JSON.stringify(r.a)}:${JSON.stringify(r.b)}`;
  const miss = list.filter((r) => (thumbCache.get(String(r.id)) || {}).key !== key(r)).map((r) => r.id);
  if (miss.length) {
    const byId = new Map(list.map((r) => [String(r.id), r]));
    for (const p of await sql`SELECT id, points FROM routes WHERE id IN ${sql(miss)}`) {
      thumbCache.set(String(p.id), { key: key(byId.get(String(p.id))), svg: routeThumb(p.points) });
    }
  }
  for (const id of thumbCache.keys()) if (!list.some((r) => String(r.id) === id)) thumbCache.delete(id);
  for (const r of list) r.thumb = (thumbCache.get(String(r.id)) || {}).svg || '';
  return c.html(V.routesPage({ list, csrf: csrf(c), error: c.req.query('fout') ? 'In dat bestand stond geen route.' : '' }));
});

web.post('/routes/import', async (c) => {
  const body = c.get('body');
  const files = [].concat(body.files || []).filter((f) => f && typeof f.text === 'function');
  let lastId = null;
  for (const f of files) {
    const g = parseRouteGpx(await f.text());
    if (g.points.length < 2) continue;
    const name = (g.name || f.name.replace(/\.gpx$/i, '') || 'Route').slice(0, 120);
    const [r] = await sql`INSERT INTO routes (name, distance_m, ascent_m, points, source)
      VALUES (${name}, ${routeLength(g.points)}, ${ascentOf(g.points.map((p) => p[2]))}, ${sql.json(g.points)}, 'gpx') RETURNING id`;
    lastId = r.id;
  }
  if (!lastId) return c.redirect('/routes?fout=1');
  return c.redirect(files.length === 1 ? `/routes/${lastId}` : '/routes');
});

// === Route planner ===

web.get('/plannen', async (c) => {
  const edit = /^[0-9]{1,18}$/.test(c.req.query('route') || '') ? await routeForEdit(c.req.query('route')) : null;
  return c.html(V.planPage({ configured: plannerConfigured(), sports: SPORTS, surfaces: SURFACES, networks: NETWORKS, csrf: csrf(c), home: await getSetting('home', null), edit }));
});

/**
 * A saved route back in the planner ("Aanpassen in de planner"): the planner's answers as far
 * as the route tells them (how it was planned is in its source; sport and via points are not
 * stored, so a junction route gives its junctions and a road route its start and end), plus
 * the route itself as the shown plan, so it only changes once something is changed.
 */
async function routeForEdit(id) {
  const [r] = await sql`SELECT id, name, points, source, stops, distance_m, ascent_m FROM routes WHERE id = ${id}`;
  if (!r || r.points.length < 2) return null;
  const pts = r.points, a = pts[0], z = pts[pts.length - 1];
  const m = /^plan-(loop|point|nodes)(?:-(rcn|rwn))?$/.exec(r.source || '');
  const kind = m ? m[1] : routeLength([a, z]) < 80 ? 'loop' : 'point';
  const net = m && m[2] ? m[2] : kind === 'nodes' ? 'rcn' : null;
  const walk = net === 'rwn' || /wandel|lopen/i.test(r.name);
  let junctions = [];
  if (kind === 'nodes') junctions = (await routeNodes(pts, [net]).catch(() => ({ nodes: [] }))).nodes.map((n) => ({ lat: n.lat, lon: n.lon, ref: n.ref }));
  const token = crypto.randomUUID();
  for (const [k, v] of previews) if (Date.now() - v.at > 3600_000 || previews.size > 50) previews.delete(k);
  previews.set(token, { at: Date.now(), name: r.name, points: pts, source: r.source, stops: r.stops || [] });
  const passed = net ? (await routeNodes(pts, [net]).catch(() => ({ nodes: [] }))).nodes.map((n) => ({ ref: n.ref, at: n.at })) : [];
  return {
    id: String(r.id), name: r.name, trip: kind === 'loop' ? 'loop' : 'to', via: net || 'road', sport: walk ? 'walk' : 'bike',
    km: Math.max(1, Math.round(r.distance_m / 1000)),
    start: junctions.length ? junctions[0] : { lat: a[0], lon: a[1] },
    picked: kind === 'nodes' ? junctions.slice(1) : kind === 'point' ? [{ lat: z[0], lon: z[1], end: true }] : [],
    stops: (r.stops || []).map((st) => ({ lat: st.lat, lon: st.lon, name: st.name, kind: st.kind, id: st.id })),
    res: { preview: token, name: r.name, distanceM: r.distance_m, ascentM: r.ascent_m, line: pts.map((p) => [p[0], p[1]]),
      stops: r.stops || [], nodes: passed },
  };
}

web.get('/plannen/knooppunten', async (c) => {
  const q = c.req.query();
  try {
    return c.json(await networkNodes({ net: q.net, south: q.s, west: q.w, north: q.n, east: q.e, maxSpan: 0.7 }));
  } catch (e) {
    return c.json({ error: e instanceof PlanError ? e.message : 'Knooppunten ophalen lukte niet.' }, e instanceof PlanError ? 400 : 502);
  }
});

// Places on the planner map (cafés, coffee, food): ?kinds=cafe,food&s=&w=&n=&e=
web.get('/plannen/plekken', async (c) => {
  const q = c.req.query();
  try {
    // The phone says how many fit on its screen without overlapping (limit), within 20-400.
    const limit = Math.min(Math.max(Number(q.limit) || 250, 20), 400);
    return c.json(await poisIn({ kinds: q.kinds, south: q.s, west: q.w, north: q.n, east: q.e, limit }));
  } catch (e) {
    if (e instanceof PoiError) return c.json({ error: e.message }, 400);
    console.error('plekken', e);
    return c.json({ error: 'Plekken ophalen lukte niet.' }, 502);
  }
});
// The official links in view, drawn under the junctions on the planner map.
web.get('/plannen/netwerk', async (c) => {
  const q = c.req.query();
  const box = [q.s, q.w, q.n, q.e].map(Number);
  if (!NETWORKS[q.net] || !box.every(Number.isFinite) || box[2] - box[0] > 0.6 || box[3] - box[1] > 1) return c.json({ lines: [] });
  const lines = await linesInBox({ net: q.net, south: box[0], west: box[1], north: box[2], east: box[3] });
  return c.json({ lines: lines || [] });
});

web.get('/plannen/suggesties', async (c) => {
  const q = c.req.query();
  return c.json(await suggestAddress({ q: q.q, lat: q.lat, lon: q.lon, zoom: q.z }));
});

web.get('/plannen/adres', async (c) => {
  const q = c.req.query();
  return c.json({ name: await nameAt({ lat: q.lat, lon: q.lon }) });
});

// Which way a round trip should leave, from wind and rain (see weather.js).
web.get('/plannen/weer', async (c) => {
  const q = c.req.query();
  try {
    return c.json(await planWeather({ start: [q.lat, q.lon], km: q.km, sport: q.sport }));
  } catch (e) {
    return c.json({ error: e instanceof WeatherError ? e.message : 'Het weerbericht lukte niet.' }, e instanceof WeatherError ? 400 : 502);
  }
});

web.get('/plannen/zoek', async (c) => {
  const q = c.req.query();
  try {
    return c.json(await searchAddress({ q: q.q, south: q.s, west: q.w, north: q.n, east: q.e }));
  } catch (e) {
    return c.json({ error: e instanceof PlanError ? e.message : 'Zoeken lukte niet. Probeer het zo opnieuw.' }, e instanceof PlanError ? 400 : 502);
  }
});

// Slider (wanted share unpaved, 0..1) -> the profile family to start from, and the shares
// those profiles usually reach in Flanders (measured: road bike 5 %, bike 16 %, mountain bike 24 %).
const TYPICAL = { paved: 0.05, mixed: 0.16, offroad: 0.25 };
const LADDER = ['paved', 'mixed', 'offroad'];
function surfaceFor(want) { return want < 0.1 ? 'paved' : want < 0.21 ? 'mixed' : 'offroad'; }
/** The surface to plan with and, with a slider value, its neighbour towards the wish (deduplicated by profile). */
function surfaceCandidates(want, surface, sport) {
  if (want === null) return [surface];
  const i = LADDER.indexOf(surface), j = want > TYPICAL[surface] ? i + 1 : i - 1;
  const out = [surface];
  if (j >= 0 && j < LADDER.length && profileFor(sport, LADDER[j]) !== profileFor(sport, surface)) out.push(LADDER[j]);
  return out;
}
/** How far a route's unpaved share is from the wish (0 when no wish or unknown). */
function surfaceGap(sf, want) {
  if (want === null || !sf) return 0;
  const all = sf.paved + sf.unpaved + sf.unknown;
  return all > 0 ? Math.abs(sf.unpaved / all - want) : 0;
}

const previews = new Map();   // planned but not yet saved: token -> { at, name, points, source }

web.post('/plannen', async (c) => {
  if (!auth.csrfValid(c, c.req.header('x-csrf'))) return c.json({ error: 'Pagina verlopen, laad ze opnieuw.' }, 403);
  const b = await c.req.json().catch(() => null);
  if (!b) return c.json({ error: 'Ongeldige aanvraag.' }, 400);
  const mode = ['point', 'loop', 'nodes', 'target'].includes(b.mode) ? b.mode : 'point';
  // A target without a route: one point, the watch compass points to it. Needs no planner.
  if (mode === 'target') {
    const p = Array.isArray(b.points) ? b.points[b.points.length - 1] : null;
    const lat = Number(p?.[0]), lon = Number(p?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return c.json({ error: 'Kies een doel op de kaart.' }, 400);
    const name = String(b.name || '').trim().slice(0, 120) || `Doel ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    const [r] = await sql`INSERT INTO routes (name, distance_m, ascent_m, points, source)
      VALUES (${name}, 0, 0, ${sql.json([[lat, lon, 0]])}, 'plan-target') RETURNING id`;
    return c.json({ id: String(r.id) });
  }
  try {
    const nodeLoop = mode === 'loop' && NETWORKS[b.net];
    // Wanted share of unpaved road (the slider, 0-100 %), or the old three-way choice.
    const wantPct = Number(b.unpaved);
    const want = b.unpaved === undefined || b.unpaved === null || b.unpaved === '' || !Number.isFinite(wantPct) ? null : Math.min(Math.max(wantPct, 0), 100) / 100;
    let surface = want !== null ? surfaceFor(want) : SURFACES[b.surface] ? b.surface : 'mixed';
    const profile = profileFor(b.sport, surface);
    const net = NETWORKS[b.net] ? b.net : 'rcn';
    const netProfile = profileFor(net === 'rwn' ? 'walk' : (b.sport === 'ebike' ? 'ebike' : 'bike'), surface);
    // Junction routes follow the official links when the own copy covers the area.
    // Departure direction of a round trip in degrees (0 = north), or null to let the seed choose.
    const heading = b.heading === null || b.heading === undefined || b.heading === '' ? null : Number(b.heading);
    // Stops (cafés, food, own stops): the route must pass them. In "Naar punt" and between chosen
    // junctions each goes where it makes the smallest detour; a loop goes round past them.
    const stops = cleanStops(b.stops);
    let viaIndex = new Map();
    if (stops.length && (mode === 'point' || mode === 'nodes')) {
      if (!Array.isArray(b.points) || b.points.length < 2) throw new PlanError(mode === 'nodes' ? 'Kies minstens twee knooppunten (of één, vanaf je locatie).' : 'Kies minstens een vertrek- en eindpunt.');
      // Dragged into an order in the route list: keep it; otherwise the smallest detour decides.
      const merged = (b.ordered === true ? insertStopsOrdered : insertStops)(b.points, stops);
      b.points = merged.map((x) => x.p);
      merged.forEach((x, i) => { if (x.stop) viaIndex.set(i, x.stop); });
    }
    let plan = null;
    // As flat as possible: several routes, the one with the least climbing wins (see flat.js).
    // Each "another loop" compares a fresh set, so the seeds never overlap.
    const flat = b.flat === true, seed0 = Number(b.seed) || 0, km0 = Number(b.km) || 0;
    const seeds = (n) => Array.from({ length: n }, (_, i) => seed0 * n + i);
    const overNet = (seed, km = b.km) => planOnNetworkLonger({ net, stops: b.points, profile: netProfile, unpaved: want, via: viaIndex, km, heading, seed });
    const loopNet = (seed) => planNetworkLoop({ net, start: Array.isArray(b.points) ? b.points[0] : null, km: b.km, seed, heading, profile: netProfile, unpaved: want, via: stops, ordered: b.ordered === true });
    const wayBack = { heights: plannerConfigured() ? netProfile : null, network: true };
    if (flat && mode === 'nodes') {
      const first = await overNet(seed0);
      // The way asked for, and two that bend out a little to either side.
      if (first) {
        const km = km0 > 0 ? km0 : (first.distanceM / 1000) * 1.2;
        plan = await planFlat([async () => first, () => overNet(0, km), () => overNet(1, km)], { ...wayBack, targetM: km0 * 1000 });
      }
    } else if (flat && nodeLoop) plan = await planFlat(seeds(5).map((s) => () => loopNet(s)), { ...wayBack, targetM: km0 * 1000 });
    else if (mode === 'nodes') plan = await overNet(seed0);
    else if (nodeLoop) plan = await loopNet(seed0);
    const wanted = mode === 'nodes' || nodeLoop;
    if (!plan) {
      if (!plannerConfigured()) throw new PlanError('De routeplanner is nog niet ingesteld (ORS_API_KEY ontbreekt).');
      // openrouteservice cannot aim at a share of unpaved road: plan with the profile that fits
      // the slider and its neighbour, and keep the one closest to what was asked.
      const loopStart = Array.isArray(b.points) ? b.points[0] : null;
      const viaOrs = (surf, seed = seed0, climb = '') => mode === 'loop' && stops.length
        ? planLoopVia({ profile: profileFor(nodeLoop ? (b.net === 'rwn' ? 'walk' : 'bike') : b.sport, surf) + climb, start: loopStart, km: b.km, heading, seed, stops, ordered: b.ordered === true })
        : nodeLoop
        ? planNodeLoop({ net: b.net, start: Array.isArray(b.points) ? b.points[0] : null, km: b.km, seed, heading, surface: surf })
        : mode === 'loop' && Number.isFinite(heading)
          ? planDirectedLoop({ profile: profileFor(b.sport, surf) + climb, start: Array.isArray(b.points) ? b.points[0] : null, km: b.km, heading, seed })
          : mode === 'point' && (Number(b.km) > 0 || Number.isFinite(heading))
            ? planLongerTo({ profile: profileFor(b.sport, surf) + climb, points: b.points, km: b.km, seed, heading })
            : planRoute({ profile: profileFor(b.sport, surf) + climb, points: b.points, roundTripKm: mode === 'loop' ? Number(b.km) || 0 : 0, seed, alternatives: climb ? 3 : 0 });
      if (flat) {
        // A steered loop takes up to three requests: fewer to compare when the minute is filling up.
        const n = Math.max(1, Math.min(mode === 'loop' ? 4 : 2, Math.floor(orsRoom() / 3)));
        const makers = mode === 'loop' || km0 > 0 ? seeds(n).map((s) => () => viaOrs(surface, s, '+flat')) : [() => viaOrs(surface, seed0, '+flat')];
        if (mode === 'point' && orsRoom() > 6) makers.push(() => viaOrs(surface));   // the usual way may be the flattest
        plan = await planFlat(makers, { targetM: km0 * 1000 });
      } else {
      // The neighbour is an extra: not when this minute's requests are half used up already.
      const all = surfaceCandidates(want, surface, nodeLoop ? (b.net === 'rwn' ? 'walk' : 'bike') : b.sport);
      const tries = orsRoom() >= 20 ? all : all.slice(0, 1);
      const got = await Promise.allSettled(tries.map((surf) => viaOrs(surf)));
      let bestI = -1;
      got.forEach((r, i) => {
        if (r.status !== 'fulfilled') return;
        if (bestI < 0 || surfaceGap(r.value.surface, want) < surfaceGap(got[bestI].value.surface, want) - 0.02) bestI = i;
      });
      if (bestI < 0) throw got[0].reason;
      plan = got[bestI].value;
      surface = tries[bestI];
      }
    }
    // A round trip never rides into a street just to turn back (a generated waypoint in a dead end).
    if (mode === 'loop') plan = { ...plan, points: removeSpurs(plan.points, stops) };
    const label = sportLabel(b.sport, surface);
    let rawRefs = plan.refs || (Array.isArray(b.refs) ? b.refs.map((r) => String(r).slice(0, 8)).slice(0, 50) : []);
    // "Omdraaien": the same route ridden the other way round.
    if (b.reverse === true) { plan = { ...plan, points: [...plan.points].reverse() }; rawRefs = [...rawRefs].reverse(); }
    // Where the route passes each stop, in riding order (a loop may have reordered them).
    const along = stopsAlong(plan.points, sortAlong(plan.points, stops)).map(({ off, ...st }) => st);
    const refs = rawRefs.filter((r, i) => r !== rawRefs[i - 1]);   // 04-04 when two junctions share a number
    const lengthM = routeLength(plan.points);
    // The junctions you pass, with where (metres): the route list and the junction strip.
    const passed = wanted ? (await routeNodes(plan.points, [net]).catch(() => ({ nodes: [] }))).nodes
      .map((n) => ({ ref: n.ref, at: n.at })) : [];
    const kmText = `${Math.round(lengthM / 1000)} km`;
    // The part that tells routes apart comes first: the watch menu shows only ~20 characters.
    const name = String(b.name || '').trim().slice(0, 120) || (
      nodeLoop ? `${refs.join('-')} rondje ${kmText}`.slice(0, 120)
        : mode === 'nodes' && refs.length ? `${refs.join('-')} ${net === 'rwn' ? 'wandelen' : 'fietsen'}`.slice(0, 120)
          : mode === 'loop' ? `Rondje ${kmText} ${label.toLowerCase()}`
            : `${label} ${V.km(lengthM)}`);
    // Not saved yet: the planner shows it first, "Bewaren" stores it (POST /plannen/bewaar).
    const token = crypto.randomUUID();
    for (const [k, v] of previews) if (Date.now() - v.at > 3600_000 || previews.size > 50) previews.delete(k);
    // The source says how it was planned, with the network for a junction route: plan-loop-rcn, plan-point, ...
    previews.set(token, { at: Date.now(), name, points: plan.points, source: 'plan-' + mode + (wanted ? '-' + net : ''), stops: along });
    return c.json({ preview: token, name, distanceM: lengthM, ascentM: ascentOf(plan.points.map((p) => p[2])),
      line: plan.points.map((p) => [p[0], p[1]]), refs, network: !!plan.offNetwork, offNetwork: plan.offNetwork?.length || 0,
      noLinks: wanted && !plan.offNetwork, surface: plan.surface || null, stops: along, minKm: plan.minKm || null, nodes: passed,
      flat: flat ? { compared: plan.compared || 0, steepestM: plan.steepestM ?? null, known: plan.ascentM !== null && plan.ascentM !== undefined, estimate: wanted && !!plan.offNetwork } : null });
  } catch (e) {
    if (e instanceof BusyError) return c.json({ error: e.message, retryS: e.retryS }, 503);
    if (!(e instanceof PlanError)) console.error('plan failed', e);
    return c.json({ error: e instanceof PlanError ? e.message : 'Plannen lukte niet. Probeer het zo opnieuw.' }, e instanceof PlanError ? 400 : 502);
  }
});

web.post('/plannen/bewaar', async (c) => {
  if (!auth.csrfValid(c, c.req.header('x-csrf'))) return c.json({ error: 'Pagina verlopen, laad ze opnieuw.' }, 403);
  const b = await c.req.json().catch(() => null);
  const p = b && previews.get(String(b.preview));
  if (!p) return c.json({ error: 'Deze route is verlopen. Plan ze opnieuw.' }, 400);
  previews.delete(String(b.preview));
  const name = String(b.name || '').trim().slice(0, 120) || p.name;
  // Changed in the planner ("Aanpassen in de planner"): the saved route gets the new version.
  if (/^[0-9]{1,18}$/.test(String(b.replace || ''))) {
    const [u] = await sql`UPDATE routes SET name = ${name}, distance_m = ${routeLength(p.points)}, ascent_m = ${ascentOf(p.points.map((q) => q[2]))},
      points = ${sql.json(p.points)}, source = ${p.source}, stops = ${sql.json(p.stops || [])}, updated_at = now() WHERE id = ${String(b.replace)} RETURNING id`;
    if (u) return c.json({ id: String(u.id) });
  }
  const [r] = await sql`INSERT INTO routes (name, distance_m, ascent_m, points, source, stops)
    VALUES (${name}, ${routeLength(p.points)}, ${ascentOf(p.points.map((q) => q[2]))}, ${sql.json(p.points)}, ${p.source}, ${sql.json(p.stops || [])}) RETURNING id`;
  return c.json({ id: String(r.id) });
});

web.get(`/routes${idParam}`, async (c) => {
  const [r] = await sql`SELECT * FROM routes WHERE id = ${c.req.param('id')}`;
  if (!r) return c.html(V.notFoundPage(true), 404);
  const xs = [0];
  for (let i = 1; i < r.points.length; i++) xs.push(xs[i - 1] + routeLength([r.points[i - 1], r.points[i]]) / 1000);
  // No elevation in the GPX (all the same): leave the chart out.
  const eles = r.points.map((p) => p[2]);
  const chart = !hasRelief(eles) ? '' : lineChart({ xs, ys: eles, title: 'Hoogte', unit: 'm', fmtX: (x) => `${Math.round(x * 10) / 10}`, fill: true });
  const { net, nodes } = await junctionsOf(r);
  return c.html(V.routePage({ r, chart: String(chart), geo: geoOf(r.points.map((p) => [p[0], p[1]])), csrf: csrf(c), nodes, net, ready: c.req.query('klaar') === '1', flipped: c.req.query('omgedraaid') === '1',
    then: c.req.query('gpx') === '1' ? 'gpx' : c.req.query('watch') === '1' ? 'watch' : '' }));
});

// The route as a junction strip to print (or save as PDF): every junction and stop in riding
// order with the kilometres in between, like the paper strips, to follow it without a phone.
web.get(`/routes${idParam}/strip`, async (c) => {
  const [r] = await sql`SELECT id, name, distance_m, points, stops, source FROM routes WHERE id = ${c.req.param('id')}`;
  if (!r) return c.html(V.notFoundPage(true), 404);
  // The network it was planned on (from the planner or the route page), else the best match.
  const want = NETWORKS[c.req.query('net')] ? [c.req.query('net')] : undefined;
  const { net, nodes } = await junctionsOf(r, want);
  const a = r.points[0], z = r.points[r.points.length - 1];
  const loop = r.points.length > 2 && routeLength([a, z]) < 80;
  const items = itinerary({ lengthM: r.distance_m, nodes, stops: r.stops || [], loop });
  return c.html(V.stripPage({ r, net, items, print: c.req.query('print') === '1' }));
});

web.get('/routes/:file{[0-9]+\\.gpx}', async (c) => {
  const [r] = await sql`SELECT name, points FROM routes WHERE id = ${c.req.param('file').replace('.gpx', '')}`;
  if (!r) return c.notFound();
  return gpxResponse(c, routeToGpx(r), safeFileName(r.name, 'route'));
});

web.post(`/routes${idParam}/naam`, async (c) => {
  const name = String(c.get('body').name || '').trim().slice(0, 120);
  if (name) await sql`UPDATE routes SET name = ${name}, updated_at = now() WHERE id = ${c.req.param('id')}`;
  return c.redirect(`/routes/${c.req.param('id')}`);
});

// Ride a saved route the other way round: the same points in reverse order. Climbing changes
// (what went down now goes up); a name that starts with junction numbers gets them reversed too.
web.post(`/routes${idParam}/omdraaien`, async (c) => {
  const [r] = await sql`SELECT name, points, stops FROM routes WHERE id = ${c.req.param('id')}`;
  if (!r) return c.html(V.notFoundPage(true), 404);
  if (r.points.length > 1) {
    const points = [...r.points].reverse();
    const name = reverseRefName(r.name);
    // Stops come in the other order, each as far from the new start as it was from the old end.
    const stops = stopsAlong(points, [...(r.stops || [])].reverse().map(({ at, ...st }) => st)).map(({ off, ...st }) => st);
    await sql`UPDATE routes SET points = ${sql.json(points)}, name = ${name}, ascent_m = ${ascentOf(points.map((q) => q[2]))},
      stops = ${sql.json(stops)}, updated_at = now() WHERE id = ${c.req.param('id')}`;
  }
  return c.redirect(`/routes/${c.req.param('id')}?omgedraaid=1`);
});

// Several routes chosen in the list: delete them all.
web.post('/routes/selectie', async (c) => {
  const body = c.get('body');
  const ids = [...new Set([].concat(body.ids || []).map(String).filter((x) => /^[0-9]{1,18}$/.test(x)))];
  if (body.do === 'delete' && ids.length) await sql`DELETE FROM routes WHERE id IN ${sql(ids)}`;
  return c.redirect('/routes');
});

web.post(`/routes${idParam}/verwijderen`, async (c) => {
  await sql`DELETE FROM routes WHERE id = ${c.req.param('id')}`;
  return c.redirect('/routes');
});

// === Pairing and settings ===

web.get('/koppel', (c) => c.html(V.pairPage({ csrf: csrf(c) })));
web.post('/koppel', async (c) => {
  const name = String(c.get('body').name || 'Telefoon').trim().slice(0, 60) || 'Telefoon';
  const token = await auth.createToken(name);
  const link = `gvsports://pair?server=${encodeURIComponent(PUBLIC_URL)}&token=${encodeURIComponent(token)}`;
  c.header('Cache-Control', 'no-store');
  return c.html(V.pairPage({ link, token, csrf: csrf(c) }));
});

web.post('/weergave', (c) => {
  const body = c.get('body') || {};
  const theme = V.THEMES[body.theme] ? body.theme : 'dark';
  setCookie(c, 'gvs_theme', theme, { path: '/', maxAge: 400 * 86400, sameSite: 'Lax', httpOnly: true, secure: process.env.NODE_ENV === 'production' });
  return c.redirect(safeNext(body.next));
});
const localToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels' }).format(new Date());
const dayShift = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// Health as statistics: a period (day, 30 days, year) and a number (steps, heart rate, sleep);
// the page shows one chart at a time. The year of days is kept a few minutes (one heavy query).
let trendCache = null;
async function yearTrend(day) {
  if (trendCache && trendCache.day === day && Date.now() - trendCache.at < 5 * 60000) return trendCache.rows;
  const rows = await healthTrend(yearSpan(day), day);
  trendCache = { day, rows, at: Date.now() };
  return rows;
}
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
web.get('/gezondheid', async (c) => {
  const today = localToday();
  const q = c.req.query('dag');
  const day = /^\d{4}-\d{2}-\d{2}$/.test(q || '') && q <= today && !Number.isNaN(Date.parse(q)) ? q : today;
  const d = await healthDay(day);
  const all = await yearTrend(day);
  const trend = all.slice(-30), week = all.slice(-7), weeks = weeksOf(all);
  const H = 340;
  const hh = (h) => `${Math.floor(h)}u`;
  const lbl = (s) => s.slice(8, 10).replace(/^0/, '') + '/' + s.slice(5, 7).replace(/^0/, '');
  const k = (v) => (v >= 1000 ? (v / 1000).toFixed(v % 1000 && v < 10000 ? 1 : 0).replace('.', ',') + 'k' : v);
  const hrs = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',') + 'u';   // sleep goes into the charts in hours
  const wd = (s) => new Intl.DateTimeFormat('nl-BE', { timeZone: 'UTC', weekday: 'short' }).format(new Date(s + 'T12:00:00Z'));
  const month = (s) => MONTHS[Number(s.slice(5, 7)) - 1];
  const every5 = (i) => ((trend.length - 1 - i) % 5 === 0 ? lbl(trend[i].day) : '');
  // A month name under the first week of each month (not under the very first bar: it may be cut).
  const newMonth = (i) => (i > 0 && month(weeks[i].week) !== month(weeks[i - 1].week) ? month(weeks[i].week) : '');
  const charts = {
    dag: {
      stappen: barChart({ h: H, axis: true, mark: -1, title: 'Stappen per uur', fmt: k, values: d.hours.map((x) => ({ label: x.hour % 3 === 0 ? `${x.hour}u` : '', value: x.steps, title: `${x.hour}u: ${x.steps} stappen` })) }),
      hartslag: lineChart({ h: H, title: 'Hartslag', unit: 'slagen per minuut', xs: d.hr.map((r) => r[0] / 3600), ys: d.hr.map((r) => r[1]), fmtX: hh, accent: true }),
      slaap: barChart({ h: H, title: 'Slaap, de laatste 7 nachten', fmt: hrs, values: week.map((r) => ({ label: wd(r.day), value: r.sleep / 3600, title: `nacht voor ${V.dateShort(r.day)}: ${V.duration(r.sleep)}` })) }),
    },
    maand: {
      stappen: barChart({ h: H, axis: true, title: 'Stappen per dag', fmt: k, values: trend.map((r, i) => ({ label: every5(i), value: r.steps, title: `${V.dateShort(r.day)}: ${r.steps} stappen` })) }),
      hartslag: lineChart({ h: H, title: 'Rusthartslag per dag', unit: 'slagen per minuut', minStep: 1, xs: trend.map((_, i) => i), ys: trend.map((r) => r.rest_hr), fmtX: (i) => lbl(trend[Math.round(i)]?.day || ''), accent: true }),
      slaap: barChart({ h: H, axis: true, title: 'Slaap per nacht', fmt: hrs, values: trend.map((r, i) => ({ label: every5(i), value: r.sleep / 3600, title: `nacht voor ${V.dateShort(r.day)}: ${V.duration(r.sleep)}` })) }),
    },
    jaar: {
      stappen: barChart({ h: H, axis: true, title: 'Stappen per dag, gemiddeld per week', fmt: k, values: weeks.map((r, i) => ({ label: newMonth(i), value: r.steps, title: `week van ${V.dateShort(r.week)}: gemiddeld ${r.steps} stappen per dag` })) }),
      hartslag: lineChart({ h: H, title: 'Rusthartslag, gemiddeld per week', unit: 'slagen per minuut', minStep: 1, xs: weeks.map((_, i) => i), ys: weeks.map((r) => r.rest_hr), fmtX: (i) => month(weeks[Math.round(i)]?.week || '2000-01-01'), accent: true }),
      slaap: barChart({ h: H, axis: true, title: 'Slaap per nacht, gemiddeld per week', fmt: hrs, values: weeks.map((r, i) => ({ label: newMonth(i), value: r.sleep / 3600, title: `week van ${V.dateShort(r.week)}: gemiddeld ${V.duration(r.sleep)} per nacht` })) }),
    },
  };
  // The zones' maximum is a setting of now: no finding about it when looking at an earlier day.
  const findings = analyse({ rows: all, profile: await getSetting('profile', {}), today: day, sport: await sportWindows(day),
    ...(day === today ? { maxHr: await getSetting('maxHr', 190), peakHr: await peakHr(today) } : {}) });
  const written = await getSetting('healthAnalysis', null);
  const coach = { configured: coachConfigured(), busy: coachBusy, text: written?.text || '', at: written?.at || null, error: written?.error || '' };
  return c.html(V.healthPage({ day, today, prev: dayShift(day, -1), next: day < today ? dayShift(day, 1) : null, d, charts, stats: { maand: periodStats(trend), jaar: periodStats(all) }, last: await healthLast(), first: await healthFirstDay(), findings, coach, csrf: csrf(c) }));
});

// Recorded activities in the 30 days up to `day` and the 30 before, for the analysis.
async function sportWindows(day) {
  const [r] = await sql`
    SELECT count(*) FILTER (WHERE d > ${day}::date - 30)::int AS n1, coalesce(sum(duration_s) FILTER (WHERE d > ${day}::date - 30), 0)::int AS s1,
           coalesce(sum(distance_m) FILTER (WHERE d > ${day}::date - 30), 0) / 1000 AS km1,
           count(*) FILTER (WHERE d <= ${day}::date - 30)::int AS n0, coalesce(sum(duration_s) FILTER (WHERE d <= ${day}::date - 30), 0)::int AS s0,
           coalesce(sum(distance_m) FILTER (WHERE d <= ${day}::date - 30), 0) / 1000 AS km0
    FROM (SELECT (started_at AT TIME ZONE 'Europe/Brussels')::date AS d, duration_s, distance_m FROM activities) a
    WHERE d > ${day}::date - 60 AND d <= ${day}::date`;
  return { now: { n: r.n1, seconds: r.s1, km: Number(r.km1) }, before: { n: r.n0, seconds: r.s0, km: Number(r.km0) } };
}

// The heart rate reached on at least three days of sport in the two years up to `day`: the third
// highest of the day maxima. One or two odd peaks of a wrist sensor do not count. null when there are fewer days.
async function peakHr(day) {
  const r = await sql`
    SELECT max(max_hr)::int AS hr FROM (SELECT (started_at AT TIME ZONE 'Europe/Brussels')::date AS d, max_hr FROM activities WHERE max_hr BETWEEN 100 AND 230) a
    WHERE d > ${day}::date - interval '2 years' AND d <= ${day}::date
    GROUP BY d ORDER BY 1 DESC LIMIT 3`;
  return r.length === 3 ? r[2].hr : null;
}

// The written analysis: on a button only (each run costs money), one at a time, at most one
// per ten minutes. It runs after the answer is sent; the page reloads itself until it is there.
let coachBusy = false;
web.post('/gezondheid/analyse', async (c) => {
  const was = await getSetting('healthAnalysis', null);
  if (!coachConfigured() || coachBusy || (was?.at && Date.now() - Date.parse(was.at) < 10 * 60000 && !was.error)) return c.redirect('/gezondheid');
  coachBusy = true;
  (async () => {
    try {
      const today = localToday();
      const rows = await yearTrend(today);
      const profile = await getSetting('profile', {}), maxHr = await getSetting('maxHr', 190), peak = await peakHr(today);
      const findings = analyse({ rows, profile, today, sport: await sportWindows(today), maxHr, peakHr: peak });
      const sportMonths = await sql`
        SELECT to_char(date_trunc('month', started_at AT TIME ZONE 'Europe/Brussels'), 'YYYY-MM') AS maand, sport, count(*)::int AS aantal,
               round(sum(duration_s) / 360.0) / 10 AS uren, round(sum(distance_m) / 1000)::int AS km, round(avg(avg_hr))::int AS gem_hartslag
        FROM activities GROUP BY 1, 2 ORDER BY 1, 2`;
      const out = await writeAnalysis(modelInput({ rows, profile, today, findings, months: await healthMonths(), sportMonths: sportMonths.map((r) => ({ ...r, uren: Number(r.uren) })), maxHr, peakHr: peak }));
      await setSetting('healthAnalysis', { text: out.text, model: out.model, at: new Date().toISOString() });
    } catch (e) {
      if (!(e instanceof CoachError)) console.error('health analysis failed', e);
      const kept = await getSetting('healthAnalysis', null);
      await setSetting('healthAnalysis', { ...(kept || {}), error: e instanceof CoachError ? e.message : 'De analyse is mislukt. Probeer het later opnieuw.' });
    } finally { coachBusy = false; }
  })();
  return c.redirect('/gezondheid');
});

web.get('/instellingen', async (c) => {
  const tokens = await sql`SELECT id, name, created_at, last_used_at FROM api_tokens ORDER BY created_at DESC`;
  const look = await currentLook();
  return c.html(V.settingsPage({ profile: await getSetting('profile', {}), maxHr: await getSetting('maxHr', 190), home: await getSetting('home', null), phoneLog: await getSetting('phoneLog', null), tokens, csrf: csrf(c), saved: c.req.query('ok'), homeMissed: c.req.query('thuis') === '0', look, fontMissed: c.req.query('font') === '0', watchFontIdx: watchFont(look.font, look.font ? await fontCategory(look.font).catch(() => null) : null) }));
});
// Look: accent colour (watch colours with enough contrast) and font (any Google font).
web.post('/instellingen/look', async (c) => {
  const body = c.get('body') || {};
  const cur = await currentLook();
  const pick = (v, was) => (body.reset ? '' : v === undefined ? was : cleanFont(v));
  const font = pick(body.font, cur.font), font2 = pick(body.font2, cur.font2);
  for (const f of new Set([font, font2])) if (f && !(await fontCss(f).catch(() => null))) return c.redirect('/instellingen?font=0#weergave');
  await saveLook({ accent: body.reset ? DEFAULT_LOOK.accent : body.accent || cur.accent, font, font2 });
  return c.redirect('/instellingen?ok=1#weergave');
});
web.get('/instellingen/font.css', async (c) => {
  const css = await fontCss(c.req.query('f')).catch(() => null);
  return c.body(css || '', 200, fontHeaders);
});
// The font list: [name, kind] with kind s(ans) r (serif) d(isplay) h(andwriting) m(onospace), most used first.
const KIND = { 'sans-serif': 's', serif: 'r', display: 'd', handwriting: 'h', monospace: 'm' };
// (Not /instellingen/fonts.json: that used to give names only and browsers keep it for a day.)
web.get('/instellingen/fontlist.json', async (c) => c.json((await fontList()).map((f) => [f.family, KIND[f.category] || 's']), 200, { 'Cache-Control': 'private, max-age=86400' }));
// Each name in its own letter, for the part of the list in view: ?f=A|B|C (24 at most).
web.get('/instellingen/fontnames.css', async (c) => c.body(await fontNamesCss(String(c.req.query('f') || '').split('|')), 200, fontHeaders));
web.post('/instellingen', async (c) => {
  const maxHr = Math.round(Number(c.get('body').maxHr));
  if (maxHr >= 120 && maxHr <= 230) await setSetting('maxHr', maxHr);
  return c.redirect('/instellingen?ok=1#hartslag');
});
// Profile for the health analysis: year of birth, sex, height and weight. Empty fields are fine.
web.post('/instellingen/profiel', async (c) => {
  const body = c.get('body') || {};
  await setSetting('profile', cleanProfile(body));
  const maxHr = Math.round(Number(body.maxHr));   // one form, one Opslaan: the zones' maximum too
  if (maxHr >= 120 && maxHr <= 230) await setSetting('maxHr', maxHr);
  return c.redirect('/instellingen?ok=1#hartslag');
});
// Home address: put on the map once (Photon), so the planner can start or end there with one tap.
web.post('/instellingen/thuis', async (c) => {
  const q = String(c.get('body').home || '').trim().slice(0, 200);
  if (!q) { await sql`DELETE FROM settings WHERE key = 'home'`; return c.redirect('/instellingen?ok=1#thuis'); }
  const [hit] = await suggestAddress({ q, lat: 50.85, lon: 4.35, zoom: 8 });
  if (!hit) return c.redirect('/instellingen?thuis=0#thuis');
  await setSetting('home', { address: q, name: hit.name, lat: hit.lat, lon: hit.lon });
  return c.redirect('/instellingen?ok=1#thuis');
});
web.post('/instellingen/tokens/:id{[0-9]+}/intrekken', async (c) => {
  await sql`DELETE FROM api_tokens WHERE id = ${c.req.param('id')}`;
  return c.redirect('/instellingen#telefoons');
});
web.post('/logout', (c) => { auth.endSession(c); return c.redirect('/login'); });

app.route('/', web);
app.notFound((c) => c.html(V.notFoundPage(auth.hasSession(c)), 404));
app.onError((err, c) => {
  console.error(err);
  return c.text('Er ging iets mis.', 500);
});

function gpxResponse(c, body, filename) {
  c.header('Content-Type', 'application/gpx+xml; charset=utf-8');
  c.header('Content-Disposition', `attachment; filename="${filename}"`);
  return c.body(body);
}

/** Map line: at most ~1500 points, 5 decimals (~1 m). */
function geoOf(latlons) {
  const step = Math.max(1, Math.ceil(latlons.length / 1500));
  const out = latlons.filter((_, i) => i % step === 0 || i === latlons.length - 1);
  return out.map(([la, lo]) => [Math.round(la * 1e5) / 1e5, Math.round(lo * 1e5) / 1e5]);
}

if (process.env.NODE_ENV !== 'test') {
  await migrate();
  const port = Number(process.env.PORT || 3000);
  serve({ fetch: app.fetch, port }, () => console.log(`Sports HUB on :${port}`));
}
