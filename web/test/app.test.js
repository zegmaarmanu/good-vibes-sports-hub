// Integration test against a real PostgreSQL (TEST_DATABASE_URL). Skipped without it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const DB = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = DB || 'postgres://none@127.0.0.1:1/none';
process.env.SESSION_SECRET = 'x'.repeat(40);
process.env.ADMIN_PASSWORD = 'geheim-wachtwoord';
process.env.PUBLIC_URL = 'https://sport.example';

// openrouteservice stand-in: a way with a hill, and with alternatives asked for also a flat one.
const { createServer } = await import('node:http');
const orsAsked = [];
const ors = createServer((q, r) => {
  let body = ''; q.on('data', (d) => { body += d; }); q.on('end', () => {
    const b = JSON.parse(body); orsAsked.push({ url: q.url, ...b });
    const way = (hill, d) => ({ geometry: { coordinates: [[4, 51, 5], [4 + d, 51.05, 5 + hill], [4.1, 51.1, 5]] }, properties: { summary: { distance: 13000 } } });
    r.setHeader('content-type', 'application/json');
    r.end(JSON.stringify({ features: b.alternative_routes ? [way(60, 0.05), way(8, 0.06)] : [way(60, 0.05)] }));
  });
});
await new Promise((ok) => ors.listen(0, '127.0.0.1', ok));
process.env.ORS_URL = `http://127.0.0.1:${ors.address().port}`;

const { app } = await import('../src/server.js');
const { sql, migrate } = await import('../src/db.js');
const opts = { skip: !DB && 'TEST_DATABASE_URL not set' };

let cookie = '';
const req = (path, init = {}) => app.fetch(new Request(`http://local${path}`, {
  ...init, headers: { ...(init.headers || {}), ...(cookie ? { cookie } : {}) },
}));
async function csrfFrom(path) {
  const page = await (await req(path)).text();
  return page.match(/name="csrf" value="([^"]+)"/)[1];
}

before(async () => {
  if (!DB) return;
  await sql`DROP SCHEMA public CASCADE`; await sql`CREATE SCHEMA public`;
  await migrate();
});
after(async () => { ors.close(); await sql.end({ timeout: 1 }); });

test('login, pairing, phone upload, pages, routes', opts, async () => {
  // Not logged in: pages redirect, API refuses.
  assert.equal((await req('/')).status, 302);
  assert.equal((await req('/api/ping')).status, 401);

  // Wrong then right password.
  const form = (o) => ({ method: 'POST', body: new URLSearchParams(o), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal((await req('/login', form({ password: 'nee' }))).status, 401);
  const ok = await req('/login', form({ password: 'geheim-wachtwoord', next: '/activiteiten' }));
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('location'), '/activiteiten');
  cookie = ok.headers.get('set-cookie').split(';')[0];

  // CSRF is required on forms.
  assert.equal((await req('/koppel', form({ name: 'x' }))).status, 403);
  const pair = await (await req('/koppel', form({ name: 'Pixel', csrf: await csrfFrom('/koppel') }))).text();
  const token = decodeURIComponent(pair.match(/token=([^"&]+)/)[1]);
  assert.match(pair, /gvsports:\/\/pair\?server=https%3A%2F%2Fsport.example/);

  // Phone API with the token.
  const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  assert.equal((await req('/api/ping', { headers: auth })).status, 200);

  // Look: accent colour for site, phone and watch (font left out: no Google in tests).
  assert.equal((await (await req('/api/ping', { headers: auth })).json()).look.accent, '#AAFF00');
  assert.doesNotMatch(await (await req('/instellingen')).text(), /--accent:/);
  await req('/instellingen/look', form({ csrf: await csrfFrom('/instellingen'), accent: '#FF5555' }));
  assert.match(await (await req('/instellingen')).text(), /--accent:#FF5555/);
  await req('/instellingen/look', form({ csrf: await csrfFrom('/instellingen'), accent: '#000055' }));   // too dark: lime again
  const look = (await (await req('/api/ping', { headers: auth })).json()).look;
  assert.deepEqual([look.accent, look.font, look.watchFont], ['#AAFF00', '', 0]);

  // Planner page; without ORS key the plan request explains why.
  assert.match(await (await req('/plannen')).text(), /sleutel van openrouteservice ontbreekt/);
  const pc = await csrfFrom('/plannen');
  const pr = await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': pc }, body: JSON.stringify({ mode: 'point', profile: 'cycling-regular', points: [[51, 4], [51.1, 4.1]] }) });
  assert.equal(pr.status, 400); assert.match((await pr.json()).error, /ORS_API_KEY/);
  assert.equal((await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': 'fout' }, body: '{}' })).status, 403);
  // Saving needs a fresh preview from POST /plannen.
  const bw = await req('/plannen/bewaar', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': pc }, body: JSON.stringify({ preview: 'onbekend' }) });
  assert.equal(bw.status, 400); assert.match((await bw.json()).error, /verlopen/);
  // A target (compass) needs no planner key: one point, saved as a route.
  const tr = await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': pc }, body: JSON.stringify({ mode: 'target', points: [[51.05, 3.72]], name: 'Gent' }) });
  assert.equal(tr.status, 200);
  const tid = (await tr.json()).id;
  assert.match(await (await req('/routes/' + tid)).text(), /wijst het kompas ernaartoe/);
  assert.equal((await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': pc }, body: JSON.stringify({ mode: 'target', points: [] }) })).status, 400);
  await req(`/routes/${tid}/verwijderen`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `csrf=${encodeURIComponent(pc)}` });

  // The app's WebView logs in with the token and gets the page without the web menu.
  const saved0 = cookie; cookie = '';
  const al = await req('/app-login?next=/routes', { headers: { authorization: `Bearer ${token}` } });
  assert.equal(al.status, 302); assert.equal(al.headers.get('location'), '/routes');
  cookie = `${al.headers.get('set-cookie').split(';')[0]}; gvs_app=1`;
  const inApp = await (await req('/routes')).text();
  assert.match(inApp, /<body class="inapp\b/); assert.doesNotMatch(inApp, /<nav class="top">/);
  cookie = '';
  assert.equal((await req('/app-login', { headers: { authorization: 'Bearer nope' } })).headers.get('location'), '/login');
  cookie = saved0;
  const t0 = Date.UTC(2026, 11, 11, 9, 0, 0);
  const points = Array.from({ length: 120 }, (_, i) => [t0 + i * 1000, 51 + i * 5 / 111195, 4, 10]);
  const hr = points.map((p, i) => [p[0], 120 + (i % 20)]);
  const body = JSON.stringify({ clientId: 'android-1', sport: 'cycling', name: 'Testrit', points, hr });
  const up = await req('/api/activities', { method: 'POST', headers: auth, body });
  assert.equal(up.status, 200);
  const { id } = await up.json();
  // Re-upload does not duplicate.
  await req('/api/activities', { method: 'POST', headers: auth, body });
  assert.equal((await sql`SELECT count(*)::int AS n FROM activities`)[0].n, 1);

  const page = await (await req(`/activiteiten/${id}`)).text();
  // The old address (Ritten) still leads to the page.
  const old = await req(`/ritten/${id}?x=1`);
  assert.equal(old.status, 301); assert.equal(old.headers.get('location'), `/activiteiten/${id}?x=1`);
  assert.match(page, /Testrit/);
  assert.match(page, /0,6 km/);
  assert.match(page, /Hartslag/);
  const home = await (await req('/')).text();
  assert.match(home, /class="actwhen"/);
  assert.match(home, /aria-label="Periode"/);
  assert.doesNotMatch(home, />Overzicht</);

  // Health from the watch: minutes, day totals and sleep; sending again changes nothing.
  assert.doesNotMatch(home, /todayline/);
  const now = Math.floor(Date.now() / 1000 / 60) * 60;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels' }).format(new Date());
  const minutes = Array.from({ length: 90 }, (_, i) => [now - (90 - i) * 60, 20, 60 + (i % 30), 500, 10]);
  minutes.push([now - 30, 5, 0, 0, 0], ['x', 1], [now + 86400 * 30, 1, 1, 1, 1]);   // no heart rate; junk; future
  const hb = JSON.stringify({ minutes, days: [{ day: today, steps: 6240, active_s: 2400, distance_m: 4300, sleep_s: 25920, deep_sleep_s: 7200 }, { day: 'gisteren' }],
    sessions: [{ kind: 'sleep', start: now - 9 * 3600, duration: 25920 }, { kind: 'dans', start: now, duration: 60 }] });
  const h1 = await (await req('/api/health', { method: 'POST', headers: auth, body: hb })).json();
  assert.deepEqual([h1.minutes, h1.days, h1.sessions], [91, 1, 1]);
  await req('/api/health', { method: 'POST', headers: auth, body: hb });
  assert.equal((await sql`SELECT count(*)::int AS n FROM health_minutes`)[0].n, 91);
  assert.equal((await sql`SELECT count(*)::int AS n FROM health_minutes WHERE hr IS NULL`)[0].n, 1);
  assert.equal((await req('/api/health', { method: 'POST', body: hb })).status, 401);
  // The phone's log of the nightly fetch: kept, shown on the settings page; junk lines dropped.
  assert.equal((await req('/api/phone-log', { method: 'POST', headers: auth, body: JSON.stringify({ log: [[Date.now(), 'Nachtwekker afgegaan'], ['x'], [1, 2]] }) })).status, 200);
  assert.equal((await req('/api/phone-log', { method: 'POST', body: '{"log":[]}' })).status, 401);
  assert.match(await (await req('/instellingen')).text(), /Nachtwekker afgegaan/);
  // Older days come from the watch in whole kilometres: stored in metres, an exact value stays.
  const dist = async (steps, distance_m) => {
    await req('/api/health', { method: 'POST', headers: auth, body: JSON.stringify({ days: [{ day: '2014-02-03', steps, distance_m }] }) });
    const [r] = await sql`SELECT distance_m FROM health_days WHERE day = '2014-02-03' AND source = 'pebble'`;
    return r.distance_m;
  };
  assert.equal(await dist(20340, 20), 20000);
  assert.equal(await dist(8590, 7625), 7625);
  assert.equal(await dist(8590, 7), 7625);
  assert.equal(await dist(8590, 0), 7625);
  assert.equal(await dist(16000, 14), 14000);   // 7625 m was only half the day
  await sql`DELETE FROM health_days WHERE day = '2014-02-03'`;
  assert.match(await (await req('/')).text(), /class="todayline"[\s\S]*6\.240/);
  const hp = await (await req('/gezondheid')).text();
  assert.match(hp, /6\.240/); assert.match(hp, /7u12/); assert.match(hp, /Hartslag/); assert.match(hp, /30 dagen/);
  // Statistics: three periods, each with the same three tiles and one chart panel per tile.
  assert.equal((hp.match(/class="hperiod"/g) || []).length, 3);
  assert.equal((hp.match(/class="tile" data-metric="hartslag"/g) || []).length, 3);
  assert.equal((hp.match(/class="hpanel" data-metric="slaap"/g) || []).length, 3);
  assert.match(hp, /Stappen per dag, gemiddeld per week/); assert.doesNotMatch(hp, /data-panes="dag"/);
  assert.equal((await req('/gezondheid?dag=2026-02-31')).status, 200);

  // The phone joins what the watch sent on several occasions into one upload, so the same day,
  // minute or session can be in it twice: the last one counts (this used to fail for good).
  const twice = JSON.stringify({ minutes: [[1798790400, 10, 60, 5, 2], [1798790400, 12, 61, 5, 2]],
    days: [{ day: '2027-01-01', steps: 100 }, { day: '2027-01-01', steps: 250 }],
    sessions: [{ kind: 'walk', start: 1798790400, duration: 600 }, { kind: 'walk', start: 1798790400, duration: 900 }] });
  assert.equal((await req('/api/health', { method: 'POST', headers: auth, body: twice })).status, 200);
  assert.equal((await sql`SELECT steps FROM health_days WHERE day = '2027-01-01' AND source = 'pebble'`)[0].steps, 250);
  assert.equal((await sql`SELECT steps FROM health_minutes WHERE t = to_timestamp(1798790400) AND source = 'pebble'`)[0].steps, 12);
  assert.equal((await sql`SELECT duration_s FROM health_sessions WHERE kind = 'walk' AND started_at = to_timestamp(1798790400)`)[0].duration_s, 900);
  await sql`DELETE FROM health_days WHERE day = '2027-01-01'`; await sql`DELETE FROM health_minutes WHERE t = to_timestamp(1798790400)`; await sql`DELETE FROM health_sessions WHERE started_at = to_timestamp(1798790400)`;
  // History from Garmin (scripts/import-garmin.py): its own source, resting heart rate per day,
  // its day total counts for sleep; an activity another source already has is skipped.
  const gb = JSON.stringify({ source: 'garmin', days: [{ day: '2021-05-04', steps: 12345, rest_hr: 52, sleep_s: 27000, deep_sleep_s: 5400, spo2: 94, spo2_low: 89 }, { day: '2021-05-05', rest_hr: 999, spo2: 140 }],
    sessions: [{ kind: 'sleep', start: Date.UTC(2021, 4, 3, 21, 30) / 1000, duration: 30000 }] });
  assert.deepEqual(Object.values(await (await req('/api/health', { method: 'POST', headers: auth, body: gb })).json()).slice(1, 4), [0, 2, 1]);
  assert.equal((await sql`SELECT rest_hr FROM health_days WHERE day = '2021-05-05'`)[0].rest_hr, null);
  assert.deepEqual({ ...(await sql`SELECT spo2, spo2_low FROM health_day_best WHERE day = '2021-05-04'`)[0] }, { spo2: 94, spo2_low: 89 });
  assert.equal((await sql`SELECT spo2 FROM health_days WHERE day = '2021-05-05'`)[0].spo2, null);   // 140 % is not a value
  const gp = await (await req('/gezondheid?dag=2021-05-04')).text();
  assert.match(gp, /12\.345/); assert.match(gp, /7u30/); assert.match(gp, /Meer gegevens/);
  // The analysis tab: findings from fixed rules; the written one needs a key on the server.
  assert.match(gp, /id="hp-analyse"/); assert.match(gp, /Profiel <span class="flag">Let op<\/span><\/dt><dd><b>niet volledig/); assert.match(gp, /Nog niet ingesteld/); assert.doesNotMatch(gp, /gezondheid\/analyse/);
  await req('/instellingen/profiel', form({ csrf: await csrfFrom('/instellingen'), birthYear: '1985', sex: 'm', heightCm: '180', weightKg: '82,5', maxHr: '181' }));
  const setp = await (await req('/instellingen')).text();
  assert.match(setp, /name="weightKg"[^>]*value="82.5"/); assert.match(setp, /name="maxHr"[^>]*value="181"/);
  assert.equal(setp.split('action="/instellingen/profiel"')[1].split('</form>')[0].match(/<button/g).length, 1);   // one Opslaan
  assert.doesNotMatch(setp, /action="\/instellingen" class="stack"/);
  const gp2 = await (await req('/gezondheid?dag=2021-05-04')).text();
  assert.match(gp2, /BMI <span class="flag">Let op<\/span><\/dt><dd><b>25,5/); assert.doesNotMatch(gp2, /niet volledig/);
  assert.equal((await req('/gezondheid/analyse', form({ csrf: await csrfFrom('/gezondheid') }))).status, 302);   // no key: nothing happens
  assert.equal((await sql`SELECT count(*)::int AS n FROM settings WHERE key = 'healthAnalysis'`)[0].n, 0); assert.match(gp, /Zuurstof in het bloed<\/dt><dd><b>94 %<\/b> <span>laagste 89 %/); assert.match(gp, />52</); assert.match(gp, /2021/); assert.match(gp, /Gegevens vanaf 4 mei 2021/);
  const gdup = await (await req('/api/activities', { method: 'POST', headers: auth, body: JSON.stringify({ clientId: 'garmin-1', source: 'garmin', sport: 'cycling', points: points.map((p) => [p[0] + 30000, p[1], p[2], p[3]]), hr: [] }) })).json();
  assert.equal(gdup.skipped, true); assert.equal(gdup.id, id);
  // Google Fit: a day Garmin also has shows Garmin's; a ride that overlaps with about the same length is the same ride.
  await req('/api/health', { method: 'POST', headers: auth, body: JSON.stringify({ source: 'googlefit', days: [{ day: '2021-05-04', steps: 999 }, { day: '2016-03-01', steps: 4321 }] }) });
  assert.match(await (await req('/gezondheid?dag=2021-05-04')).text(), /12\.345/);
  assert.match(await (await req('/gezondheid?dag=2016-03-01')).text(), /4\.321/);
  const gf = await (await req('/api/activities', { method: 'POST', headers: auth, body: JSON.stringify({ clientId: 'googlefit-1', source: 'googlefit', sport: 'cycling', points: Array.from({ length: 19 }, (_, i) => [t0 - 60000 + i * 10000, 51 + i * 36 / 111195, 4, 10]), hr: [] }) })).json();
  assert.equal(gf.skipped, true);   // starts a minute earlier, same ride
  // Strava: a name chosen there goes to the ride already here; a longer ride started earlier that spans it is not the same.
  await req('/api/activities', { method: 'POST', headers: auth, body: JSON.stringify({ clientId: 'strava-1', source: 'strava', sport: 'cycling', name: 'Rondje met Bie', customName: true, points: points.map((p) => [p[0] + 1000, p[1], p[2], p[3]]), hr: [] }) });
  assert.equal((await sql`SELECT name FROM activities WHERE id = ${id}`)[0].name, 'Testrit');   // a phone ride with its own name keeps it
  const other = await (await req('/api/activities', { method: 'POST', headers: auth, body: JSON.stringify({ clientId: 'strava-2', source: 'strava', sport: 'cycling', points: Array.from({ length: 49 }, (_, i) => [t0 - 360000 + i * 10000, 51 + i * 100 / 111195, 4, 10]), hr: [] }) })).json();
  assert.equal(other.skipped, undefined);
  await sql`DELETE FROM activities WHERE id = ${other.id}`;
  const gnew = await (await req('/api/activities', { method: 'POST', headers: auth, body: JSON.stringify({ clientId: 'garmin-2', source: 'garmin', sport: 'running', name: 'Ternat Lopen', ascentM: 42, points: points.map((p) => [p[0] - 86400000, p[1], p[2], p[3]]), hr: [] }) })).json();
  assert.deepEqual({ ...(await sql`SELECT source, ascent_m FROM activities WHERE id = ${gnew.id}`)[0] }, { source: 'garmin', ascent_m: 42 });
  await sql`DELETE FROM activities WHERE id = ${gnew.id}`;

  // Theme: dark by default, the switch sets a cookie and the page follows it.
  assert.match(home, /data-theme="dark"/);
  const sw = await req('/weergave', form({ theme: 'light', next: '/activiteiten', csrf: await csrfFrom('/') }));
  assert.equal(sw.status, 302);
  assert.equal(sw.headers.get('location'), '/activiteiten');
  const themeCookie = sw.headers.get('set-cookie').split(';')[0];
  assert.equal(themeCookie, 'gvs_theme=light');
  const saved = cookie; cookie = `${cookie}; ${themeCookie}`;
  assert.match(await (await req('/')).text(), /data-theme="light"/);
  cookie = saved;
  const gpx = await (await req(`/activiteiten/${id}.gpx`)).text();
  assert.match(gpx, /<gpxtpx:hr>/);

  // Choose several rides in the list: merge into a new ride (the chosen ones stay), then delete in bulk.
  const t1 = t0 + 3600000;
  const points2 = Array.from({ length: 60 }, (_, i) => [t1 + i * 1000, 51.01 + i * 5 / 111195, 4, 12]);
  const up2 = await req('/api/activities', { method: 'POST', headers: auth, body: JSON.stringify({ clientId: 'android-2', sport: 'cycling', name: 'Tweede stuk', points: points2, hr: [] }) });
  const id2 = (await up2.json()).id;
  const list = await (await req('/activiteiten')).text();
  assert.match(list, /name="ids" value="\d+"/);
  assert.match(list, /value="merge"/);
  const sc = await csrfFrom('/activiteiten');
  const sel = (ids, what) => req('/activiteiten/selectie', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams([['csrf', sc], ['do', what], ...ids.map((x) => ['ids', String(x)])]) });
  const one = await sel([id], 'merge');   // one ride: nothing to merge
  assert.equal(one.headers.get('location'), '/activiteiten');
  const mg = await sel([id, id2], 'merge');
  const mid = mg.headers.get('location').split('/').pop();
  const [m] = await sql`SELECT name, source, jsonb_array_length(points) AS n, jsonb_array_length(hr) AS nhr FROM activities WHERE id = ${mid}`;
  assert.equal(m.name, 'Testrit (samengevoegd)'); assert.equal(m.source, 'merge');
  assert.equal(m.n, 180); assert.equal(m.nhr, 120);
  assert.equal((await sql`SELECT count(*)::int AS n FROM activities`)[0].n, 3);
  await sel([mid, id2], 'delete');
  assert.deepEqual((await sql`SELECT id FROM activities`).map((r) => String(r.id)), [String(id)]);

  // Route upload through the web form, then visible to the phone.
  const fd = new FormData();
  fd.append('csrf', await csrfFrom('/routes'));
  fd.append('files', new File([`<gpx><trk><name>Rondje</name><trkseg><trkpt lat="51" lon="4"/><trkpt lat="51.01" lon="4"/></trkseg></trk></gpx>`], 'r.gpx'));
  const imp = await req('/routes/import', { method: 'POST', body: fd });
  assert.equal(imp.status, 302);
  const routes = await (await req('/api/routes', { headers: auth })).json();
  assert.equal(routes.length, 1);
  assert.equal(routes[0].name, 'Rondje');
  const r = await (await req(`/api/routes/${routes[0].id}`, { headers: auth })).json();
  assert.equal(r.points.length, 2);
  assert.deepEqual(r.nodes, []);

  // Own copy of the junctions: the route then lists the junctions it passes.
  const nodeList = [[1, '12', 51, 4], [2, '34', 51.005, 4], [3, '56', 51.01, 4]];
  for (let i = 0; i < 100; i++) nodeList.push([1000 + i, String(i), 50 + i / 1000, 5]);
  assert.equal((await req('/api/nodes', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ net: 'rcn', nodes: nodeList.slice(0, 50) }) })).status, 400);
  const nodesUp = await (await req('/api/nodes', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ net: 'rcn', nodes: nodeList }) })).json();
  assert.equal(nodesUp.count, 103);
  const rn = await (await req(`/api/routes/${routes[0].id}`, { headers: auth })).json();
  assert.equal(rn.net, 'rcn');
  assert.deepEqual(rn.nodes.map((n) => n.ref), ['12', '34', '56']);
  assert.match(await (await req(`/routes/${routes[0].id}`)).text(), /class="node">34</);
  // Planned over ordinary roads: no junctions, also where it passes them; over junctions: those.
  const [road] = await sql`INSERT INTO routes (name, points, source) VALUES ('Weg', ${sql.json([[51, 4, 0], [51.01, 4, 0]])}, 'plan-point') RETURNING id`;
  assert.doesNotMatch(await (await req(`/routes/${road.id}`)).text(), /class="node"/);
  assert.deepEqual((await (await req(`/api/routes/${road.id}`, { headers: auth })).json()).nodes, []);
  await sql`UPDATE routes SET source = 'plan-nodes-rcn' WHERE id = ${road.id}`;
  assert.match(await (await req(`/routes/${road.id}`)).text(), /class="node">34</);
  await sql`DELETE FROM routes WHERE id = ${road.id}`;
  // Several routes chosen in the list: deleted together.
  const two = await sql`INSERT INTO routes (name, points, source) VALUES ('A', ${sql.json([[51, 4, 0], [51.01, 4, 0]])}, 'gpx'), ('B', ${sql.json([[51, 4, 0], [51.01, 4, 0]])}, 'gpx') RETURNING id`;
  const rl = await (await req('/routes')).text();
  assert.match(rl, /id="routeselect"/); assert.match(rl, /name="ids" value="\d+"/);
  const rc = await csrfFrom('/routes');
  const del = await req('/routes/selectie', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams([['csrf', rc], ['do', 'delete'], ...two.map((x) => ['ids', String(x.id)])]) });
  assert.equal(del.headers.get('location'), '/routes');
  assert.equal((await sql`SELECT count(*)::int AS n FROM routes WHERE id IN ${sql(two.map((x) => x.id))}`)[0].n, 0);

  // A saved route back in the planner: the page carries it, and saving replaces it.
  const rp = await (await req(`/routes/${routes[0].id}`)).text();
  assert.match(rp, new RegExp(`href="/plannen\\?route=${routes[0].id}"`));
  assert.match(rp, /class="titleedit"/); assert.doesNotMatch(rp, /Naam wijzigen of verwijderen/);
  const ed = await (await req(`/plannen?route=${routes[0].id}`)).text();
  const edit = JSON.parse(ed.match(/data-edit="([^"]+)"/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  assert.equal(edit.trip, 'to'); assert.equal(edit.name, 'Rondje'); assert.equal(edit.res.line.length, 2);
  const ec = await csrfFrom('/plannen');
  const sv = await (await req('/plannen/bewaar', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': ec },
    body: JSON.stringify({ preview: edit.res.preview, name: 'Rondje aangepast', replace: edit.id }) })).json();
  assert.equal(sv.id, String(routes[0].id));
  assert.equal((await sql`SELECT name FROM routes WHERE id = ${routes[0].id}`)[0].name, 'Rondje aangepast');
  assert.equal((await sql`SELECT count(*)::int AS n FROM routes`)[0].n, 1);
  await sql`UPDATE routes SET name = 'Rondje' WHERE id = ${routes[0].id}`;
  const near = await (await req('/plannen/knooppunten?net=rcn&s=50.99&w=3.99&n=51.02&e=4.01')).json();
  assert.equal(near.length, 3);

  // Official links between the junctions: a plan from 12 to 56 follows them (via 34), not a detour.
  const enc = (pts) => { let o = '', pl = 0, pn = 0; for (const [la, lo] of pts) { const a = Math.round(la * 1e5), b = Math.round(lo * 1e5); for (let v of [a - pl, b - pn]) { v = v < 0 ? ~(v << 1) : v << 1; while (v >= 0x20) { o += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } o += String.fromCharCode(v + 63); } pl = a; pn = b; } return o; };
  const link = (a, b, pts, len) => [a, b, len, Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1])), enc(pts)];
  const links = [link(1, 2, [[51, 4], [51.0025, 4.0005], [51.005, 4]], 560), link(2, 3, [[51.005, 4], [51.01, 4]], 556),
    link(1, 9, [[51, 4], [51.005, 4.01]], 900), link(9, 3, [[51.005, 4.01], [51.01, 4]], 900)];
  const jpost = (path, body) => req(path, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await jpost('/api/links', { net: 'rcn', gen: '20261211000000', links })).status, 200);
  assert.equal((await jpost('/api/links/commit', { net: 'rcn', gen: '20261211000000', total: 4 })).status, 200);
  const ln = await (await req('/plannen/netwerk?net=rcn&s=50.99&w=3.99&n=51.02&e=4.02')).json();
  assert.equal(ln.lines.length, 4);
  const npc = await csrfFrom('/plannen');
  const np = await (await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': npc }, body: JSON.stringify({ mode: 'nodes', net: 'rcn', points: [[51, 4], [51.01, 4]], refs: ['12', '56'] }) })).json();
  assert.deepEqual(np.refs, ['12', '34', '56']);
  assert.equal(np.network, true); assert.equal(np.offNetwork, 0);
  assert.ok(np.line.some((p) => Math.abs(p[1] - 4.0005) < 1e-6), 'follows the stored link geometry');
  assert.equal(np.name, '12-34-56 fietsen');

  // A café 200 m beside junction 34: the route rides out to it and back, and knows where it is.
  const cafe = { lat: 51.005, lon: 4.00285, name: 'De Zwaan', kind: 'cafe', id: 'n42' };
  const sp = await (await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': npc }, body: JSON.stringify({ mode: 'nodes', net: 'rcn', points: [[51, 4], [51.01, 4]], stops: [cafe] }) })).json();
  assert.equal(sp.stops.length, 1);
  assert.equal(sp.stops[0].name, 'De Zwaan');
  assert.ok(sp.stops[0].at > 500 && sp.stops[0].at < 800, `café at ${sp.stops[0].at} m`);
  assert.ok(sp.line.some((p) => Math.abs(p[0] - cafe.lat) < 1e-6 && Math.abs(p[1] - cafe.lon) < 1e-6), 'reaches the café');
  assert.ok(sp.distanceM > np.distanceM + 300, 'out and back adds the detour');
  const far = await (await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': npc }, body: JSON.stringify({ mode: 'nodes', net: 'rcn', points: [[51, 4], [51.01, 4]], stops: [{ ...cafe, lon: 4.1, name: 'Ver Weg' }] }) })).json();
  assert.match(far.error, /Ver Weg ligt te ver/);
  const tooMany = await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': npc }, body: JSON.stringify({ mode: 'nodes', net: 'rcn', points: [[51, 4], [51.01, 4]], stops: Array(6).fill(cafe) }) });
  assert.equal(tooMany.status, 400);
  const savedStop = await (await req("/plannen/bewaar", { method: "POST", headers: { "content-type": "application/json", "x-csrf": npc }, body: JSON.stringify({ preview: sp.preview }) })).json();
  const ar = await (await req(`/api/routes/${savedStop.id}`, { headers: auth })).json();
  assert.deepEqual(ar.stops, [['De Zwaan', 51.005, 4.00285, sp.stops[0].at, 'cafe']]);
  assert.match(await (await req(`/routes/${savedStop.id}`)).text(), /Café<\/span> <b>De Zwaan<\/b>/);
  // Reversed, the café is as far from the new start as it was from the old end.
  await req(`/routes/${savedStop.id}/omdraaien`, form({ csrf: await csrfFrom(`/routes/${savedStop.id}`) }));
  const rev = await (await req(`/api/routes/${savedStop.id}`, { headers: auth })).json();
  const total = rev.points.reduce((t, p, i) => (i ? t + Math.hypot((p[0] - rev.points[i - 1][0]) * 111195, (p[1] - rev.points[i - 1][1]) * 69960) : 0), 0);
  assert.ok(Math.abs(rev.stops[0][3] - (total - sp.stops[0].at)) < 260, `reversed at ${rev.stops[0][3]} of ${Math.round(total)}`);

  // Revoked token stops working.
  const tok = (await sql`SELECT id FROM api_tokens`)[0].id;
  await req(`/instellingen/tokens/${tok}/intrekken`, form({ csrf: await csrfFrom('/instellingen') }));
  assert.equal((await req('/api/ping', { headers: auth })).status, 401);
});

test('places to stop: import per kind, map layers with thinning', opts, async () => {
  const { createToken } = await import('../src/auth.js');
  const auth = { authorization: `Bearer ${await createToken('pois-test')}`, 'content-type': 'application/json' };
  const post = (body) => req('/api/pois', { method: 'POST', headers: auth, body: JSON.stringify(body) });
  // 400 cafés on a 20 x 20 grid around Gent (about 50 m apart), one cyclists' café, one chain.
  const cafes = [];
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) {
    const k = i * 20 + j;
    cafes.push([`n${1000 + k}`, 'pub', k === 0 ? 'Fietscafé De Ketting' : `Café ${k}`, 51 + i * 0.0005, 3.7 + j * 0.0008,
      k === 1 ? 'Mo-Su 10:00-22:00' : null, k === 2 ? 'Keten' : null, null, k === 0, false]);
  }
  cafes.push(['x1', 'pub', 'kapot', 51, 3.7, null, null, null, false, false]);   // bad id: skipped
  assert.equal((await post({ kind: 'cafe', pois: cafes.slice(0, 50) })).status, 400);   // too few: refuse
  assert.equal((await post({ kind: 'bier', pois: cafes })).status, 400);
  assert.equal((await req('/api/pois', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await (await post({ kind: 'cafe', pois: cafes })).json()).count, 400);
  const food = cafes.slice(0, 120).map((p, i) => [`w${5000 + i}`, 'restaurant', `Resto ${i}`, p[3] + 0.0001, p[4], null, null, 'belgian', false, false]);
  assert.equal((await (await post({ kind: 'food', pois: food })).json()).count, 120);

  // A small view: everything, with what the map needs.
  const small = await (await req('/plannen/plekken?kinds=cafe&s=50.9999&w=3.6999&n=51.0011&e=3.7021')).json();
  assert.equal(small.thinned, false);
  assert.equal(small.pois.length, 9);
  const ketting = small.pois.find((p) => p.id === 'n1000');
  assert.deepEqual({ ...ketting }, { id: 'n1000', kind: 'cafe', type: 'pub', name: 'Fietscafé De Ketting', lat: 51, lon: 3.7, hours: null, cycling: true, food: false, plain: true, source: 'osm', page: null });
  assert.equal(small.pois.find((p) => p.id === 'n1001').hours, 'Mo-Su 10:00-22:00');
  assert.equal(small.pois.find((p) => p.id === 'n1002').plain, false);   // a chain is no volkscafé

  // Only the layers asked for; unknown kinds are ignored.
  const both = await (await req('/plannen/plekken?kinds=cafe,food,bier&s=50.99&w=3.69&n=51.02&e=3.72')).json();
  assert.equal(both.thinned, true, JSON.stringify(both).slice(0, 200));
  assert.ok(both.pois.length <= 250 && both.pois.length > 100, `thinned to ${both.pois.length}`);
  assert.ok(both.pois.some((p) => p.kind === 'food') && both.pois.some((p) => p.kind === 'cafe'));
  assert.ok(both.pois.some((p) => p.id === 'n1000'), "the cyclists' café wins its cell");
  assert.deepEqual((await (await req('/plannen/plekken?kinds=&s=50&w=3&n=51&e=4')).json()).pois, []);

  // Zoomed out too far, or nonsense.
  const far = await req('/plannen/plekken?kinds=cafe&s=50&w=3&n=51&e=4');
  assert.equal(far.status, 400); assert.match((await far.json()).error, /Zoom verder in/);
  assert.equal((await req('/plannen/plekken?kinds=cafe&s=a&w=3&n=51&e=4')).status, 400);

  // A new import replaces the old one of that kind only.
  assert.equal((await (await post({ kind: 'cafe', pois: cafes.slice(0, 100) })).json()).count, 100);
  assert.deepEqual((await sql`SELECT kind, count(*)::int AS n FROM pois GROUP BY kind ORDER BY kind`).map((r) => [r.kind, r.n]), [['cafe', 100], ['food', 120]]);
  // Cafés of Kroeg & Karaf: their page as id; a list that is mostly unusable changes nothing.
  const kk = cafes.slice(0, 120).map((p, k) => [`kk:cafe/gent/cafe-${k}`, 'Volkscafé', ...p.slice(2)]);
  assert.equal((await (await post({ kind: 'cafe', pois: kk })).json()).count, 120);
  const bad = kk.map((p, k) => (k < 70 ? ['x' + k, ...p.slice(1)] : p));
  assert.equal((await post({ kind: 'cafe', pois: bad })).status, 400);
  const card = (await (await req('/plannen/plekken?kinds=cafe&s=50.9999&w=3.6999&n=51.0011&e=3.7021')).json()).pois.find((p) => p.id === 'kk:cafe/gent/cafe-0');
  assert.equal(card.page, 'https://kroegenkaraf.be/cafe/gent/cafe-0');
  assert.equal(card.type, 'Volkscafé');
});

test('planning over roads: the usual way, and as flat as possible', opts, async () => {
  process.env.ORS_API_KEY = 'k';
  try {
    const csrf = await csrfFrom('/plannen');
    const plan = async (b) => { const r = await req('/plannen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf': csrf }, body: JSON.stringify({ sport: 'bike', points: [[51, 4], [51.1, 4.1]], unpaved: 15, ...b }) }); return { status: r.status, ...(await r.json()) }; };
    for (const b of [{ mode: 'point' }, { mode: 'loop', km: 13 }, { mode: 'loop', km: 13, heading: 90 }, { mode: 'point', km: 13 }]) {
      const res = await plan(b);
      assert.equal(res.status, 200, JSON.stringify([b, res.error])); assert.equal(res.flat, null); assert.equal(Math.round(res.ascentM), 60);
    }
    assert.ok(orsAsked.every((a) => !a.options?.profile_params));
    const flat = await plan({ mode: 'point', flat: true });
    assert.equal(Math.round(flat.ascentM), 8); assert.equal(flat.flat.compared, 2); assert.equal(Math.round(flat.flat.steepestM), 60);
    assert.equal((await plan({ mode: 'loop', km: 13, flat: true })).status, 200);
  } finally { delete process.env.ORS_API_KEY; }
});
