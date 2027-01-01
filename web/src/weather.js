// Weather for the planner: which way a round trip should leave.
// Rule (chosen by Manu, 2027-01-01): into the wind first, so the way home has the wind behind;
// unless rain is likely that way and another side is clearly drier, then the driest side.
// Source: Open-Meteo (free, no key). Only rounded coordinates go out, nothing about the user.

const API = 'https://api.open-meteo.com/v1/forecast';
const R_EARTH = 6371000;
const SHORT = ['N', 'NO', 'O', 'ZO', 'Z', 'ZW', 'W', 'NW'];
const SPEED = { walk: 5, hike: 5, run: 10 };                 // km/h; everything else rides a bike
const RAIN_LIKELY = 50, RAIN_GAIN = 20;                      // % : rain decides above this chance, when another side is this much drier
const CALM = 8, CALM_GAIN = 15;                              // km/h : with less wind the driest side wins sooner

export class WeatherError extends Error {}

const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const idx = (deg) => ((Math.round(deg / 45) % 8) + 8) % 8;

function offset([lat, lon], distM, bearingRad) {
  const dLat = (distM * Math.cos(bearingRad)) / R_EARTH;
  const dLon = (distM * Math.sin(bearingRad)) / (R_EARTH * Math.cos((lat * Math.PI) / 180));
  return [lat + (dLat * 180) / Math.PI, lon + (dLon * 180) / Math.PI];
}

/** Hours a trip of km kilometres takes, for the forecast window (1 to 8). */
export function rideHours(km, sport = 'bike') {
  return Math.min(Math.max(Math.ceil((Number(km) || 0) / (SPEED[sport] || 22)), 1), 8);
}

/**
 * The advice from the numbers. wind: [{ speed (km/h), dir (degrees it comes from) }] per hour at
 * the start; rainHere: chance of rain (%) per hour at the start; rainBy: for each of the eight
 * compass points (N, NO, ... NW) the chances per hour where a loop that way would go.
 * Returns { heading (0..315), why: 'wind' | 'rain', wind: { from, kmh }, rain: { here, by, there }, hours, text }.
 */
export function weatherAdvice({ wind, rainHere, rainBy }) {
  if (!wind || !wind.length || !rainBy || rainBy.length !== 8) throw new WeatherError('Geen weerbericht voor deze plek.');
  // Mean wind as a vector, so 350° and 10° give north and not south.
  const x = mean(wind.map((w) => w.speed * Math.sin((w.dir * Math.PI) / 180)));
  const y = mean(wind.map((w) => w.speed * Math.cos((w.dir * Math.PI) / 180)));
  const from = idx(((Math.atan2(x, y) * 180) / Math.PI + 360) % 360);
  const kmh = Math.round(mean(wind.map((w) => w.speed)));
  const by = rainBy.map((h) => Math.round(mean(h)));
  const here = Math.round(mean(rainHere || []));
  // The driest side; between equal sides the one closest to riding into the wind.
  const away = (i) => Math.min((i - from + 8) % 8, (from - i + 8) % 8);
  let dry = from;
  for (let i = 0; i < 8; i++) if (by[i] < by[dry] || (by[i] === by[dry] && away(i) < away(dry))) dry = i;
  const gain = by[from] - by[dry];
  const rainWins = dry !== from && ((by[from] >= RAIN_LIKELY && gain >= RAIN_GAIN) || (kmh < CALM && gain >= CALM_GAIN));
  const go = rainWins ? dry : from;
  const hours = wind.length;
  // Short: it sits next to a button in the planner, on a phone too.
  const windText = kmh < 2 ? 'bijna geen wind' : `wind ${kmh} km/u uit ${SHORT[from]}`;
  const text = rainWins
    ? `Droogst richting ${SHORT[go]}: regenkans ${by[go]} % (${by[from]} % tegen de wind in) · ${windText}`
    : `${windText[0].toUpperCase()}${windText.slice(1)} · tegenwind eerst · regenkans ${by[go]} %`;
  return { heading: go * 45, why: rainWins ? 'rain' : 'wind', wind: { from: from * 45, kmh }, rain: { here, by, there: by[go] }, hours, text };
}

const cache = new Map();   // key -> { at, value }
const KEEP_MS = 15 * 60 * 1000;

/** Advice for a round trip of km kilometres from start [lat, lon], leaving now. */
export async function planWeather({ start, km, sport = 'bike' }, fetchImpl = fetch) {
  const lat = Number(start && start[0]), lon = Number(start && start[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new WeatherError('Kies een vertrekpunt.');
  const len = Math.min(Math.max(Number(km) || 30, 3), 150);
  const hours = rideHours(len, sport);
  // Where a loop that way goes: the middle of a circle through the start (see planNodeLoop).
  const radius = Math.min(Math.max((len * 1000) / (2 * Math.PI * 1.3), 1500), 25000);
  const pts = [[lat, lon], ...Array.from({ length: 8 }, (_, i) => offset([lat, lon], radius, (i * Math.PI) / 4))]
    .map((p) => [p[0].toFixed(2), p[1].toFixed(2)]);       // about a kilometre: enough for weather
  const key = `${pts[0].join(',')}:${Math.round(radius / 1000)}:${hours}:${Math.floor(Date.now() / 3600000)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.value;
  const q = new URLSearchParams({
    latitude: pts.map((p) => p[0]).join(','), longitude: pts.map((p) => p[1]).join(','),
    hourly: 'wind_speed_10m,wind_direction_10m,precipitation_probability', forecast_hours: String(hours), timezone: 'UTC',
  });
  let data;
  try {
    const res = await fetchImpl(`${API}?${q}`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    data = await res.json();
  } catch (e) {
    throw new WeatherError('Het weerbericht is nu niet bereikbaar. Kies de richting zelf.');
  }
  const list = Array.isArray(data) ? data : [data];
  const h = (i, k) => ((list[i] && list[i].hourly && list[i].hourly[k]) || []).map(Number).filter(Number.isFinite);
  if (list.length !== 9) throw new WeatherError('Geen weerbericht voor deze plek.');
  const speed = h(0, 'wind_speed_10m'), dir = h(0, 'wind_direction_10m');
  const value = weatherAdvice({
    wind: speed.map((s, i) => ({ speed: s, dir: dir[i] ?? 0 })),
    rainHere: h(0, 'precipitation_probability'),
    rainBy: Array.from({ length: 8 }, (_, i) => h(i + 1, 'precipitation_probability')),
  });
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}
