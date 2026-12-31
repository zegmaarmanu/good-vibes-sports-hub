// The look of the whole setup (site, phone app and watch): one accent colour and two fonts,
// stored in settings under 'look'. font = the main one (titles, big numbers, buttons; also the
// phone's own screens and the closest one on the watch), font2 = the second one (plain text).
// A look saved before font2 existed has one font for everything. The watch shows only its own 64 colours (each channel 00, 55,
// AA or FF), so the accent is always one of those: then site, phone and watch show the same
// colour. Black text sits on the accent (buttons, the junction signs), and in the dark theme the
// accent is a line on black, so it needs enough contrast against black.

export const DEFAULT_LOOK = { accent: '#AAFF00', font: '', font2: '' };   // font '' = the device's own

const LEVELS = ['00', '55', 'AA', 'FF'];
/** All 64 watch colours, as #RRGGBB. */
export const WATCH_COLOURS = LEVELS.flatMap((r) => LEVELS.flatMap((g) => LEVELS.map((b) => `#${r}${g}${b}`)));

/** Tested accents: the Good Vibes lime first. */
export const PRESETS = [
  ['#AAFF00', 'Lime'], ['#55FF55', 'Groen'], ['#00FFAA', 'Mint'], ['#55FFFF', 'Cyaan'], ['#55AAFF', 'Blauw'],
  ['#AAAAFF', 'Lila'], ['#FF55AA', 'Roze'], ['#FF5555', 'Rood'], ['#FFAA00', 'Oranje'], ['#FFFF00', 'Geel'],
];

const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
/** Contrast of a colour against black (WCAG ratio). */
export const contrastOnBlack = (hex) => (luminance(hex) + 0.05) / 0.05;
export const MIN_CONTRAST = 4.5;

export const isWatchColour = (hex) => WATCH_COLOURS.includes(String(hex).toUpperCase());
export const usableAccent = (hex) => isWatchColour(hex) && contrastOnBlack(String(hex).toUpperCase()) >= MIN_CONTRAST;

/** A Google Fonts family name: letters, digits and spaces only (it goes into a URL and CSS). */
export const cleanFont = (s) => String(s || '').replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

export function normalizeLook(v) {
  const accent = String(v?.accent || '').toUpperCase();
  const font = cleanFont(v?.font);
  return { accent: usableAccent(accent) ? accent : DEFAULT_LOOK.accent, font, font2: v?.font2 === undefined ? font : cleanFont(v.font2) };
}

// The watch cannot load fonts: its numbers come in a few built-in families. Each Google Fonts
// category maps to the closest one (0 = Roboto, as before).
export const WATCH_FONTS = ['Roboto', 'Roboto Slab', 'Roboto Mono', 'Oswald'];
// Tall, narrow families that Google files under sans-serif: closest to Oswald on the watch.
const NARROW = ['Bebas Neue', 'Anton', 'Fjalla One', 'Teko', 'Pathway Gothic One', 'Antonio', 'Six Caps', 'Big Shoulders Display', 'Smooch Sans'];
export function watchFont(font, category) {
  if (!font) return 0;
  const i = WATCH_FONTS.indexOf(font);
  if (i >= 0) return i;
  if (category === 'serif') return 1;
  if (category === 'monospace') return 2;
  if (category === 'display' || category === 'handwriting' || NARROW.includes(font) || /condensed|narrow|compressed|league gothic/i.test(font)) return 3;
  return 0;
}
