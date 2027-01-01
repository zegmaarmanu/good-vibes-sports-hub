// Own copy of places to stop on a ride (cafés, coffee, food), see the pois table and
// scripts/import-pois.py. The planner shows them as map layers.
import { sql } from './db.js';

/** Map layers, in the order shown. */
// smoke: smokespots, places to rest with a view (a bench, a picnic table, a viewpoint), scored by
// scripts/import-pois.py. For those the column hours holds why it was chosen and brand the score.
export const POI_KINDS = { cafe: 'Cafés', coffee: 'Koffie', food: 'Eten', smoke: 'Smokespots' };

const MAX_LAT_SPAN = 0.8;    // about zoom 11 on a wide screen; the grid thins it to what fits
const MAX_LON_SPAN = 1.4;

export class PoiError extends Error {}

// OpenStreetMap node or way (n123, w456), or a café page of the guide Kroeg & Karaf (kk:cafe/<town>/<name>).
const ID = /^([nw]\d{1,15}|kk:cafe\/[a-z0-9._-]{1,60}\/[a-z0-9._-]{1,80})$/;

/** Replaces all places of one kind. list: [[osmId, amenity, name, lat, lon, hours, brand, cuisine, cycling, food], ...]. */
export async function replacePois(kind, list) {
  if (!POI_KINDS[kind]) throw new PoiError('unknown kind');
  const text = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  const rows = list
    .filter((p) => Array.isArray(p) && ID.test(String(p[0])) && text(p[1], 40)
      && Number.isFinite(+p[3]) && Number.isFinite(+p[4]) && Math.abs(+p[3]) <= 90 && Math.abs(+p[4]) <= 180)
    .map((p) => ({
      kind, osm_id: String(p[0]), amenity: text(p[1], 40), name: text(p[2], 120) || '', lat: +p[3], lon: +p[4],
      hours: text(p[5], 200), brand: text(p[6], 80), cuisine: text(p[7], 80), cycling: p[8] === true, food: p[9] === true,
    }));
  // Never empty a layer by accident: a list that is mostly unusable changes nothing.
  if (rows.length < 100 || rows.length < list.length / 2) throw new PoiError(`only ${rows.length} of ${list.length} places usable`);
  await sql.begin(async (tx) => {
    await tx`DELETE FROM pois WHERE kind = ${kind}`;
    for (let i = 0; i < rows.length; i += 2000) {
      await tx`INSERT INTO pois ${tx(rows.slice(i, i + 2000), 'kind', 'osm_id', 'amenity', 'name', 'lat', 'lon', 'hours', 'brand', 'cuisine', 'cycling', 'food')}
        ON CONFLICT DO NOTHING`;
    }
  });
  return rows.length;
}

/**
 * Places of the given kinds inside a map view: { pois: [...], thinned }. With more than
 * limit places, one per grid cell is kept (named places and cyclists' cafés first), so a
 * busy town centre stays readable and the phone stays quick.
 */
export async function poisIn({ kinds, south, west, north, east, limit = 250 }) {
  const ks = [...new Set(String(kinds || '').split(','))].filter((k) => POI_KINDS[k]);
  const b = [south, west, north, east].map(Number);
  if (!ks.length) return { pois: [], thinned: false };
  if (!b.every(Number.isFinite) || b[0] >= b[2] || b[1] >= b[3]) throw new PoiError('Ongeldig gebied.');
  if (b[2] - b[0] > MAX_LAT_SPAN || b[3] - b[1] > MAX_LON_SPAN) throw new PoiError('Zoom verder in om de plekken te zien.');
  const [s, w, n, e] = b;
  const [st] = await sql`SELECT count(*)::int AS count, min(lat) AS s, min(lon) AS w, max(lat) AS n, max(lon) AS e FROM pois
    WHERE kind = ANY(${ks}) AND lat BETWEEN ${s} AND ${n} AND lon BETWEEN ${w} AND ${e}`;
  if (st.count <= limit) {
    const rows = await sql`SELECT * FROM pois
      WHERE kind = ANY(${ks}) AND lat BETWEEN ${s} AND ${n} AND lon BETWEEN ${w} AND ${e}`;
    return { pois: rows.map(toPoi), thinned: false };
  }
  // The grid covers only where places are; it starts fine and gets coarser until the result
  // fits, because places bunch up (a town centre) and a coarse grid would leave too few.
  const base = Math.sqrt(limit / ks.length);   // cells per side, per kind
  let rows = [];
  for (const f of [3, 2, 1.4, 1, 0.7]) {
    const g = Math.max(Math.floor(base * f), 2);
    const dy = (st.n - st.s) / g || 1e-6, dx = (st.e - st.w) / g || 1e-6;
    rows = await sql`SELECT DISTINCT ON (kind, cy, cx) * FROM (
        SELECT *, floor((lat - ${st.s}) / ${dy}) AS cy, floor((lon - ${st.w}) / ${dx}) AS cx FROM pois
        WHERE kind = ANY(${ks}) AND lat BETWEEN ${s} AND ${n} AND lon BETWEEN ${w} AND ${e}) p
      ORDER BY kind, cy, cx, cycling DESC, (name <> '') DESC, (CASE WHEN kind = 'smoke' THEN brand::float ELSE 0 END) DESC, osm_id`;
    if (rows.length <= limit) break;
  }
  if (rows.length > limit) rows = rows.slice(0, limit);
  return { pois: rows.map(toPoi), thinned: true };
}

/**
 * What the map needs of a place. plain: a pub (in Belgium: a café) without a chain and without
 * a kitchen, the closest OpenStreetMap gets to a "volkscafé" (there is no tag for it).
 */
// A title for a smokespot that has no name in OpenStreetMap (94 % of them): what you sit on plus
// the strongest reason it was picked, like "Picknicktafel aan het water".
const SEATS = { viewpoint: 'Uitkijkpunt', picnic: 'Picknicktafel', shelter: 'Schuilhut', bench: 'Bank' };
export function smokeTitle(type, why = '') {
  const seat = SEATS[type] || 'Smokespot';
  const water = /water op (\d+) m/.exec(why);
  if (water && Number(water[1]) <= 30) return `${seat} aan het water`;
  if (why.includes('in bos of natuur')) return `${seat} in de natuur`;
  if (type !== 'viewpoint' && why.includes('open zicht')) return `${seat} met open zicht`;
  if (water) return `${seat} bij het water`;
  if (why.includes('bos of natuur vlakbij')) return `${seat} bij de natuur`;
  if (why.includes('aan fietspad')) return `${seat} langs het fietspad`;
  return seat;
}

export function toPoi(r) {
  // Cafés from the guide Kroeg & Karaf: id "kk:<page>", type is their kind of café.
  const kk = r.osm_id.startsWith('kk:');
  if (r.kind === 'smoke') {
    return { id: r.osm_id, kind: r.kind, type: r.amenity, name: r.name || smokeTitle(r.amenity, r.hours || ''), lat: r.lat, lon: r.lon, source: 'osm', page: null,
      hours: null, cycling: !!r.cycling, food: false, plain: false, why: r.hours || '', score: Number(r.brand) || 0 };
  }
  return {
    id: r.osm_id, kind: r.kind, type: r.amenity, name: r.name, lat: r.lat, lon: r.lon,
    source: kk ? 'kk' : 'osm', page: kk ? 'https://kroegenkaraf.be/' + r.osm_id.slice(3) : null,
    hours: r.hours || null, cycling: !!r.cycling, food: !!r.food,
    plain: r.amenity === 'pub' && !r.brand && !r.cuisine && !r.food,
  };
}
