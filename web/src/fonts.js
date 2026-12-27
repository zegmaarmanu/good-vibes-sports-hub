// Google Fonts, served from this site: the server fetches the CSS and font files from Google once
// and keeps them, so visitors' browsers (and the phone) only talk to sport.zegmaarmanu.be.
import { cleanFont } from './look.js';

const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const DAY = 86400000;

// A short list for when Google cannot be reached.
const FALLBACK = [
  ['Inter', 'sans-serif'], ['Roboto', 'sans-serif'], ['Lato', 'sans-serif'], ['Montserrat', 'sans-serif'],
  ['Poppins', 'sans-serif'], ['Nunito', 'sans-serif'], ['Work Sans', 'sans-serif'], ['Barlow', 'sans-serif'],
  ['Roboto Condensed', 'sans-serif'], ['Oswald', 'display'], ['Bebas Neue', 'display'], ['Archivo Black', 'sans-serif'],
  ['Merriweather', 'serif'], ['Roboto Slab', 'serif'], ['Playfair Display', 'serif'], ['Lora', 'serif'],
  ['Roboto Mono', 'monospace'], ['JetBrains Mono', 'monospace'], ['Space Mono', 'monospace'], ['Caveat', 'handwriting'],
].map(([family, category]) => ({ family, category }));

let list = null, listAt = 0;
/** All Google Fonts families, most popular first: [{ family, category }] (category in lower case, dashed). */
export async function fontList() {
  if (list && Date.now() - listAt < DAY) return list;
  try {
    const r = await fetch('https://fonts.google.com/metadata/fonts', { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(String(r.status));
    const d = JSON.parse((await r.text()).replace(/^\)\]\}'/, ''));
    list = d.familyMetadataList
      .slice().sort((a, b) => (a.popularity || 1e9) - (b.popularity || 1e9))
      .map((f) => ({ family: f.family, category: String(f.category).toLowerCase().replace(/ /g, '-') }));
    listAt = Date.now();
  } catch {
    if (!list) list = FALLBACK;
  }
  return list;
}

export async function fontCategory(family) {
  const f = (await fontList()).find((x) => x.family === family);
  return f ? f.category : null;
}

const cssCache = new Map();
async function googleCss(family, ua) {
  const key = `${ua === CHROME ? 'w' : 't'}:${family}`;
  if (cssCache.has(key)) return cssCache.get(key);
  const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}:wght@400;700&display=swap`;
  const r = await fetch(url, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) return null;
  const css = await r.text();
  if (cssCache.size > 50) cssCache.clear();
  cssCache.set(key, css);
  return css;
}

/** The @font-face rules for a family (woff2), pointing to /font/file/...; null when Google does not know it. */
export async function fontCss(family) {
  family = cleanFont(family);
  if (!family) return null;
  const css = await googleCss(family, CHROME);
  return css && css.replace(/url\(https:\/\/fonts\.gstatic\.com\/([^)]+)\)/g, 'url(/font/file/$1)');
}

/** For the phone: the TrueType files of a family, { 400: path, 700: path } (paths under /font/file/). */
export async function fontTtf(family) {
  family = cleanFont(family);
  if (!family) return null;
  const css = await googleCss(family, 'node');
  if (!css) return null;
  const out = {};
  for (const m of css.matchAll(/font-weight:\s*(\d+);[^}]*?url\(https:\/\/fonts\.gstatic\.com\/([^)]+\.ttf)\)/g)) out[m[1]] = `/font/file/${m[2]}`;
  return Object.keys(out).length ? out : null;
}

const files = new Map();
let filesBytes = 0;
/** A font file from fonts.gstatic.com, kept in memory: { body, type } or null. */
export async function fontFile(path) {
  if (!/^s\/[a-z0-9]+\/v\d+\/[A-Za-z0-9_\-.]+\.(woff2|ttf)$/.test(path)) return null;
  if (files.has(path)) return files.get(path);
  const r = await fetch(`https://fonts.gstatic.com/${path}`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) return null;
  const body = Buffer.from(await r.arrayBuffer());
  const f = { body, type: path.endsWith('.ttf') ? 'font/ttf' : 'font/woff2' };
  if (filesBytes + body.length > 40 * 1024 * 1024) { files.clear(); filesBytes = 0; }
  files.set(path, f);
  filesBytes += body.length;
  return f;
}
