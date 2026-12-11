// GPX reading and writing. Regex-based on purpose: GPX from Strava, Komoot, Garmin,
// RideWithGPS and our own app is simple and flat, and this avoids an XML dependency.

const ptRe = /<(trkpt|rtept)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g;
const attr = (s, name) => {
  const m = s.match(new RegExp(`\\b${name}\\s*=\\s*["']([-0-9.eE+]+)["']`));
  return m ? Number(m[1]) : NaN;
};
const tag = (s, name) => {
  const m = s.match(new RegExp(`<(?:\\w+:)?${name}>\\s*([^<]*?)\\s*</(?:\\w+:)?${name}>`));
  return m ? m[1] : null;
};

function unescape(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

export function gpxName(gpx) {
  const m = gpx.match(/<name>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/name>/);
  return m ? unescape(m[1].trim()) : '';
}

/** Sport from <type> (Strava style "cycling"/"running"/"walking", or Garmin words). */
export function gpxSport(gpx) {
  const t = (tag(gpx, 'type') || '').toLowerCase();
  if (/run|lopen/.test(t)) return 'running';
  if (/walk|hik|wandel/.test(t)) return 'walking';
  if (/cycl|bik|ride|fiets/.test(t)) return 'cycling';
  return null;
}

/** Points of a recorded activity: [[tMs, lat, lon, ele], ...] and hr [[tMs, bpm], ...]. */
export function parseActivityGpx(gpx) {
  const points = [];
  const hr = [];
  for (const m of gpx.matchAll(ptRe)) {
    if (m[1] !== 'trkpt') continue;
    const lat = attr(m[2], 'lat');
    const lon = attr(m[2], 'lon');
    const body = m[4] || '';
    const time = Date.parse(tag(body, 'time') || '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(time)) continue;
    const ele = Number(tag(body, 'ele'));
    points.push([time, lat, lon, Number.isFinite(ele) ? ele : 0]);
    const bpm = Number(tag(body, 'hr'));
    if (Number.isFinite(bpm) && bpm > 0) hr.push([time, bpm]);
  }
  points.sort((a, b) => a[0] - b[0]);
  return { name: gpxName(gpx), sport: gpxSport(gpx), points, hr };
}

/** Points of a route: [[lat, lon, ele], ...] — track points, otherwise route points. */
export function parseRouteGpx(gpx) {
  const all = [...gpx.matchAll(ptRe)];
  const kind = all.some((m) => m[1] === 'trkpt') ? 'trkpt' : 'rtept';
  const points = [];
  for (const m of all) {
    if (m[1] !== kind) continue;
    const lat = attr(m[2], 'lat');
    const lon = attr(m[2], 'lon');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const ele = Number(tag(m[4] || '', 'ele'));
    points.push([lat, lon, Number.isFinite(ele) ? ele : 0]);
  }
  return { name: gpxName(gpx), points };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f7 = (n) => Number(n).toFixed(7);
const f1 = (n) => Number(n || 0).toFixed(1);

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Good Vibes Sports HUB" xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd"
  xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">`;

export function activityToGpx({ name, sport, points, hr }) {
  const hrAt = nearestHr(points, hr);
  const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
  let out = `${HEAD}\n<metadata><name>${esc(name)}</name><time>${points.length ? iso(points[0][0]) : ''}</time></metadata>\n`;
  out += `<trk><name>${esc(name)}</name><type>${esc(sport)}</type><trkseg>\n`;
  points.forEach((p, i) => {
    out += `<trkpt lat="${f7(p[1])}" lon="${f7(p[2])}"><ele>${f1(p[3])}</ele><time>${iso(p[0])}</time>`;
    if (hrAt[i]) out += `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${hrAt[i]}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>`;
    out += '</trkpt>\n';
  });
  return out + '</trkseg></trk></gpx>\n';
}

export function routeToGpx({ name, points }) {
  let out = `${HEAD}\n<metadata><name>${esc(name)}</name></metadata>\n<trk><name>${esc(name)}</name><trkseg>\n`;
  for (const p of points) out += `<trkpt lat="${f7(p[0])}" lon="${f7(p[1])}"><ele>${f1(p[2])}</ele></trkpt>\n`;
  return out + '</trkseg></trk></gpx>\n';
}

function nearestHr(points, hr) {
  const out = new Array(points.length).fill(0);
  if (!hr || !hr.length) return out;
  const sorted = [...hr].sort((a, b) => a[0] - b[0]);
  let j = 0;
  points.forEach((p, i) => {
    while (j + 1 < sorted.length && Math.abs(sorted[j + 1][0] - p[0]) <= Math.abs(sorted[j][0] - p[0])) j++;
    if (Math.abs(sorted[j][0] - p[0]) < 30000) out[i] = sorted[j][1];
  });
  return out;
}

export function safeFileName(name, fallback = 'activity') {
  const s = String(name || '').normalize('NFKD').replace(/[^\w -]/g, '').trim().replace(/\s+/g, '_');
  return (s || fallback).slice(0, 80) + '.gpx';
}
