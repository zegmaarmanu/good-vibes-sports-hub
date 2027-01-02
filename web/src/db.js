import postgres from 'postgres';

// One connection pool for the app. DATABASE_URL comes from Coolify (or docker compose locally).
export const sql = postgres(process.env.DATABASE_URL || 'postgres://gvs:gvs@localhost:5432/gvs', {
  max: 5,
  onnotice: () => {},
});

// Schema changes go here as new entries; each runs once, in order.
const MIGRATIONS = [
  `CREATE TABLE activities (
     id            bigserial PRIMARY KEY,
     client_id     text UNIQUE,                 -- id from the phone, so re-uploads do not duplicate
     sport         text NOT NULL,               -- cycling | running | walking
     name          text NOT NULL DEFAULT '',
     started_at    timestamptz NOT NULL,
     duration_s    integer NOT NULL DEFAULT 0,  -- moving time
     elapsed_s     integer NOT NULL DEFAULT 0,
     distance_m    double precision NOT NULL DEFAULT 0,
     ascent_m      double precision NOT NULL DEFAULT 0,
     avg_speed_ms  double precision NOT NULL DEFAULT 0,
     max_speed_ms  double precision NOT NULL DEFAULT 0,
     avg_hr        integer,
     max_hr        integer,
     points        jsonb NOT NULL DEFAULT '[]', -- [[tMs, lat, lon, ele], ...]
     hr            jsonb NOT NULL DEFAULT '[]', -- [[tMs, bpm], ...]
     source        text NOT NULL DEFAULT 'phone',
     interrupted   boolean NOT NULL DEFAULT false,
     created_at    timestamptz NOT NULL DEFAULT now(),
     updated_at    timestamptz NOT NULL DEFAULT now()
   );
   CREATE INDEX activities_started_at ON activities (started_at DESC);

   CREATE TABLE routes (
     id          bigserial PRIMARY KEY,
     name        text NOT NULL,
     distance_m  double precision NOT NULL DEFAULT 0,
     ascent_m    double precision NOT NULL DEFAULT 0,
     points      jsonb NOT NULL,                -- [[lat, lon, ele], ...]
     source      text NOT NULL DEFAULT 'gpx',
     created_at  timestamptz NOT NULL DEFAULT now(),
     updated_at  timestamptz NOT NULL DEFAULT now()
   );

   CREATE TABLE api_tokens (
     id           bigserial PRIMARY KEY,
     name         text NOT NULL,
     token_hash   text NOT NULL UNIQUE,         -- sha256 of the token; the token itself is never stored
     created_at   timestamptz NOT NULL DEFAULT now(),
     last_used_at timestamptz
   );

   CREATE TABLE settings (
     key   text PRIMARY KEY,
     value jsonb NOT NULL
   );`,
  // Junctions of the cycling (rcn) and walking (rwn) node networks, an own copy from
  // OpenStreetMap (Belgium + Netherlands), refreshed by scripts/import-nodes.py.
  `CREATE TABLE network_nodes (
     net     text NOT NULL,                 -- rcn | rwn
     osm_id  bigint NOT NULL,
     ref     text NOT NULL,                 -- number on the sign, e.g. "12"
     lat     double precision NOT NULL,
     lon     double precision NOT NULL,
     PRIMARY KEY (net, osm_id)
   );
   CREATE INDEX network_nodes_area ON network_nodes (net, lat, lon);`,
  // The official links between those junctions (the signposted "08-31" routes), as a graph:
  // segments between junctions and crossings, a/b = OSM node ids. The planner routes over
  // these. An import writes a new generation (gen) and switches over when complete.
  `CREATE TABLE network_links (
     id      bigserial PRIMARY KEY,
     net     text NOT NULL,
     gen     text NOT NULL,
     a       bigint NOT NULL,
     b       bigint NOT NULL,
     alat    double precision NOT NULL, alon double precision NOT NULL,
     blat    double precision NOT NULL, blon double precision NOT NULL,
     length_m real NOT NULL,
     s double precision NOT NULL, w double precision NOT NULL,
     n double precision NOT NULL, e double precision NOT NULL,
     line    text NOT NULL                  -- encoded polyline, precision 1e5
   );
   CREATE INDEX network_links_area ON network_links (net, gen, s, w);`,
  // Surface per link (metres paved and unpaved; the rest is unknown), from the import. Lets the
  // planner show and steer how much of a junction route is unpaved.
  `ALTER TABLE network_links ADD COLUMN paved_m real NOT NULL DEFAULT 0, ADD COLUMN unpaved_m real NOT NULL DEFAULT 0;`,
  // Places to stop on a ride (map layers in the planner), an own copy from OpenStreetMap
  // (Belgium + Netherlands), refreshed monthly by scripts/import-pois.py.
  `CREATE TABLE pois (
     kind     text NOT NULL,                 -- cafe | coffee | food
     osm_id   text NOT NULL,                 -- n123 (node) or w456 (building outline)
     amenity  text NOT NULL,                 -- pub, bar, biergarten, cafe, restaurant, fast_food, ice_cream
     name     text NOT NULL DEFAULT '',
     lat      double precision NOT NULL,
     lon      double precision NOT NULL,
     hours    text,                          -- opening_hours as written in OpenStreetMap
     brand    text,                          -- chain (Starbucks…); none for a local café
     cuisine  text,
     cycling  boolean NOT NULL DEFAULT false, -- cyclists' café
     food     boolean NOT NULL DEFAULT false, -- a café that also serves food
     PRIMARY KEY (kind, osm_id)
   );
   CREATE INDEX pois_area ON pois (kind, lat, lon);`,
  // Stops on a route (tussenstops): [{ name, kind, lat, lon, at }], at = metres along the route.
  // The watch shows the next one and the phone pauses the ride there.
  `ALTER TABLE routes ADD COLUMN stops jsonb NOT NULL DEFAULT '[]';`,
  // Health data (2026-12-16), first from the watch (Pebble Health), later also imported from
  // other sources: kept for good. source tells where a row came from.
  `CREATE TABLE health_minutes (
     t       timestamptz NOT NULL,
     steps   smallint NOT NULL DEFAULT 0,
     hr      smallint,                    -- null = not measured that minute
     vmc     integer NOT NULL DEFAULT 0,  -- movement (Pebble's vector magnitude counts)
     light   smallint,                    -- ambient light level
     source  text NOT NULL DEFAULT 'pebble',
     PRIMARY KEY (t, source)
   );
   CREATE TABLE health_days (
     day           date NOT NULL,         -- local date (Europe/Brussels)
     source        text NOT NULL DEFAULT 'pebble',
     steps         integer,
     active_s      integer,
     distance_m    integer,
     sleep_s       integer,
     deep_sleep_s  integer,
     active_kcal   integer,
     resting_kcal  integer,
     updated_at    timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (day, source)
   );
   CREATE TABLE health_sessions (
     kind        text NOT NULL,           -- sleep | deep_sleep | walk | run | workout
     started_at  timestamptz NOT NULL,
     duration_s  integer NOT NULL,
     source      text NOT NULL DEFAULT 'pebble',
     PRIMARY KEY (kind, started_at, source)
   );
   CREATE INDEX health_sessions_start ON health_sessions (started_at);`,
  // History from other sources (2026-12-17): the Garmin and Google Fit exports. Garmin gives a
  // resting heart rate per day but no minutes. health_day_best: one row per day, in this order:
  // the watch (Pebble), Garmin, Google Fit.
  `ALTER TABLE health_days ADD COLUMN rest_hr smallint;
   CREATE VIEW health_day_best AS
     SELECT DISTINCT ON (day) * FROM health_days
     ORDER BY day, CASE source WHEN 'pebble' THEN 0 WHEN 'garmin' THEN 1 ELSE 2 END, updated_at DESC;`,
  // Blood oxygen (SpO2) per day (2027-01-02): the day's average and lowest value, in percent.
  // From the Garmin export for now; the Pebble measures it too but apps cannot read it yet.
  // The view is made again because its columns were fixed when it was created.
  `ALTER TABLE health_days ADD COLUMN spo2 smallint, ADD COLUMN spo2_low smallint;
   CREATE OR REPLACE VIEW health_day_best AS
     SELECT DISTINCT ON (day) * FROM health_days
     ORDER BY day, CASE source WHEN 'pebble' THEN 0 WHEN 'garmin' THEN 1 ELSE 2 END, updated_at DESC;`,
];

export async function migrate() {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const done = new Set((await sql`SELECT version FROM schema_migrations`).map((r) => r.version));
  for (let i = 0; i < MIGRATIONS.length; i++) {
    const version = i + 1;
    if (done.has(version)) continue;
    await sql.begin(async (tx) => {
      await tx.unsafe(MIGRATIONS[i]);
      await tx`INSERT INTO schema_migrations (version) VALUES (${version})`;
    });
    console.log(`migration ${version} applied`);
  }
}

export async function getSetting(key, fallback) {
  const [row] = await sql`SELECT value FROM settings WHERE key = ${key}`;
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  await sql`INSERT INTO settings (key, value) VALUES (${key}, ${sql.json(value)})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}
