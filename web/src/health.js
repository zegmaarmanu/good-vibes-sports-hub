import { sql } from './db.js';

// Health data from the watch (Pebble Health), and later from other sources, kept for good.
// minutes: one row per minute (steps, heart rate, movement, light); days: the watch's own
// day totals; sessions: sleep, walks and runs the watch noticed by itself.

const TZ = 'Europe/Brussels';
export const SESSION_KINDS = ['sleep', 'deep_sleep', 'walk', 'run', 'workout'];
const int = (v, lo, hi) => { if (v == null || v === '') return null; const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const DAY_KEYS = ['steps', 'active_s', 'distance_m', 'sleep_s', 'deep_sleep_s', 'active_kcal', 'resting_kcal', 'rest_hr', 'spo2', 'spo2_low'];
export const HEALTH_SOURCES = ['pebble', 'garmin', 'googlefit'];
// Which source counts when several have the same day: the watch, then Garmin, then Google Fit.
const priority = () => sql`CASE source WHEN 'pebble' THEN 0 WHEN 'garmin' THEN 1 ELSE 2 END`;

/** Cleans what the phone sends; anything odd is dropped, not stored. */
export function cleanHealth(b, now = Date.now()) {
  const minT = Date.UTC(2010, 0, 1) / 1000, maxT = now / 1000 + 3600;
  const minutes = (Array.isArray(b?.minutes) ? b.minutes : []).flatMap((m) => {
    if (!Array.isArray(m)) return [];
    const t = int(m[0], minT, maxT);
    if (t == null) return [];
    const hr = int(m[2], 0, 255);
    return [{ t: new Date(t * 1000), steps: int(m[1], 0, 255) ?? 0, hr: hr > 0 ? hr : null,
      vmc: int(m[3], 0, 65535) ?? 0, light: int(m[4], 0, 255) }];
  });
  const days = (Array.isArray(b?.days) ? b.days : []).flatMap((d) => {
    if (!d || typeof d.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.day)) return [];
    const row = { day: d.day };
    for (const k of DAY_KEYS) row[k] = int(d[k], 0, 10_000_000);
    if (row.rest_hr != null && (row.rest_hr < 25 || row.rest_hr > 200)) row.rest_hr = null;
    for (const k of ['spo2', 'spo2_low']) if (row[k] != null && (row[k] < 50 || row[k] > 100)) row[k] = null;   // percent
    return [row];
  });
  const sessions = (Array.isArray(b?.sessions) ? b.sessions : []).flatMap((s) => {
    const t = int(s?.start, minT, maxT), dur = int(s?.duration, 1, 86400);
    return s && SESSION_KINDS.includes(s.kind) && t != null && dur != null
      ? [{ kind: s.kind, started_at: new Date(t * 1000), duration_s: dur }] : [];
  });
  // The phone joins what the watch sent on several occasions into one upload, so a minute, a
  // day or a session can be in it twice. The last one counts; Postgres refuses the same row
  // twice in one insert, and the phone would then keep sending that upload for ever.
  const last = (rows, key) => [...new Map(rows.map((r) => [key(r), r])).values()];
  return { minutes: last(minutes, (m) => m.t.getTime()), days: last(days, (d) => d.day),
    sessions: last(sessions, (s) => `${s.kind} ${s.started_at.getTime()}`) };
}

/**
 * The watch gives the distance of older days in whole kilometres instead of metres (20 for 20,340
 * steps). True for such a value: nobody walks less than 5 cm per step.
 */
const inKm = (steps, dist) => steps >= 100 && dist != null && dist < steps * 0.05;

/** The distance to store, in metres: a kilometre value only where no exact one is known yet. */
export function watchDistance(steps, dist, stored) {
  if (!inKm(steps, dist)) return dist;
  const known = stored != null && !inKm(steps, stored) ? stored : null;
  if (!dist) return known;                                          // 0 km: too coarse to say
  // Exact but from halfway the day: then the kilometres are closer.
  return known != null && Math.abs(known - dist * 1000) <= 1000 ? known : dist * 1000;
}

/** Stores cleaned health data; sending the same again changes nothing. */
export async function saveHealth({ minutes, days, sessions }, source = 'pebble') {
  for (let i = 0; i < minutes.length; i += 4000) {
    const rows = minutes.slice(i, i + 4000).map((m) => ({ ...m, source }));
    await sql`INSERT INTO health_minutes ${sql(rows, 't', 'steps', 'hr', 'vmc', 'light', 'source')}
      ON CONFLICT (t, source) DO UPDATE SET steps = excluded.steps, hr = excluded.hr, vmc = excluded.vmc, light = excluded.light`;
  }
  if (days.length) {
    const rows = days.map((d) => ({ ...d, source }));
    if (source === 'pebble') {
      const had = new Map((await sql`SELECT to_char(day, 'YYYY-MM-DD') AS day, distance_m FROM health_days
        WHERE source = ${source} AND day IN ${sql(rows.map((r) => r.day))}`).map((r) => [r.day, r.distance_m]));
      for (const r of rows) r.distance_m = watchDistance(r.steps, r.distance_m, had.get(r.day));
    }
    await sql`INSERT INTO health_days ${sql(rows, 'day', ...DAY_KEYS, 'source')}
      ON CONFLICT (day, source) DO UPDATE SET steps = excluded.steps, active_s = excluded.active_s,
        distance_m = excluded.distance_m, sleep_s = excluded.sleep_s, deep_sleep_s = excluded.deep_sleep_s,
        active_kcal = excluded.active_kcal, resting_kcal = excluded.resting_kcal, rest_hr = excluded.rest_hr,
        spo2 = excluded.spo2, spo2_low = excluded.spo2_low, updated_at = now()`;
  }
  if (sessions.length) {
    const rows = sessions.map((s) => ({ ...s, source }));
    await sql`INSERT INTO health_sessions ${sql(rows, 'kind', 'started_at', 'duration_s', 'source')}
      ON CONFLICT (kind, started_at, source) DO UPDATE SET duration_s = excluded.duration_s`;
  }
  const last = minutes.reduce((a, m) => Math.max(a, m.t.getTime()), 0);
  return { minutes: minutes.length, days: days.length, sessions: sessions.length, last: last ? last / 1000 : null };
}

/** True once any health data is stored (the overview shows the health block then). */
export async function hasHealth() {
  const [r] = await sql`SELECT EXISTS (SELECT 1 FROM health_days) OR EXISTS (SELECT 1 FROM health_minutes) AS any`;
  return r.any;
}

// Sleep of the night before `day`: sleep sessions that start between 18:00 the evening before
// and 12:00 on the day; without sessions the day total. An export's sessions run from falling asleep
// to waking up (awake moments included), so for a Garmin or Google Fit day the day total counts.
async function sleepOf(day) {
  const [s] = await sql`
    SELECT coalesce(sum(duration_s) FILTER (WHERE kind = 'sleep'), 0)::int AS sleep,
           coalesce(sum(duration_s) FILTER (WHERE kind = 'deep_sleep'), 0)::int AS deep,
           count(*) FILTER (WHERE kind = 'deep_sleep')::int AS deep_n,
           min(started_at) FILTER (WHERE kind = 'sleep') AS from_t,
           max(started_at + make_interval(secs => duration_s)) FILTER (WHERE kind = 'sleep') AS to_t
    FROM health_sessions
    WHERE started_at >= ((${day}::date - 1) + time '18:00') AT TIME ZONE ${TZ}
      AND started_at <  (${day}::date + time '12:00') AT TIME ZONE ${TZ}`;
  return s;
}

/** Everything for one day: totals, sleep, heart rate per minute and steps per hour. */
export async function healthDay(day) {
  const [d] = await sql`SELECT * FROM health_day_best WHERE day = ${day}`;
  // Minutes of one source only (watch, then Garmin, then Google Fit), or steps would count twice.
  const [ms] = await sql`
    SELECT source FROM health_minutes
    WHERE t >= ${day}::date::timestamp AT TIME ZONE ${TZ} AND t < (${day}::date + 1)::timestamp AT TIME ZONE ${TZ}
    GROUP BY source ORDER BY ${priority()}, count(*) DESC LIMIT 1`;
  const src = ms?.source ?? 'pebble';
  const [m] = await sql`
    SELECT coalesce(sum(steps), 0)::int AS steps, count(hr)::int AS hr_n,
           count(*) FILTER (WHERE light >= 3)::int AS light_min,   -- Pebble: 3 = light, 4 = very light
           percentile_disc(0.05) WITHIN GROUP (ORDER BY hr) AS rest_hr, max(hr) AS max_hr, round(avg(hr))::int AS avg_hr
    FROM health_minutes
    WHERE source = ${src} AND t >= ${day}::date::timestamp AT TIME ZONE ${TZ} AND t < (${day}::date + 1)::timestamp AT TIME ZONE ${TZ}`;
  const hr = await sql`
    SELECT (floor(extract(epoch FROM (t AT TIME ZONE ${TZ}) - ${day}::date::timestamp) / 300) * 300)::int AS t, round(avg(hr))::int AS hr
    FROM health_minutes
    WHERE source = ${src} AND hr IS NOT NULL AND t >= ${day}::date::timestamp AT TIME ZONE ${TZ} AND t < (${day}::date + 1)::timestamp AT TIME ZONE ${TZ}
    GROUP BY 1 ORDER BY 1`;   // averaged per 5 minutes: a calm line for a whole day
  const hours = await sql`
    SELECT h::int AS hour, coalesce(sum(steps), 0)::int AS steps
    FROM generate_series(0, 23) AS h
    LEFT JOIN health_minutes ON source = ${src} AND extract(hour FROM t AT TIME ZONE ${TZ}) = h
      AND t >= ${day}::date::timestamp AT TIME ZONE ${TZ} AND t < (${day}::date + 1)::timestamp AT TIME ZONE ${TZ}
    GROUP BY h ORDER BY h`;
  const sleep = await sleepOf(day);
  // Walks, runs and workouts the watch noticed by itself that day.
  const moves = await sql`
    SELECT DISTINCT ON (started_at) kind, started_at, duration_s FROM health_sessions
    WHERE kind IN ('walk', 'run', 'workout')
      AND started_at >= ${day}::date::timestamp AT TIME ZONE ${TZ} AND started_at < (${day}::date + 1)::timestamp AT TIME ZONE ${TZ}
    ORDER BY started_at, ${priority()}`;
  return {
    kcalActive: d?.active_kcal ?? null, kcalRest: d?.resting_kcal ?? null, deepBlocks: sleep.deep_n || 0,
    lightS: (m.light_min || 0) * 60, moves: moves.map((s) => ({ kind: s.kind, start: s.started_at, duration: s.duration_s })),
    steps: d?.steps ?? m.steps, distance: d?.distance_m ?? null, active: d?.active_s ?? null,
    kcal: d ? (d.active_kcal ?? 0) + (d.resting_kcal ?? 0) : null,
    sleep: (d && d.source !== 'pebble' && d.sleep_s) || sleep.sleep || d?.sleep_s || 0,
    deep: (d && d.source !== 'pebble' && d.deep_sleep_s) || sleep.deep || d?.deep_sleep_s || 0,
    sleepFrom: sleep.from_t, sleepTo: sleep.to_t,
    // The device's own resting heart rate (Garmin) before one worked out from the minutes.
    restHr: d?.rest_hr ?? m.rest_hr ?? null, avgHr: m.avg_hr, maxHr: m.max_hr,
    spo2: d?.spo2 ?? null, spo2Low: d?.spo2_low ?? null,
    hr: hr.map((r) => [Number(r.t), r.hr]), hours,   // hr: [seconds since local midnight, bpm]
  };
}

/** Per day over the `n` days up to `end` (YYYY-MM-DD): steps, sleep and resting heart rate. */
export async function healthTrend(n = 30, end = null) {
  return sql`
    WITH days AS (
      SELECT d::date AS day FROM generate_series(coalesce(${end}::date, (now() AT TIME ZONE ${TZ})::date) - ${n - 1}::int,
                                                 coalesce(${end}::date, (now() AT TIME ZONE ${TZ})::date), interval '1 day') AS d
    ), mins AS (
      SELECT DISTINCT ON (day) day, steps, rest_hr FROM (
        SELECT (t AT TIME ZONE ${TZ})::date AS day, source, sum(steps)::int AS steps,
               percentile_disc(0.05) WITHIN GROUP (ORDER BY hr) AS rest_hr
        FROM health_minutes
        WHERE t >= (SELECT min(day) FROM days) - 1 AND t < (SELECT max(day) FROM days) + 2 GROUP BY 1, 2) x
      ORDER BY day, ${priority()}
    ), nights AS (
      SELECT ((started_at AT TIME ZONE ${TZ}) + interval '6 hours')::date AS day, sum(duration_s)::int AS sleep
      FROM health_sessions
      WHERE kind = 'sleep' AND started_at >= (SELECT min(day) FROM days) - 2 AND started_at < (SELECT max(day) FROM days) + 1 GROUP BY 1
    )
    SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
           coalesce(hd.steps, mins.steps, 0) AS steps,
           CASE WHEN hd.source <> 'pebble' AND hd.sleep_s > 0 THEN hd.sleep_s ELSE coalesce(nights.sleep, hd.sleep_s, 0) END AS sleep,
           coalesce(hd.rest_hr, mins.rest_hr) AS rest_hr,
           nullif(coalesce(hd.active_kcal, 0) + coalesce(hd.resting_kcal, 0), 0) AS kcal,
           hd.active_s, hd.distance_m, hd.spo2
    FROM days
    LEFT JOIN health_day_best hd ON hd.day = days.day
    LEFT JOIN mins ON mins.day = days.day
    LEFT JOIN nights ON nights.day = days.day
    ORDER BY days.day`;
}

/** Every month on record, from the day totals: averages per day with a value (for the written analysis). */
export async function healthMonths() {
  const rows = await sql`
    SELECT to_char(date_trunc('month', day), 'YYYY-MM') AS maand, count(*)::int AS dagen,
           round(avg(nullif(steps, 0)))::int AS stappen, round(avg(nullif(sleep_s, 0)) / 360.0) / 10 AS slaap_uur,
           round(avg(rest_hr))::int AS rusthartslag,
           round(avg(nullif(coalesce(active_kcal, 0) + coalesce(resting_kcal, 0), 0)))::int AS kcal,
           round(avg(nullif(active_s, 0)) / 60)::int AS actief_min, round(avg(spo2))::int AS spo2
    FROM health_day_best GROUP BY 1 ORDER BY 1`;
  return rows.map((r) => ({ ...r, slaap_uur: r.slaap_uur == null ? null : Number(r.slaap_uur) }));
}

/** Steps per week over the year up to `end` (YYYY-MM-DD). */
export async function healthWeeks(end = null) {
  return sql`
    WITH e AS (SELECT date_trunc('week', coalesce(${end}::date, (now() AT TIME ZONE ${TZ})::date)::timestamp) AS w)
    SELECT to_char(w, 'YYYY-MM-DD') AS week, coalesce(sum(hd.steps), 0)::int AS steps
    FROM generate_series((SELECT w FROM e) - interval '51 weeks', (SELECT w FROM e), interval '1 week') AS w
    LEFT JOIN health_day_best hd ON date_trunc('week', hd.day) = w
    GROUP BY w ORDER BY w`;
}

/** First day with any data, so the page can say how far back history goes. */
export async function healthFirstDay() {
  const [r] = await sql`SELECT to_char(min(day), 'YYYY-MM-DD') AS day FROM health_days`;
  return r.day;
}

/** When the newest minute arrived, for "laatst opgehaald". */
export async function healthLast() {
  const [r] = await sql`SELECT max(t) AS t FROM health_minutes WHERE source = 'pebble'`;
  return r.t;
}

// --- Summaries for the health page (plain functions over healthTrend() rows) ---

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pick = (rows, key, cmp) => rows.reduce((best, r) => (best === null || cmp(r[key], best[key]) ? r : best), null);

/** Averages and extremes over days that have a value (a day without the watch does not count). */
const of = (rows, key) => { const v = rows.map((r) => r[key]).filter((x) => x > 0); return { avg: v.length ? Math.round(avg(v)) : null, days: v.length }; };
export function periodStats(rows) {
  const st = rows.filter((r) => r.steps > 0), sl = rows.filter((r) => r.sleep > 0), hr = rows.filter((r) => r.rest_hr != null);
  const r0 = (v) => (v == null ? null : Math.round(v));
  return {
    steps: { avg: r0(avg(st.map((r) => r.steps))), total: st.reduce((a, r) => a + r.steps, 0), days: st.length, best: pick(st, 'steps', (a, b) => a > b) },
    sleep: { avg: r0(avg(sl.map((r) => r.sleep))), nights: sl.length, short: pick(sl, 'sleep', (a, b) => a < b), long: pick(sl, 'sleep', (a, b) => a > b) },
    rest: { avg: r0(avg(hr.map((r) => r.rest_hr))), low: pick(hr, 'rest_hr', (a, b) => a < b), high: pick(hr, 'rest_hr', (a, b) => a > b) },
    // The rest of what is stored per day: the average over the days that have a value.
    kcal: of(rows, 'kcal'), active: of(rows, 'active_s'), spo2: of(rows, 'spo2'),
    distance: { total: rows.reduce((a, r) => a + (r.distance_m || 0), 0), days: rows.filter((r) => r.distance_m > 0).length },
  };
}

/** The rows in blocks of seven days from the first: per week the average per day with a value. */
export function weeksOf(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += 7) {
    const s = periodStats(rows.slice(i, i + 7));
    out.push({ week: rows[i].day, steps: s.steps.avg || 0, sleep: s.sleep.avg || 0, rest_hr: s.rest.avg });
  }
  return out;
}

/** How many days back from `day` (YYYY-MM-DD) to get 52 weeks that start on a Monday, `day` included. */
export function yearSpan(day) {
  const dow = (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7;   // Monday = 0
  return 51 * 7 + dow + 1;
}
