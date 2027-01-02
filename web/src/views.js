// HTML views. The `html` tag escapes every value unless it is wrapped in raw().
import { AsyncLocalStorage } from 'node:async_hooks';
import { PRESETS, WATCH_COLOURS, usableAccent, WATCH_FONTS, DEFAULT_LOOK } from './look.js';
import { proseHtml } from './analysis.js';

/** Per request: { theme: 'dark'|'light'|'auto', csrf, path, app } (app = shown inside the Android app). Set by a middleware in server.js. */
export const requestCtx = new AsyncLocalStorage();
export const THEMES = { dark: 'Donker', light: 'Licht', auto: 'Zoals het toestel' };

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s));
const escape = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const render = (v) => (v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(render).join('') : escape(v));
export function html(strings, ...values) {
  return raw(strings.reduce((out, s, i) => out + s + (i < values.length ? render(values[i]) : ''), ''));
}

// === Formatting (Dutch, Belgian time zone) ===

const TZ = 'Europe/Brussels';
const nf1 = new Intl.NumberFormat('nl-BE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const km = (m) => `${nf1.format((m || 0) / 1000)} km`;
export const duration = (s) => {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')} u` : `${m} min`;
};
export const speed = (ms) => `${nf1.format((ms || 0) * 3.6)} km/u`;
export const pace = (ms) => {
  if (!ms || ms < 0.3) return '–';
  const spk = 1000 / ms;
  return `${Math.floor(spk / 60)}:${String(Math.round(spk % 60)).padStart(2, '0')} /km`;
};
export const dateLong = (d) => new Intl.DateTimeFormat('nl-BE', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
export const dateShort = (d) => new Intl.DateTimeFormat('nl-BE', { timeZone: TZ, day: 'numeric', month: 'short' }).format(new Date(d));

export const SPORTS = { cycling: 'Fietsen', running: 'Lopen', walking: 'Wandelen' };
export const sportLabel = (s) => SPORTS[s] || s;
/** Speed for cycling, pace for running and walking. */
export const tempo = (sport, ms) => (sport === 'cycling' ? speed(ms) : pace(ms));

// === Layout ===

// What a stop (tussenstop) is, in words: the map layers plus your own stops.
// Start, end and stop: the same pictures as the pins on the planner map (plan.js PIN).
const ACT_ICON = (d) => `<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${d}</svg>`;
const ACT_ICONS = {
  start: ACT_ICON('<path d="M9 6.5v11l9-5.5z" fill="currentColor"/>'),
  end: ACT_ICON('<path d="M5 21V3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M6 4h13v9H6z" style="fill:var(--paper)" stroke="currentColor" stroke-width="1.6"/><path d="M6 4h3.3v3H6zM12.5 4h3.3v3h-3.3zM9.3 7h3.2v3H9.3zM15.8 7H19v3h-3.2zM6 10h3.3v3H6zM12.5 10h3.3v3h-3.3z" fill="currentColor"/>'),
  stop: ACT_ICON('<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M5 21V4M5 4h12l-3 4 3 4H5"/>'),
};
const LIST_ICON = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle cx="5" cy="6" r="2" fill="currentColor"/><circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="5" cy="18" r="2" fill="currentColor"/><path d="M10 6h11M10 12h11M10 18h11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const MAP_ICON = '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>';
// Big pictures for the first questions of the planner (round trip or not, on foot or by bike, start).
const WZ = (d) => `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const WZ_ICONS = {
  loop: WZ('<path d="M38 24a14 14 0 1 1-4.1-9.9"/><path d="M39 7v10H29"/>'),
  to: WZ('<path d="M10 42V6"/><path d="M11 8h26v18H11z" style="fill:var(--paper)"/><path d="M11 8h6.5v6H11zM24 8h6.5v6H24zM17.5 14H24v6h-6.5zM30.5 14H37v6h-6.5zM11 20h6.5v6H11zM24 20h6.5v6H24z" fill="currentColor" stroke="none"/>'),
  walk: WZ('<circle cx="26" cy="7" r="3.5"/><path d="M24 14l-5 13 7 6 2 11M23 21l-8 5M24 15l5 9 7 3M19 27l-5 15"/>'),
  bike: WZ('<circle cx="11" cy="32" r="8"/><circle cx="37" cy="32" r="8"/><path d="M11 32l7-14h14l5 14M18 18l8 14h-15M26 32l6-14M16 13h6M30 12h5"/>'),
  here: WZ('<circle cx="24" cy="24" r="6" fill="currentColor"/><circle cx="24" cy="24" r="15"/><path d="M24 3v6M24 39v6M3 24h6M39 24h6"/>'),
  home: WZ('<path d="M7 23 24 8l17 15"/><path d="M12 20v20h9V30h6v10h9V20"/>'),
  pick: WZ('<path d="M24 44s13-13.5 13-24a13 13 0 0 0-26 0c0 10.5 13 24 13 24z"/><circle cx="24" cy="20" r="4.5"/>'),
};
const STOP_KINDS = { cafe: 'Café', coffee: 'Koffie', food: 'Eten', smoke: 'Smokespot', own: 'Eigen stop' };
// The same shapes as the markers on the planner map (plan.js), so a button looks like what it shows.
const POI_ICONS = {
  cafe: '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M5 6h10v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM15 9h2.5a2.5 2.5 0 0 1 0 5H15M5 9.5h10"/></svg>',
  coffee: '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4 10h12v4a6 6 0 0 1-6 6 6 6 0 0 1-6-6zM16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5c-1 1.4 1 2.6 0 4M12 3.5c-1 1.4 1 2.6 0 4"/></svg>',
  food: '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-2.5 1.5-3.5 4-3.5 7v3H17"/></svg>',
  smoke: '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M3 13h18M5 13v6M19 13v6M5 9h14M5 5.5h14M7 5.5V13M17 5.5V13"/></svg>',
  own: '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M5 21V4M5 4h12l-3 4 3 4H5"/></svg>',
};

// Ondergrond: a smooth road, a road with gravel beside it, a trail over the hills.
const SURF = (d) => `<svg class="ico" viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">${d}</svg>`;
const SURF_ICONS = {
  paved: SURF('<path d="M9 29 13 3M23 29 19 3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M16 5v3M16 12v4M16 20v5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'),
  mixed: SURF('<path d="M6 29 10 3M16 29 13 3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="21" cy="10" r="1.6" fill="currentColor"/><circle cx="25" cy="15" r="2" fill="currentColor"/><circle cx="21.5" cy="20" r="1.6" fill="currentColor"/><circle cx="26.5" cy="24" r="2.2" fill="currentColor"/><circle cx="22" cy="27.5" r="1.4" fill="currentColor"/>'),
  offroad: SURF('<path d="M2 26 11 11l5 7 4-5 10 13z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><circle cx="24" cy="7" r="3" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M8 29c3-2 6 0 9-2s6 0 9-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 3.2"/>'),
};
// A small house, for "Thuis" in the planner (start choice, "Naar huis", the map).
const HOME_PATH = '<path d="M3.5 11.5 12 4l8.5 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 10v10h4.5v-5.5h3V20H18V10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>';
const HOME_ICON = `<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${HOME_PATH}</svg>`;
const NET_ICON = '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="6" cy="6" r="3" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="18" cy="18" r="3" fill="none" stroke="currentColor" stroke-width="2.2"/><path fill="none" stroke="currentColor" stroke-width="2.2" d="M8.5 8.5l7 7"/></svg>';
const BIG_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const ICONS = {
  home: '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" d="M3 11 12 3l9 8v10h-6v-6H9v6H3z"/>',
  rides: '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M2 13h4l3-7 5 13 3-6h5"/>',
  routes: '<circle cx="6" cy="18" r="2.6" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="18" cy="6" r="2.6" fill="none" stroke="currentColor" stroke-width="2.2"/><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M8.6 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.4"/>',
  heart: '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.6 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  gear: '<path fill="currentColor" d="M19.14 12.94a7.07 7.07 0 0 0 .06-.94 7.07 7.07 0 0 0-.06-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.48.48 0 0 0-.48.41l-.36 2.54c-.59.24-1.13.56-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.71 8.87a.48.48 0 0 0 .12.61l2.03 1.58a7.4 7.4 0 0 0 0 1.88l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.3.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.25.41.48.41h3.84c.24 0 .44-.17.48-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 0 0-.12-.61zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z"/>',
  // Stacked sheets: places on the map (layers). A complete svg, for use inside buttons.
  layers: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M12 3 2 8l10 5 10-5zM2 13l10 5 10-5M2 17.5l10 5 10-5"/></svg>',
  // Two opposite arrows: the route the other way round. A complete svg, for use inside buttons.
  swap: '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4 8h14m-4-4 4 4-4 4M20 16H6m4-4-4 4 4 4"/></svg>',
};

// The one obvious next step on every screen: plan a ride. On the site it sits in the header,
// always in view. The app has no web header, so there it stays at the bottom, under the thumb.
const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" d="M12 5v14M5 12h14"/></svg>';
const planBar = () => ((requestCtx.getStore() || {}).app ? html`<div class="actionbar"><a class="button primary" href="/plannen">Route plannen</a></div>` : '');

// GPX import in one step: drop files on the box (or anywhere on the page), or tap it to choose
// them. Rides: app.js reads each file's <type>; only when one has no sport does it ask which.
const gpxDrop = ({ action, csrf, ask = false, error = '' }) => html`<form method="post" action="${action}" enctype="multipart/form-data" class="gpxdrop"${ask ? raw(' data-ask-sport') : ''}>
  <input type="hidden" name="csrf" value="${csrf}">
  <label class="drop"><input type="file" name="files" accept=".gpx,application/gpx+xml" multiple>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15v4h16v-4"/></svg>
    <span><b>GPX importeren</b><span class="dropwhat"><span class="desktop-only">Sleep GPX-bestanden hierheen of klik om te kiezen</span><span class="mobile-only">Tik om GPX-bestanden te kiezen</span></span></span></label>
  ${ask ? html`<div class="dropsport" hidden><p><b class="dropnames"></b> zegt niet welke sport. Kies:</p>
    <div class="choices"><button name="sport" value="cycling">Fietsen</button><button name="sport" value="running">Lopen</button><button name="sport" value="walking">Wandelen</button><button type="button" class="link dropcancel">Annuleren</button></div></div>` : ''}
  <p class="dropbusy muted small" hidden role="status">Bezig met importeren…</p>
  ${error ? html`<p class="alarm">${error}</p>` : ''}
  <noscript><button class="small">Importeren</button></noscript>
</form>`;

export function layout({ title, active = '', body, loggedIn = true, wide = false, planning = false }) {
  const rc = requestCtx.getStore() || {};
  const theme = THEMES[rc.theme] ? rc.theme : 'dark';
  // Quick switch in the menu: dark <-> light (the setting also offers "like the device").
  const other = theme === 'light' ? 'dark' : 'light';
  const toggle = loggedIn && rc.csrf ? html`<form method="post" action="/weergave" class="themeform">
      <input type="hidden" name="csrf" value="${rc.csrf}"><input type="hidden" name="theme" value="${other}">
      <input type="hidden" name="next" value="${rc.path || '/'}">
      <button class="themebtn" aria-label="${other === 'light' ? 'Lichte weergave' : 'Donkere weergave'}" title="Licht / donker"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg></button></form>` : '';
  // In the Android app the tabs are native, so the web menu is left out.
  // Phone: three tabs at the bottom of the screen (like the app), the gear top right in the header;
  // wide screens: everything in the header.
  const tab = (href, key, label, icon) => html`<a href="${href}" class="${active === key ? 'on' : ''}${key === 'instellingen' ? ' gear' : ''}"${active === key ? raw(' aria-current="page"') : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${raw(icon)}</svg><span>${label}</span></a>`;
  const nav = loggedIn && !rc.app ? html`<nav class="top" aria-label="Hoofdmenu">
    <a href="/" class="brand"><img class="logo" src="/static/logo-ink.png" alt="Good Vibes" width="544" height="360"><span>Sports HUB</span></a>
    <div class="tabbar">
      ${tab('/activiteiten', 'ritten', 'Activiteiten', ICONS.rides)}${tab('/routes', 'routes', 'Routes', ICONS.routes)}${tab('/gezondheid', 'gezondheid', 'Gezondheid', ICONS.heart)}
    </div>
    ${planning ? '' : html`<a class="button primary navcta" href="/plannen">${raw(PLUS)}<span>Route plannen</span></a>`}
    ${toggle}
    ${tab('/instellingen', 'instellingen', 'Instellingen', ICONS.gear)}
  </nav>` : '';
  return `<!doctype html>${html`<html lang="nl" data-theme="${theme}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title} · Sports HUB</title>
<link rel="stylesheet" href="/static/app.css">
${lookStyle(rc.look)}
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="icon" href="/static/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/static/apple-touch-icon.png">
<script src="/static/app.js" defer></script>
</head><body class="${[rc.app ? 'inapp' : '', wide ? 'wide' : ''].filter(Boolean).join(' ')}">${nav}<main>${body}</main></body></html>`}`;
}

const SYSFONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
// What the main font is for: titles, big numbers, buttons and tabs. The second one is the body.
const HEAD_SEL = 'h1,h2,h3,button,.button,.stat b,a.cta b,nav.top a,nav.tabs a,.chart .ctitle,.pv-h,.pv-n,.pv-btn';
// The font sheet is kept by the browser for a day, so its address names the fonts: another
// choice is another address, and every page shows the new font at once.
/** The chosen accent and fonts on top of app.css (same specificity as the theme rules, later). */
function lookStyle(look) {
  const a = look && usableAccent(look.accent) ? look.accent : DEFAULT_LOOK.accent;
  const font = (look && look.font) || '', font2 = (look && look.font2) || '';
  let css = a === DEFAULT_LOOK.accent ? '' : `:root[data-theme]{--accent:${a}}:root[data-theme="dark"]{--accent-ink:${a}}@media (prefers-color-scheme: dark){:root[data-theme="auto"]{--accent-ink:${a}}}`;
  if (font2) css += `body{font-family:"${font2}",${SYSFONT}}`;
  if (font !== font2) css += `${HEAD_SEL}{font-family:${font ? `"${font}",` : ''}${SYSFONT}}`;
  if (!css) return '';
  return html`${font || font2 ? html`<link rel="stylesheet" href="/font/look.css?f=${encodeURIComponent(`${font}|${font2}`)}">` : ''}<style>${raw(css)}</style>`;
}

const stat = (value, label) => html`<div class="stat"><b>${value}</b><span>${label}</span></div>`;

// Tabs that show one panel at a time, so a page fits on one screen; a tap shows the next.
// items: [{ key, label, body }] (empty bodies are left out). wide: on wide screens all panels
// show side by side and the tabs go away (settings). The first panel is open; app.js switches.
function panes(name, items, wide = false) {
  const list = items.filter((it) => it.body && String(it.body).trim());
  if (!list.length) return '';
  if (list.length === 1) return html`<div class="panes single">${list[0].label ? html`<h2 class="panehead">${list[0].label}</h2>` : ''}<section class="pane">${raw(String(list[0].body))}</section></div>`;
  return html`<div class="panes${wide ? ' wide' : ''}" data-panes="${name}">
    <div class="panetabs" role="tablist">${list.map((it, i) => html`<button type="button" role="tab" id="tab-${name}-${it.key}" aria-controls="pane-${name}-${it.key}" aria-selected="${i ? 'false' : 'true'}"${i ? raw(' tabindex="-1"') : ''}>${it.label}</button>`)}</div>
    ${list.map((it, i) => html`<section class="pane" role="tabpanel" id="pane-${name}-${it.key}" aria-labelledby="tab-${name}-${it.key}" data-label="${it.label}"${i ? raw(' hidden') : ''}>${raw(String(it.body))}</section>`)}
  </div>`;
}

// === Pages ===

export function loginPage({ error, next }) {
  return layout({
    title: 'Inloggen', loggedIn: false, body: html`
    <section class="narrow">
      <img class="logo logo-large" src="/static/logo-ink.png" alt="Good Vibes" width="544" height="360">
      <h1>Sports HUB</h1>
      <p class="muted">Je activiteiten, hartslag en routes.</p>
      <form method="post" action="/login" class="stack">
        <input type="hidden" name="next" value="${next || '/'}">
        <label>Wachtwoord<input type="password" name="password" autocomplete="current-password" autofocus required></label>
        ${error ? html`<p class="alarm">${error}</p>` : ''}
        <button class="primary">Inloggen</button>
      </form>
    </section>` });
}

const nf0 = new Intl.NumberFormat('nl-BE');
const hm = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 3600)}u${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`; };
const clock = (d) => new Intl.DateTimeFormat('nl-BE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(d));

// Today from the watch, one line on the overview: tap for the health page.
const todayLine = (t) => t ? html`<a class="todayline" href="/gezondheid"><b>Vandaag</b>
  <span><b>${nf0.format(t.steps || 0)}</b> stappen</span>
  ${t.sleep ? html`<span><b>${hm(t.sleep)}</b> slaap</span>` : ''}
  ${t.restHr ? html`<span><b>${t.restHr}</b> rust-hartslag</span>` : ''}<i aria-hidden="true">›</i></a>` : '';

const MOVES = { walk: 'Wandeling', run: 'Loop', workout: 'Training' };
// Health as statistics. Two choices, each one tap: the period (day, 30 days, year) and the number
// (steps, heart rate, sleep). The three tiles show the number for that period and are the buttons
// for the chart under them, so one chart shows at a time and it is always clear which one.
export function healthPage({ day, today, prev, next, d, charts, stats, last, first, findings = [], coach = null, csrf = '' }) {
  const isToday = day === today;
  const thisYear = day.slice(0, 4) === today.slice(0, 4);
  const dayName = (s, opts) => new Intl.DateTimeFormat('nl-BE', { timeZone: 'UTC', ...opts }).format(new Date(s + 'T12:00:00Z'));
  const title = isToday ? 'Vandaag' : dayName(day, { weekday: 'long', day: 'numeric', month: 'long', ...(thisYear ? {} : { year: 'numeric' }) });
  const on = (s) => dayName(s, { day: 'numeric', month: 'short' });
  const none = (what) => `<p class="muted small hnone">${what}</p>`;
  const sub = (parts) => parts.filter(Boolean).join(' · ');
  const span = (st, unit) => (st.days || st.nights ? `${st.days || st.nights} ${unit}` : '');
  const periodTiles = (st, per) => [
    { key: 'stappen', value: st.steps.avg != null ? nf0.format(st.steps.avg) : '–', label: 'stappen / dag',
      sub: st.steps.days ? sub([`Samen ${nf0.format(st.steps.total)} stappen`, `beste dag ${nf0.format(st.steps.best.steps)} (${on(st.steps.best.day)})`, span(st.steps, 'dagen gemeten')]) : '', empty: `Geen stappen gemeten in ${per}.` },
    { key: 'hartslag', value: st.rest.avg ?? '–', label: 'rusthartslag',
      sub: st.rest.avg != null ? sub([`Laagste ${st.rest.low.rest_hr} (${on(st.rest.low.day)})`, `hoogste ${st.rest.high.rest_hr} (${on(st.rest.high.day)})`]) : '', empty: `Geen hartslag gemeten in ${per}.` },
    { key: 'slaap', value: st.sleep.avg != null ? hm(st.sleep.avg) : '–', label: 'slaap / nacht',
      sub: st.sleep.nights ? sub([`Kortste ${hm(st.sleep.short.sleep)} (${on(st.sleep.short.day)})`, `langste ${hm(st.sleep.long.sleep)} (${on(st.sleep.long.day)})`, span(st.sleep, 'nachten gemeten')]) : '', empty: `Geen slaap gemeten in ${per}.` },
  ];
  // Everything else that is stored, under "Meer gegevens": only the lines that have a value.
  const kcalDay = d.kcalActive != null || d.kcalRest != null ? (d.kcalActive || 0) + (d.kcalRest || 0) || null : null;
  const nDays = (n) => `${n} ${n === 1 ? 'dag' : 'dagen'} gemeten`;
  const periodFacts = (st) => [
    st.kcal?.avg != null && ['Calorieën per dag', `${nf0.format(st.kcal.avg)} kcal`, nDays(st.kcal.days)],
    st.active?.avg != null && ['Actief per dag', duration(st.active.avg), nDays(st.active.days)],
    st.distance?.days > 0 && ['Gestapt, samen', km(st.distance.total), nDays(st.distance.days)],
    st.spo2?.avg != null && ['Zuurstof in het bloed', `${st.spo2.avg} %`, nDays(st.spo2.days)],
  ];
  const factList = (facts) => { const f = (facts || []).filter(Boolean); return f.length ? html`<details class="hmore"><summary>Meer gegevens</summary>
    <dl class="hfacts">${f.map(([k, v, note]) => html`<div><dt>${k}</dt><dd><b>${v}</b>${note ? html` <span>${note}</span>` : ''}</dd></div>`)}</dl></details>` : ''; };
  const until = isToday ? '' : ` tot ${on(day)}`;
  const periods = [
    { key: 'dag', label: isToday ? 'Vandaag' : 'Dag', tiles: [
      { key: 'stappen', value: nf0.format(d.steps || 0), label: 'stappen',
        sub: sub([d.distance != null && `${km(d.distance)} gestapt`, d.active != null && `${duration(d.active)} actief`]), empty: 'Geen stappen per uur voor deze dag.' },
      { key: 'hartslag', value: d.restHr || '–', label: 'rusthartslag',
        sub: sub([d.avgHr && `Gemiddeld ${d.avgHr}`, d.maxHr && `hoogste ${d.maxHr}`]), empty: 'Geen hartslag gemeten op deze dag.' },
      { key: 'slaap', value: d.sleep ? hm(d.sleep) : '–', label: 'slaap',
        sub: sub([d.sleepFrom && `Van ${clock(d.sleepFrom)} tot ${clock(d.sleepTo)}`, d.deep ? `diepe slaap ${hm(d.deep)}${d.deepBlocks > 1 ? ` in ${d.deepBlocks} blokken` : ''}` : '']), empty: 'Geen slaap gemeten.' },
    ], facts: [
      kcalDay != null && ['Calorieën', `${nf0.format(kcalDay)} kcal`, sub([d.kcalActive ? `${nf0.format(d.kcalActive)} actief` : '', d.kcalRest ? `${nf0.format(d.kcalRest)} in rust` : ''])],
      d.spo2 && ['Zuurstof in het bloed', `${d.spo2} %`, d.spo2Low ? `laagste ${d.spo2Low} %` : ''],
      d.lightS > 0 && ['In het licht', hm(d.lightS), 'gemeten door de watch'],
      ...(d.moves || []).map((s) => [MOVES[s.kind], duration(s.duration), `om ${clock(s.start)}, herkend door de watch`]),
    ] },
    { key: 'maand', label: '30 dagen', caption: `Gemiddeld over 30 dagen${until}`, tiles: periodTiles(stats.maand, 'deze 30 dagen'), facts: periodFacts(stats.maand) },
    { key: 'jaar', label: 'Jaar', caption: `Gemiddeld over een jaar${until}`, tiles: periodTiles(stats.jaar, 'dit jaar'), facts: periodFacts(stats.jaar) },
  ];
  // Analyse: what fixed rules see in the 30 days up to this day, then the text a language model
  // wrote on request. "Let op" is written out, so a finding never depends on colour alone.
  const written = coach && (coach.text || coach.busy || coach.error || coach.configured);
  const analysis = html`<section class="hperiod hanalysis" id="hs-analyse" role="tabpanel" aria-labelledby="hp-analyse" data-period="analyse" hidden>
      <h2 class="hcaption">De laatste 30 dagen${until}, bekeken</h2>
      ${findings.length ? html`<dl class="hfind">${findings.map((f) => html`<div${f.tone ? raw(` class="${f.tone}"`) : ''}><dt>${f.title}${f.tone === 'note' ? html` <span class="flag">Let op</span>` : ''}</dt><dd><b>${f.value}</b><p>${f.text}</p></dd></div>`)}</dl>` : raw(none('Nog te weinig gegevens voor een analyse.'))}
      <h2 class="hcaption">Uitgebreide analyse</h2>
      ${coach && coach.busy ? html`<p class="hbusy" role="status" data-reload="6">De analyse wordt geschreven. Dat duurt één tot twee minuten; deze pagina ververst vanzelf.</p>` : ''}
      ${coach && coach.error && !coach.busy ? html`<p class="error">${coach.error}</p>` : ''}
      ${coach && coach.text ? html`<div class="hprose">${raw(proseHtml(coach.text))}</div>
        <p class="muted small">Geschreven door een taalmodel op ${dateLong(coach.at)}, op basis van je cijfers tot die dag.</p>` : ''}
      ${coach && coach.configured && !coach.busy ? html`<form method="post" action="/gezondheid/analyse" class="hask">
          <input type="hidden" name="csrf" value="${csrf}">
          <button${coach.text ? '' : raw(' class="primary"')}>${coach.text ? 'Opnieuw laten schrijven' : 'Analyse laten schrijven'}</button>
          <p class="muted small">Je cijfers en je profiel gaan hiervoor naar Anthropic, zonder je naam. Elke analyse kost ongeveer 10 tot 25 cent.</p>
        </form>` : ''}
      ${coach && !coach.configured && !coach.text ? html`<p class="muted small">Nog niet ingesteld: hiervoor moet een sleutel van Anthropic op de server staan.</p>` : ''}
      ${written || findings.length ? html`<p class="muted small">Dit is een overzicht van je cijfers, geen medisch advies.</p>` : ''}
    </section>`;
  const daynav = html`<div class="daynav"><a class="button small" href="/gezondheid?dag=${prev}" aria-label="Vorige dag">‹</a><form class="dayjump" action="/gezondheid" data-autosave><label><h2>${title}</h2><input type="date" name="dag" value="${day}" max="${today}" ${first ? html`min="${first}"` : ''} aria-label="Kies een dag"></label></form>${next ? html`<a class="button small" href="${next === today ? '/gezondheid' : `/gezondheid?dag=${next}`}" aria-label="Volgende dag">›</a>` : html`<span></span>`}</div>`;
  return layout({
    title: 'Gezondheid', active: 'gezondheid', wide: true, body: html`
    <h1 class="sr-mobile hhead">Gezondheid</h1>
    ${last || first ? '' : html`<p class="empty">Nog geen gegevens van je watch. Open de Sports HUB-app op je watch met je telefoon in de buurt: de telefoon haalt dan alles op wat de watch nog bewaart (stappen, hartslag en slaap) en zet het hier.</p>`}
    <div class="hstats" data-hstats>
      <div class="panetabs" role="tablist" aria-label="Periode">${periods.map((p, i) => html`<button type="button" role="tab" id="hp-${p.key}" data-period="${p.key}" aria-controls="hs-${p.key}" aria-selected="${i ? 'false' : 'true'}"${i ? raw(' tabindex="-1"') : ''}>${p.label}</button>`)}<button type="button" role="tab" id="hp-analyse" data-period="analyse" aria-controls="hs-analyse" aria-selected="false" tabindex="-1">Analyse</button></div>
      ${analysis}
      ${periods.map((p, i) => html`<section class="hperiod" id="hs-${p.key}" role="tabpanel" aria-labelledby="hp-${p.key}" data-period="${p.key}"${i ? raw(' hidden') : ''}>
        ${p.key === 'dag' ? daynav : html`<h2 class="hcaption">${p.caption}</h2>`}
        <div class="tiles" role="group" aria-label="Wat wil je zien?">${p.tiles.map((t, j) => html`<button type="button" class="tile" data-metric="${t.key}" aria-pressed="${j ? 'false' : 'true'}"><b>${t.value}</b><span>${t.label}</span></button>`)}</div>
        ${p.tiles.map((t, j) => html`<div class="hpanel" data-metric="${t.key}"${j ? raw(' hidden') : ''}>${raw(charts[p.key][t.key] || none(t.empty))}${t.sub ? html`<p class="hsub">${t.sub}</p>` : ''}</div>`)}
        ${factList(p.facts)}
      </section>`)}
    </div>
    ${last || first ? html`<p class="muted small hfoot">${last ? html`Laatst opgehaald van de watch: ${dateLong(last)}.` : ''}${first ? html` Gegevens vanaf ${dayName(first, { day: 'numeric', month: 'long', year: 'numeric' })}.` : ''}</p>` : ''}` });
}

const PKEYS = ['week', 'maand', 'jaar'];
// The name as the page title, changed right there (as in the planner's save box): tap, type,
// Enter or tap elsewhere saves it.
const PENCIL = '<svg class="pencil" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>';
const titleEdit = (action, name, csrf, what) => html`<form method="post" action="${action}" class="titleedit" data-autosave>
  <input type="hidden" name="csrf" value="${csrf}">
  <h1><label class="routename" title="Tik om de naam aan te passen"><input name="name" value="${name}" maxlength="120" required aria-label="Naam van ${what} (tik om aan te passen)" enterkeyhint="done" autocomplete="off">${raw(PENCIL)}</label></h1>
</form>`;

// Sport as a small picture: in a chip, and in place of the little map for a ride without GPS.
const SPORT_ICONS = {
  cycling: '<circle cx="5.5" cy="16.5" r="3.6"/><circle cx="18.5" cy="16.5" r="3.6"/><path d="M5.5 16.5 9.5 8.5h5.5l3.5 8M9.5 8.5l3.5 8H5.5M13.5 5.5H16"/>',
  running: '<circle cx="15.5" cy="4.3" r="1.9"/><path d="m14.5 8-4.2 1.3-2 3.2M14.5 8 13 13.6l3.4 2.6-.6 5M12.6 14 10 17.3l-4.6.5M14.8 9.6l2 2.6 3.2.4"/>',
  walking: '<circle cx="12.5" cy="4.3" r="1.9"/><path d="M12.5 8.2 11 14l3 2.8 1 4.4M11 14l-2.6 7.2M11.6 9.4 8.5 12.2M13 9.6l3.4 3"/>',
};
const ico = (paths, size = 16) => raw(`<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`);
const sportIcon = (sport, size) => ico(SPORT_ICONS[sport] || SPORT_ICONS.cycling, size);

// The rides with a little map and the numbers that matter: distance, time, speed (pace on foot),
// climbing and heart rate.
function activityRows(list, pickable = false) {
  if (!list.length) return html`<p class="empty">Nog geen activiteiten. Ze verschijnen hier zodra je telefoon gekoppeld is (<a href="/koppel">koppelen</a>) of als je een GPX importeert.</p>`;
  const stat = (value, label) => html`<span><b>${value}</b><small>${label}</small></span>`;
  return html`<ul class="list routelist actlist">${list.map((a) => html`<li>${pickable ? html`<label class="pick"><input type="checkbox" name="ids" value="${a.id}"><span class="sr">${a.name || sportLabel(a.sport)} kiezen</span></label>` : ''}<a href="/activiteiten/${a.id}">
    <span class="rpic">${a.thumb ? raw(a.thumb) : sportIcon(a.sport, 30)}</span>
    <span class="main"><b>${a.name || sportLabel(a.sport)}</b><span class="kinds"><span class="kind" title="${sportLabel(a.sport)}">${sportIcon(a.sport, 20)}<span class="sr">${sportLabel(a.sport)}</span></span><span class="muted small">${dateLong(a.started_at)}</span></span></span>
    <span class="astats">${stat(km(a.distance_m).replace(' km', ''), 'km')}${stat(duration(a.duration_s), 'tijd')}
      ${a.avg_speed_ms > 0 ? (a.sport === 'cycling' ? stat(speed(a.avg_speed_ms).replace(' km/u', ''), 'km/u') : stat(pace(a.avg_speed_ms).replace(' /km', ''), 'min/km')) : ''}
      ${a.ascent_m >= 1 ? stat(`↑ ${Math.round(a.ascent_m)}`, 'm') : ''}${a.avg_hr ? stat(`♥ ${a.avg_hr}`, 'gem.') : ''}</span>
  </a></li>`)}</ul>`;
}

function activityList(list, pickable = false) {
  if (!list.length) return html`<p class="empty">Nog geen activiteiten. Ze verschijnen hier zodra je telefoon gekoppeld is (<a href="/koppel">koppelen</a>) of als je een GPX importeert.</p>`;
  return html`<ul class="list">${list.map((a) => html`<li>${pickable ? html`<label class="pick"><input type="checkbox" name="ids" value="${a.id}"><span class="sr">${a.name || sportLabel(a.sport)} kiezen</span></label>` : ''}<a href="/activiteiten/${a.id}">
    <span class="main"><b>${a.name || sportLabel(a.sport)}</b><span class="muted small">${sportLabel(a.sport)} · ${dateLong(a.started_at)}</span></span>
    <span class="nums"><b>${km(a.distance_m)}</b><span class="muted small">${duration(a.duration_s)}${a.avg_hr ? ` · ♥ ${a.avg_hr}` : ''}</span></span>
  </a></li>`)}</ul>`;
}

const PERIOD_LABELS = { week: 'Week', maand: 'Maand', jaar: 'Jaar', alles: 'Alles' };
const MONTH_NAMES = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

// Overzicht and Activiteiten in one: the period and the sport are chosen at the top; on wide
// screens the numbers and the chart for that choice on the left, its activities on the right.
export function activitiesPage({ list, sport, periode, on, span, tot, before, chart, page = 1, pages = 1, any, today, csrf }) {
  const at = (o = {}) => {
    const p = { periode, sport, op: on, pagina: null, ...o };
    const qs = new URLSearchParams();
    if (p.periode) qs.set('periode', p.periode);
    if (p.sport) qs.set('sport', p.sport);
    if (p.op && p.periode !== 'alles') qs.set('op', p.op);
    if (p.pagina > 1) qs.set('pagina', p.pagina);
    return `/activiteiten${qs.size ? `?${qs}` : ''}`;
  };
  const what = periode === 'alles' ? 'Alles'
    : periode === 'jaar' ? span.a.slice(0, 4)
    : periode === 'maand' ? `${MONTH_NAMES[Number(span.a.slice(5, 7)) - 1]} ${span.a.slice(0, 4)}`
    : `Week van ${dateShort(span.a)}`;
  const unitWord = { week: 'week', maand: 'maand', jaar: 'jaar' }[periode];
  const theUnit = periode === 'jaar' ? 'het jaar' : `de ${unitWord}`;
  // One line of insight: more or less than the period before, and the longest one.
  const diff = before && (tot.count || before.count) ? Math.round((tot.distance - before.distance) / 1000) : null;
  const insight = [
    diff === null ? '' : diff === 0 ? `Evenveel als ${theUnit} ervoor` : `${Math.abs(diff)} km ${diff > 0 ? 'meer' : 'minder'} dan ${theUnit} ervoor`,
    tot.longest > 0 ? `langste ${km(tot.longest)}` : '',
  ].filter(Boolean).join(' · ');
  const pager = pages > 1 ? html`<nav class="pager" aria-label="Pagina's">
      ${page > 1 ? html`<a class="button small" href="${at({ pagina: page - 1 })}" rel="prev" aria-label="Nieuwere activiteiten">‹</a>` : html`<span class="button small off" aria-hidden="true">‹</span>`}
      <span class="small"><b>${page}</b> / ${pages}</span>
      ${page < pages ? html`<a class="button small" href="${at({ pagina: page + 1 })}" rel="next" aria-label="Oudere activiteiten">›</a>` : html`<span class="button small off" aria-hidden="true">›</span>`}
    </nav>` : '';
  const ptab = (key) => html`<a href="${at({ periode: key, op: null })}" class="${periode === key ? 'on' : ''}"${periode === key ? raw(' aria-current="true"') : ''}>${PERIOD_LABELS[key]}</a>`;
  const stab = (key, label) => html`<a href="${at({ sport: key })}" class="${(sport || '') === key ? 'on' : ''}" title="${label}"${(sport || '') === key ? raw(' aria-current="true"') : ''}>${key ? html`${sportIcon(key, 22)}<span class="sr">${label}</span>` : label}</a>`;
  const count = html`<span class="muted small actcount">${nf0.format(tot.count)} ${tot.count === 1 ? 'activiteit' : 'activiteiten'}</span>`;
  return layout({
    title: 'Activiteiten', active: 'ritten', wide: true, body: html`
    <div class="actpage${any ? ' abovefold' : ''}">
    <div class="acthead">
      <h1 class="sr-mobile">Activiteiten</h1>
      <nav class="tabs" aria-label="Periode">${ptab('week')}${ptab('maand')}${ptab('jaar')}${ptab('alles')}</nav>
      <nav class="tabs sporttabs" aria-label="Sport">${stab('', 'Alles')}${stab('cycling', 'Fietsen')}${stab('running', 'Lopen')}${stab('walking', 'Wandelen')}</nav>
    </div>
    ${any ? html`<div class="actgrid">
    <section class="actside" aria-label="Cijfers">
      <div class="actwhen">
        ${periode === 'alles' ? '' : html`<a class="button small" href="${at({ op: span.prev })}" rel="prev" aria-label="Vorige ${unitWord}">‹</a>`}
        <h2>${what}${sport ? html` <span class="muted">· ${sportLabel(sport).toLowerCase()}</span>` : ''}</h2>
        ${periode === 'alles' ? '' : span.next ? html`<a class="button small" href="${at({ op: span.next })}" rel="next" aria-label="Volgende ${unitWord}">›</a>` : html`<span class="button small off" aria-hidden="true">›</span>`}
      </div>
      <div class="stats grid2">${stat(tot.distance >= 1e6 ? `${nf0.format(Math.round(tot.distance / 1000))} km` : km(tot.distance), 'afstand')}${stat(duration(tot.duration), 'tijd')}${stat(nf0.format(tot.count), tot.count === 1 ? 'activiteit' : 'activiteiten')}${stat(`${nf0.format(Math.round(tot.ascent))} m`, 'stijgen')}</div>
      ${insight ? html`<p class="muted small actinsight">${insight}</p>` : ''}
      ${chart ? html`<div class="actchart">${raw(chart)}</div>` : ''}
      ${todayLine(today)}
    </section>
    <section class="actmain" aria-label="Activiteiten">
    ${list.length > 1 ? html`<form method="post" action="/activiteiten/selectie" class="rideselect" id="rideselect" data-one="activiteit" data-many="activiteiten">
      <input type="hidden" name="csrf" value="${csrf}">
      <input type="hidden" name="sport" value="${sport || ''}">
      <div class="selhead">${count}${pager}<button type="button" class="small" id="selstart" aria-pressed="false">Selecteren</button></div>
      ${activityRows(list, true)}
      <div class="selbar" id="selbar" hidden>
        <span id="selcount" aria-live="polite">Niets gekozen</span>
        <button type="submit" name="do" value="merge" class="primary" id="selmerge" disabled>Samenvoegen</button>
        <button type="submit" name="do" value="delete" class="danger" id="seldelete" disabled>Verwijderen</button>
        <button type="button" id="seldone">Klaar</button>
      </div>
    </form>` : list.length ? activityRows(list) : html`<p class="empty">Geen activiteiten in deze keuze.</p>`}
    </section>
    </div>` : activityRows([])}
    </div>
    <div class="centerpage">${gpxDrop({ action: '/activiteiten/import', csrf, ask: true })}</div>
    ${planBar()}` });
}

export function activityPage({ a, charts, zones, maxHr, geo, csrf }) {
  const zoneTotal = zones.reduce((x, y) => x + y, 0);
  const zoneBody = zoneTotal > 0 ? html`<div class="zones"><p class="muted small">Max. ${maxHr} — <a href="/instellingen#hartslag">aanpassen</a></p>
      ${zones.map((s, i) => html`<div class="zone z${i + 1}"><span>Z${i + 1}</span><i style="width:${((s / zoneTotal) * 100).toFixed(1)}%"></i><b>${duration(s)}</b></div>`)}
    </div>` : '';
  // One screen: wide screens put the map on the left and the numbers on the right; the charts
  // and zones are tabs, one at a time.
  return layout({
    title: a.name || sportLabel(a.sport), active: 'ritten', wide: true, body: html`
    <div class="split">
    <div class="split-head">
    <p class="crumb"><a href="/activiteiten">‹ Activiteiten</a></p>
    ${titleEdit(`/activiteiten/${a.id}/naam`, a.name || sportLabel(a.sport), csrf, 'de activiteit')}
    <form method="post" action="/activiteiten/${a.id}/naam" class="metaline muted" data-autosave>
      <input type="hidden" name="csrf" value="${csrf}">
      <select name="sport" aria-label="Sport van deze activiteit">${Object.entries(SPORTS).map(([k, v]) => html`<option value="${k}" ${k === a.sport ? raw('selected') : ''}>${v}</option>`)}</select>
      <span>· ${dateLong(a.started_at)}${a.interrupted ? ' · onderbroken opname' : ''}</span>
    </form>
    </div>
    <div class="split-map"><div id="map" class="map" data-geo="${JSON.stringify(geo)}"></div></div>
    <div class="split-info">
    <div class="stats big grid3">
      ${stat(km(a.distance_m), 'afstand')}
      ${stat(duration(a.duration_s), 'in beweging')}
      ${stat(tempo(a.sport, a.avg_speed_ms), a.sport === 'cycling' ? 'gemiddeld' : 'gem. tempo')}
      ${a.avg_hr ? stat(`${a.avg_hr}`, 'gem. hartslag') : ''}
      ${a.max_hr ? stat(`${a.max_hr}`, 'max. hartslag') : ''}
      ${stat(`${Math.round(a.ascent_m)} m`, 'stijgen')}
    </div>
    ${panes('grafiek', [...charts.map((ch) => ({ key: ch.label.toLowerCase(), label: ch.label, body: ch.svg })), { key: 'zones', label: 'Zones', body: zoneBody }])}
    <div class="actions row">
      <a class="button small" href="/activiteiten/${a.id}.gpx">GPX downloaden</a>
      <form method="post" action="/activiteiten/${a.id}/verwijderen" data-confirm="Deze activiteit definitief verwijderen?">
        <input type="hidden" name="csrf" value="${csrf}">
        <button class="danger small">Verwijderen</button>
      </form>
    </div>
    </div>
    </div>
    <script src="/static/leaflet/leaflet.js"></script><link rel="stylesheet" href="/static/leaflet/leaflet.css"><script src="/static/arrows.js"></script><script src="/static/map.js"></script>` });
}

// What kind of route, as a small picture in the list: a round trip, somewhere else, a target;
// plus a junction sign for a route over the cycling or walking junctions.
const TRIP_ICONS = {
  loop: ['Rondrit', '<path d="M19 12a7 7 0 1 1-2.05-4.95" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M19.5 3.5v5h-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'],
  to: ['Van A naar B', '<path d="M5 21V3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M6 4h13l-3 4.5 3 4.5H6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'],
  target: ['Kompasroute', '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="m15.5 8.5-2 5-5 2 2-5z" fill="currentColor"/>'],
};
const routeIcon = (r) => {
  const [label, path] = TRIP_ICONS[r.trip] || TRIP_ICONS.to;
  const nodes = r.net ? (r.net === 'rwn' ? 'wandelknooppunten' : 'fietsknooppunten') : '';
  return html`<span class="rkind" title="${label}${nodes ? ` over ${nodes}` : ''}"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${raw(path)}</svg>${nodes ? html`<b class="rnet">${r.net === 'rwn' ? 'W' : 'F'}</b>` : ''}<span class="sr">${label}${nodes ? ` over ${nodes}` : ''}</span></span>`;
};

// What kind of route it is, as labels with a picture: round trip, A to B or compass, and a
// coloured one for a route over the cycling or walking junctions.
const JUNCTION_ICON = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5V8M3.5 19.5l5.3-4.6M20.5 19.5l-5.3-4.6"/>';
// The pictures only; the words are there for a screen reader and on hover.
const KINDS = {
  loop: { label: 'Rondrit', icon: () => raw(`<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${TRIP_ICONS.loop[1]}</svg>`) },
  to: { label: 'Van A naar B', icon: () => raw(`<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${TRIP_ICONS.to[1]}</svg>`) },
  target: { label: 'Kompasroute', cls: ' compass', icon: () => raw(`<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${TRIP_ICONS.target[1]}</svg>`) },
  rcn: { label: 'Fietsknooppunten', cls: ' net', icon: () => html`${ico(JUNCTION_ICON, 20)}${sportIcon('cycling', 20)}` },
  rwn: { label: 'Wandelknooppunten', cls: ' net', icon: () => html`${ico(JUNCTION_ICON, 20)}${sportIcon('walking', 20)}` },
};
const routeKindKeys = (r) => [KINDS[r.trip] ? r.trip : 'to', ...(KINDS[r.net] ? [r.net] : [])];
const kindChip = (k) => html`<span class="kind${KINDS[k].cls || ''}" title="${KINDS[k].label}">${KINDS[k].icon()}<span class="sr">${KINDS[k].label}</span></span>`;
const routeWhen = (r) => [Number(r.nstops) ? `${r.nstops} ${Number(r.nstops) === 1 ? 'tussenstop' : 'tussenstops'}` : '', dateShort(r.created_at)].filter(Boolean).join(' · ');
// Filters above the list: one button per kind of route that is in the list (app.js).
const routeFilters = (list) => {
  const have = ['rcn', 'rwn', 'loop', 'to', 'target'].filter((k) => list.some((r) => routeKindKeys(r).includes(k)));
  if (have.length < 2) return '';
  return html`<div class="kindfilter" role="group" aria-label="Filter op soort route" data-kindfilter>
    <button type="button" class="small" data-kind="" aria-pressed="true">Alles</button>
    ${have.map((k) => html`<button type="button" class="small kind${KINDS[k].cls || ''}" data-kind="${k}" aria-pressed="false" aria-label="${KINDS[k].label}" title="${KINDS[k].label}">${KINDS[k].icon()}</button>`)}
  </div>`;
};

export function routesPage({ list, csrf, error }) {
  const inApp = !!(requestCtx.getStore() || {}).app;
  return layout({
    title: 'Routes', active: 'routes', wide: true, body: html`
    <div class="centerpage"><div class="${list.length ? 'abovefold' : ''}">
    <div class="pagehead sr-mobile"><h1>Routes</h1></div>
    ${error ? html`<p class="alarm">${error}</p>` : ''}
    ${list.length > 1 ? html`<form method="post" action="/routes/selectie" class="rideselect" id="routeselect" data-one="route" data-many="routes">
      <input type="hidden" name="csrf" value="${csrf}">
      <div class="selhead">${routeFilters(list)}<span class="muted small" id="routecount" data-total="${list.length}" role="status">${list.length} routes</span><button type="button" class="small" id="selstart" aria-pressed="false">Selecteren</button></div>` : ''}
    ${list.length ? html`<ul class="list routelist">${list.map((r) => html`<li data-kinds="${routeKindKeys(r).join(' ')}">${list.length > 1 ? html`<label class="pick"><input type="checkbox" name="ids" value="${r.id}"><span class="sr">${r.name} kiezen</span></label>` : ''}<a href="/routes/${r.id}">
      <span class="rpic">${r.thumb ? raw(r.thumb) : routeIcon(r)}</span>
      <span class="main"><b>${r.name}</b><span class="kinds">${routeKindKeys(r).map(kindChip)}<span class="muted small">${routeWhen(r)}</span></span></span>
      <span class="nums">${r.trip === 'target' ? html`<b>kompas</b>` : html`<b>${km(r.distance_m)}</b><span class="muted small">↑ ${Math.round(r.ascent_m)} m</span>`}</span>
    </a>
    ${inApp ? html`<div class="rquick"><a class="button small primary" href="gvsports://follow?id=${r.id}&amp;start=1">Naar de watch</a></div>` : ''}
    </li>`)}</ul>` : ''}
    ${list.length > 1 ? html`<div class="selbar" id="selbar" hidden>
        <span id="selcount" aria-live="polite">Niets gekozen</span>
        <button type="submit" name="do" value="delete" class="danger" id="seldelete" disabled>Verwijderen</button>
        <button type="button" id="seldone">Klaar</button>
      </div>
    </form>` : ''}
    ${list.length ? '' : html`<p class="empty">Nog geen routes. Plan er een; open ze daarna in de app en tik op <b>Start op de watch</b>.</p>`}
    </div>
    ${gpxDrop({ action: '/routes/import', csrf })}
    </div>
    ${planBar()}` });
}

export function routePage({ r, chart, geo, csrf, nodes = [], net = null, ready = false, flipped = false, then = '' }) {
  const inApp = !!(requestCtx.getStore() || {}).app;
  // Just saved from the planner as a GPX file or for the watch: do that right away.
  const go = then === 'gpx' ? `/routes/${r.id}.gpx` : then === 'watch' && inApp ? `gvsports://follow?id=${r.id}&start=1` : '';
  // The junctions in riding order, with the stops where you pass them: 12 › 34 › [café] › 56.
  const seq = [...nodes.map((n) => ({ ref: n.ref, at: Number(n.at) || 0 })),
    ...(nodes.length ? (r.stops || []) : []).map((s) => ({ stop: s, at: Number(s.at) || 0 }))]
    .sort((a, b) => a.at - b.at || (a.ref ? -1 : 1));
  const nodeBody = nodes.length ? html`<p class="noderow"><span class="muted small">${net === 'rwn' ? 'Wandelknooppunten' : 'Fietsknooppunten'}${seq.length > nodes.length ? ' en tussenstops, in de volgorde waarin je ze passeert' : ''}</span>
      ${seq.map((it, i) => html`${i ? html`<span class="muted" aria-hidden="true">›</span>` : ''}${it.ref
        ? html`<b class="node">${it.ref}</b>`
        : html`<span class="nodestop">${raw(POI_ICONS[it.stop.kind] || POI_ICONS.own || '')}<span><span class="sr">Tussenstop: </span>${it.stop.name || STOP_KINDS[it.stop.kind] || 'Tussenstop'} <span class="muted">${km(it.stop.at)}</span></span></span>`}`)}</p>` : '';
  const stopBody = (r.stops || []).length ? html`<ol class="stoplist" aria-label="Tussenstops">
      ${r.stops.map((s) => html`<li><span class="stopkind">${STOP_KINDS[s.kind] || 'Stop'}</span> <b>${s.name}</b> <span class="muted">${km(s.at)}</span></li>`)}</ol>` : '';
  // One screen, like the ride page: map left on wide screens, the junctions, stops and
  // elevation as tabs, the actions in one row of small buttons.
  return layout({
    title: r.name, active: 'routes', wide: true, body: html`
    ${go ? html`<meta http-equiv="refresh" content="0;url=${go}"><p class="notice" role="status">Bewaard. ${then === 'gpx' ? 'Je GPX-bestand wordt gedownload.' : 'Op weg naar je watch.'}</p>` : ''}
    <div class="split">
    <div class="split-head">
    <p class="crumb"><a href="/routes">‹ Routes</a></p>
    ${titleEdit(`/routes/${r.id}/naam`, r.name, csrf, 'de route')}
    ${flipped ? html`<p class="notice" role="status">Omgedraaid: je rijdt deze route nu in de andere richting. De pijlen op de kaart tonen de richting.</p>` : ''}
    ${ready ? html`<p class="notice" role="status">Staat klaar op je telefoon. Op de watch: kies je sport en druk SELECT, deze route staat bovenaan.</p>` : ''}
    </div>
    <div class="split-map"><div id="map" class="map" data-geo="${JSON.stringify(geo)}" data-route="1" data-stops="${JSON.stringify((r.stops || []).filter((st) => Number.isFinite(st.lat) && Number.isFinite(st.lon)).map((st) => [st.lat, st.lon, st.name || STOP_KINDS[st.kind] || 'Tussenstop']))}"></div></div>
    <div class="split-info">
    ${r.points.length === 1
      ? html`<p class="muted">Doel zonder route: op de watch wijst het kompas ernaartoe en zie je de afstand in vogelvlucht.</p>`
      : html`<div class="stats big">${stat(km(r.distance_m), 'afstand')}${stat(`${Math.round(r.ascent_m)} m`, 'stijgen')}${nodes.length ? stat(nodes.length, 'knooppunten') : ''}${(r.stops || []).length ? stat(r.stops.length, r.stops.length === 1 ? 'tussenstop' : 'tussenstops') : ''}</div>`}
    ${panes('route', [
      { key: 'knooppunten', label: 'Knooppunten', body: nodeBody },
      { key: 'stops', label: 'Tussenstops', body: stopBody },
      { key: 'hoogte', label: 'Hoogte', body: chart },
    ])}
    <div class="actions row">
      ${r.points.length > 1 ? html`<form method="post" action="/routes/${r.id}/omdraaien">
        <input type="hidden" name="csrf" value="${csrf}">
        <button class="small">${raw(ICONS.swap)} Omdraaien</button>
      </form>` : ''}
      ${r.points.length > 1 ? html`<a class="button small" href="/plannen?route=${r.id}">Aanpassen</a>` : ''}
      ${nodes.length >= 2 || (r.stops || []).length ? html`<a class="button small" href="/routes/${r.id}/strip${net ? `?net=${net}` : ''}">${nodes.length >= 2 ? 'Knooppuntenstrip' : 'Routelijst'} / pdf</a>` : ''}
      ${r.points.length > 1 ? html`<a class="button small" href="/routes/${r.id}.gpx">GPX</a>` : ''}
      <form method="post" action="/routes/${r.id}/verwijderen" data-confirm="Deze route verwijderen?">
        <input type="hidden" name="csrf" value="${csrf}">
        <button class="danger small">Verwijderen</button>
      </form>
    </div>
    ${inApp ? '' : html`<p class="muted small">Op de watch volgen: open deze route in de Sports HUB-app en tik op <b>Start op de watch</b>.</p>`}
    </div>
    </div>
    ${inApp ? html`<div class="actionbar"><a class="button primary" href="gvsports://follow?id=${r.id}&amp;start=1">Start op de watch</a></div>` : ''}
    <script src="/static/leaflet/leaflet.js"></script><link rel="stylesheet" href="/static/leaflet/leaflet.css"><script src="/static/arrows.js"></script><script src="/static/map.js"></script>` });
}

/** Kilometres with one decimal and a comma, for the strip: 2,4 */
const km1 = (m) => (Math.round(m / 100) / 10).toFixed(1).replace('.', ',');

/**
 * The route as a junction strip on paper: a narrow strip to cut out for the handlebar (the
 * numbers in a row with the km in between), and the full list with stops and running km.
 * Black on white whatever the theme, A4, no map. items: see itinerary() in stops.js.
 */
export function stripPage({ r, net, items, print = false }) {
  const netName = net === 'rwn' ? 'Wandelknooppunten' : net === 'rcn' ? 'Fietsknooppunten' : '';
  const refs = items.filter((it) => it.ref || it.type === 'node');
  const nodeCount = items.filter((it) => it.type === 'node').length + items.filter((it) => (it.type === 'start' || it.type === 'end') && it.ref).length;
  const stops = items.filter((it) => it.type === 'stop');
  const label = (it) => it.type === 'start' ? 'Start' : it.type === 'end' ? (it.loop ? 'Terug aan de start' : 'Einde') : it.type === 'stop' ? it.name : '';
  const today = new Date().toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric' });
  // The handlebar strip: only what has a number, plus the stops by name, with the km between.
  const bar = items.filter((it) => it.ref || it.type === 'stop');
  return html`<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Knooppuntenstrip · ${r.name}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #000; font: 15px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 900px; margin: 0 auto; padding: 16px; }
  .tools { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 16px; }
  .tools a, .tools button { font: inherit; font-weight: 700; color: #000; background: #fff; border: 2px solid #000; border-radius: 6px; padding: 10px 16px; text-decoration: none; cursor: pointer; box-shadow: 4px 4px 0 #000; }
  .tools button { background: #aaff00; }
  .tools button:active, .tools a:active { transform: translate(4px, 4px); box-shadow: none; }
  h1 { font-size: 24px; margin: 0 0 2px; }
  .meta { margin: 0 0 14px; font-weight: 600; }
  .bar { border: 2px dashed #000; padding: 10px 12px; margin: 0 0 6px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 2px; }
  .bar .n { display: inline-grid; place-items: center; min-width: 34px; height: 34px; padding: 0 4px; border: 2.5px solid #000; border-radius: 17px; font-weight: 800; font-size: 17px; }
  .bar .s { font-weight: 700; font-size: 12px; border: 2px solid #000; border-radius: 4px; padding: 2px 5px; max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar .d { font-size: 11px; padding: 0 3px; white-space: nowrap; }
  .cut { font-size: 11px; margin: 0 0 18px; }
  ol { list-style: none; margin: 0; padding: 0; columns: 2 260px; column-gap: 28px; }
  li { break-inside: avoid; display: grid; grid-template-columns: 44px 1fr auto; align-items: center; gap: 0 10px; }
  li .mark { display: grid; place-items: center; width: 40px; height: 40px; border: 2.5px solid #000; border-radius: 50%; font-weight: 800; font-size: 18px; }
  li.stop .mark { border-radius: 6px; font-size: 13px; }
  li.start .mark, li.end .mark { background: #000; color: #fff; font-size: 13px; }
  li .what { font-weight: 700; }
  li .what small { display: block; font-weight: 400; }
  li .tot { font-variant-numeric: tabular-nums; font-size: 13px; }
  li.gap { grid-template-columns: 44px 1fr; min-height: 26px; }
  li.gap .line { justify-self: center; width: 0; height: 100%; min-height: 26px; border-left: 2.5px solid #000; }
  li.gap .dist { font-size: 13px; font-weight: 600; }
  footer { margin-top: 20px; font-size: 12px; }
  .warn { border: 2px solid #000; padding: 8px 10px; font-weight: 600; }
  @media print {
    @page { size: A4; margin: 12mm; }
    main { padding: 0; max-width: none; }
    .tools { display: none; }
    ol { columns: 3; }
  }
</style></head><body><main>
  <div class="tools"><a href="/routes/${r.id}">‹ Terug naar de route</a><button type="button" onclick="window.print()">Afdrukken of als PDF bewaren</button></div>
  <h1>${r.name}</h1>
  <p class="meta">${[netName, `${km1(r.distance_m)} km`, nodeCount ? `${nodeCount} knooppunten` : '', stops.length ? `${stops.length} ${stops.length === 1 ? 'tussenstop' : 'tussenstops'}` : ''].filter(Boolean).join(' · ')}</p>
  ${refs.length < 2 ? html`<p class="warn">Deze route loopt niet over knooppunten: de lijst toont alleen de start, de tussenstops en het einde.</p>` : ''}
  ${bar.length > 1 ? html`<div class="bar" aria-label="Stuurstrip">${bar.map((it, i) => html`${i ? html`<span class="d">${km1(it.at - bar[i - 1].at)}</span>` : ''}${it.type === 'stop' ? html`<span class="s">${it.name}</span>` : html`<span class="n">${it.ref}</span>`}`)}</div>
  <p class="cut">✂ Stuurstrip: knip uit en kleef op je stuur. Tussen de nummers: kilometers.</p>` : ''}
  <ol aria-label="Route in volgorde">
    ${items.map((it, i) => html`${i ? html`<li class="gap" aria-hidden="true"><span class="line"></span><span class="dist">${km1(it.at - items[i - 1].at)} km</span></li>` : ''}
    <li class="${it.type}"><span class="mark">${it.type === 'stop' ? 'Stop' : it.ref || (it.type === 'start' ? 'Start' : 'Einde')}</span>
      <span class="what">${it.type === 'node' ? html`Knooppunt ${it.ref}` : label(it)}${it.type === 'stop' ? html`<small>${STOP_KINDS[it.kind] || 'Tussenstop'}</small>` : (it.type === 'start' || it.type === 'end') && it.ref ? html`<small>Knooppunt ${it.ref}</small>` : ''}</span>
      <span class="tot">km ${km1(it.at)}</span></li>`)}
  </ol>
  <footer>Good Vibes Sports HUB · sport.zegmaarmanu.be · ${today}. Knooppunten: OpenStreetMap. Volg altijd de bordjes ter plaatse.</footer>
</main>${print ? raw('<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 300); });</script>') : ''}</body></html>`;
}

export function planPage({ configured, sports, surfaces, networks, csrf, home, edit = null }) {
  // A row of large tap targets instead of a dropdown: one choice, always visible.
  const seg = (name, label, options, checked) => html`<fieldset class="seg" id="${name}Field"><legend>${label}</legend>
    <div>${Object.entries(options).map(([k, v]) => html`<label><input type="radio" name="${name}" value="${k}"${k === checked ? ' checked' : ''}><span>${String(v).replace('knooppunten', '\u00ADknooppunten')}</span></label>`)}</div></fieldset>`;
  const tripOpt = (value, title, on) => html`<label><input type="radio" name="trip" value="${value}"${on ? ' checked' : ''}><span>${title}</span></label>`;
  return layout({
    title: 'Route plannen', active: 'routes', planning: true, body: html`
    <p class="crumb plan-crumb"><a href="/routes">‹ Routes</a></p>
    <h1 class="plan-title">Route plannen</h1>
    <div id="planner" class="planner wz${home ? ' hashome' : ''}" data-csrf="${csrf}" data-configured="${configured ? '1' : ''}" data-home="${home ? JSON.stringify({ name: home.name, lat: home.lat, lon: home.lon }) : ''}" data-edit="${edit ? JSON.stringify(edit) : ''}">
      <div class="plan-map">
        <div id="planmap" class="map" role="application" aria-label="Kaart: tik om punten of knooppunten te kiezen"></div>
        <!-- Over the top of the map: map or list, over the whole width; the next hint under it. -->
        <div class="maptop">
          <div class="viewswitch" role="group" aria-label="Weergave">
            <button type="button" class="small" id="vwmap" aria-pressed="true">${raw(MAP_ICON)}Kaart</button>
            <button type="button" class="small" id="vwlist" aria-pressed="false" aria-controls="routelist">${raw(LIST_ICON.replace('width="24" height="24"', 'width="20" height="20" class="ico"'))}Lijst</button>
          </div>
          <p class="maphint" id="planhint" aria-live="polite"></p>
        </div>
        <!-- Map layers (cafés, coffee, food) and your own stops: bottom right, under the thumb. -->
        <div class="maplayers">
          <div class="layerpanel" id="layerpanel" hidden role="group" aria-label="Plekken op de kaart">
            ${Object.entries(STOP_KINDS).filter(([k]) => k !== 'own').map(([k, v]) => html`<button type="button" class="small" data-layer="${k}" aria-pressed="false">${raw(POI_ICONS[k])}<span>${v}</span></button>`)}
            <button type="button" class="small" id="ownstop" hidden>${raw(POI_ICONS.own)}<span>Eigen stop</span></button>
            <button type="button" class="small" data-net="rcn" aria-pressed="false">${raw(NET_ICON)}<span>Fietsknooppunten</span></button>
            <button type="button" class="small" data-net="rwn" aria-pressed="false">${raw(NET_ICON)}<span>Wandelknooppunten</span></button>
          </div>
          <button type="button" class="small icon" id="bigmapbtn" aria-pressed="false" aria-label="Kaart groot" title="Kaart groot">${raw(BIG_ICON)}</button>
          <button type="button" class="small icon" id="layerbtn" aria-expanded="false" aria-controls="layerpanel" aria-label="Plekken op de kaart" title="Plekken op de kaart">${raw(ICONS.layers)}</button>
        </div>
        <!-- A tapped place: what it is, and make it a stop. -->
        <div class="poicard" id="poicard" hidden role="dialog" aria-label="Plek">
          <div class="poihead"><span class="poikind" id="poikind"></span><button type="button" class="linkbtn" id="poiclose" aria-label="Sluiten">✕</button></div>
          <label class="poinamewrap" title="Tik om de naam aan te passen"><input id="poiname" class="poiname" maxlength="60" aria-label="Naam van de stop (tik om aan te passen)" enterkeyhint="done" autocomplete="off"><svg class="pencil" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg></label>
          <div class="poiorder" id="poiorder" hidden><span id="poiorderpos"></span><button type="button" class="small" id="poiup" aria-label="Eén stop eerder">▲ Eerder</button><button type="button" class="small" id="poidown" aria-label="Eén stop later">▼ Later</button></div>
          <span class="small muted" id="poiinfo"></span>
          <a class="small" id="poipage" href="#" target="_blank" rel="noopener" hidden>Meer op Kroeg &amp; Karaf</a>
          <div class="poiactions"><button type="button" class="small withico" id="poistart" aria-pressed="false">${raw(ACT_ICONS.start)}Start</button><button type="button" class="small withico" id="poistop" aria-pressed="false">${raw(ACT_ICONS.stop)}Tussenstop</button><button type="button" class="small withico" id="poiend">${raw(ACT_ICONS.end)}Eindpunt</button></div>
        </div>
        <!-- The route as a list instead of the map: start, junctions, stops and end with the km in
             between. Stops can be dragged into another order, added, removed; then print it. -->
        <section class="routelist" id="routelist" hidden aria-labelledby="rltitle">
          <div class="rlhead"><b id="rltitle">Route als lijst</b><button type="button" class="small" id="rlnodes" hidden aria-expanded="false"></button></div>
          <p class="small muted" id="rlnote"></p>
          <ol class="rlitems" id="rlitems"></ol>
          <div class="rladd">
            <button type="button" class="small" id="rladdbtn" aria-expanded="false" aria-controls="rladdform">+ Tussenstop</button>
            <div class="rladdform" id="rladdform" hidden>
              <form class="search" id="rlsearch" role="search"><input name="q" type="search" placeholder="Zoek een adres, café of plaats" autocomplete="off" aria-label="Tussenstop zoeken" enterkeyhint="search"><button type="submit" class="small">Zoek</button></form>
              <ul class="results" id="rlresults" hidden></ul>
              <button type="button" class="linkbtn" id="rlonmap">Of duid de plek aan op de kaart</button>
            </div>
          </div>
        </section>
      </div>

      <!-- Under the thumb: what you change all the time, the result and the two buttons. -->
      <div class="plan-sheet">
        <!-- Search, under the map: an address or place for the start, the end or a stop. The
             suggestions open upwards, over the map. -->
        <div class="sheetsearch">
          <ul class="results" id="planresults" hidden></ul>
          <form class="search" id="plansearch" role="search">
            <input name="q" type="search" placeholder="Zoek een adres of plaats" autocomplete="off" aria-label="Adres of plaats zoeken" enterkeyhint="search">
            <button type="submit" class="small">Zoek</button>
          </form>
        </div>
        <!-- Step 1: where the route starts. Until it is known, the rest waits (greyed out). -->
        <div class="startstep" id="fromField">
          <fieldset class="seg from"><legend class="sr">Vertrek</legend>
            <div><label><input type="radio" name="from" value="here" checked><span>${home ? 'Mijn locatie' : 'Vanaf mijn locatie'}</span></label>
              ${home ? html`<label><input type="radio" name="from" value="home"><span>${raw(HOME_ICON)}Thuis</span></label>` : ''}
              <label><input type="radio" name="from" value="pick"><span>${home ? 'Ander punt' : 'Ander vertrekpunt'}</span></label></div>
          </fieldset>
          <p class="startline"><span class="lineico mk mk-start" id="startico" aria-hidden="true"></span><span id="startstatus" aria-live="polite"></span> <button type="button" class="linkbtn" id="startchange" hidden>Wijzig</button></p>
        </div>
        <p class="startline endline" data-for="to"><span class="lineico mk mk-end" id="endico" aria-hidden="true"></span><span id="endstatus" aria-live="polite"></span> <button type="button" class="linkbtn" id="endchange" hidden>Wijzig</button>
          ${home ? html`<button type="button" class="small withico" id="endhome" hidden>${raw(HOME_ICON)}Naar huis</button>` : ''}</p>
        <div data-for="len" class="loopctl">
          <label class="slider"><span class="sliderhead">Lengte <output id="kmOut" for="km">30 km</output></span>
            <input type="range" id="km" name="km" min="3" max="150" step="1" value="30"></label>
          <div class="dial" id="dial" role="slider" tabindex="0" aria-label="Vertrekrichting" aria-valuemin="0" aria-valuemax="315" aria-valuetext="Vrij">
            <input type="hidden" name="dir" id="dir" value="">
            <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
              <circle class="ring" cx="32" cy="32" r="29"/>
              <path class="ticks" d="M32 5v5M59 32h-5M32 59v-5M5 32h5"/>
              <g class="needle"><path d="M32 21V12"/><path class="tip" d="M32 4l7 11H25z"/></g>
              <text x="32" y="37" text-anchor="middle" id="dirtext">Vrij</text>
            </svg>
            <span class="lock" aria-hidden="true"><svg viewBox="0 0 16 16" width="16" height="16"><rect x="2.5" y="7" width="11" height="8" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="2"/></svg></span>
          </div>
        </div>
        <div class="planline">
          <span class="planresult" id="planresult" aria-live="polite"><b id="planresstats">Nog geen route</b><span class="small" id="planresnote" hidden></span></span>
          <button type="button" class="small icon" id="planrev" hidden aria-pressed="false" aria-label="Route omdraaien" title="Route omdraaien">${raw(ICONS.swap)}</button>
          <button type="button" class="small" id="planopts" aria-expanded="false" aria-controls="planoptions">Opties</button>
        </div>
        <ul class="stopchips" id="planstops" hidden aria-label="Tussenstops"></ul>
        <p class="alarm" id="planerror" role="alert" hidden></p>
        <div class="plan-actions">
          <button type="button" id="plango">Plan route</button>
          <button type="button" class="primary" id="plansave" hidden>Route bewaren</button>
        </div>
        <!-- "Route bewaren" stays last: it asks the name, then to the watch or just save. -->
      </div>

      <!-- One tap away: everything you set once in a while. -->
      <div class="plan-options" id="planoptions" role="region" aria-label="Opties">
        <div class="optshead"><b>Opties</b><button type="button" class="small primary" id="planoptsdone">Klaar</button></div>
        <!-- A round trip or somewhere else: two buttons, switch any time. -->
        <fieldset class="modes trip">
          <legend class="sr">Wat wil je doen?</legend>
          ${tripOpt('loop', 'Rondrit', true)}${tripOpt('to', 'Ergens naartoe', false)}
        </fieldset>
        <!-- Round trip only: let the weather pick the way out (into the wind first, or the driest side). -->
        <p class="weerline" id="weerline" hidden><button type="button" class="small withico" id="weerbtn"><svg class="ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M3 9h10a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6"/></svg>Richting op het weer</button><span class="small" id="weertext" role="status"></span></p>
        <button type="button" class="setupsum" id="setupsum" hidden><span id="setupsumtext"></span><span class="chev" aria-hidden="true">Wijzig</span></button>
        <button type="button" class="small" id="planundo" hidden>Laatste punt weghalen</button>
        ${configured ? '' : html`<p class="alarm" data-noplanner>Routes langs gewone wegen plannen kan nog niet: de sleutel van openrouteservice ontbreekt op de server. Een doel en routes over knooppunten werken wel.</p>`}
        <div class="plansum" id="plansum"><span id="plansummary" aria-live="polite"></span><button type="button" class="linkbtn" id="planclear">Wissen</button></div>
        <label class="check" data-for="to"><input type="checkbox" id="compass" name="compass"> Geen route, alleen een kompas naar het einde</label>
        ${seg('sport', 'Sport', { bike: 'Fiets', walk: 'Te voet' }, 'bike')}
        <div class="viafield">${seg('via', 'Over', { rcn: 'Fietsknooppunten', rwn: 'Wandelknooppunten', road: 'Gewone wegen' }, 'road')}</div>
        <!-- How much unpaved road: three choices, each with its picture. -->
        <fieldset class="seg surface" id="surfaceField"><legend>Ondergrond</legend><div>
          ${[['0', 'Verhard', SURF_ICONS.paved], ['15', 'Gemengd', SURF_ICONS.mixed], ['60', 'Veel onverhard', SURF_ICONS.offroad]].map(([v, t, ico]) =>
            html`<label><input type="radio" name="surface" value="${v}"${v === '15' ? ' checked' : ''}><span>${raw(ico)}<b>${t}</b></span></label>`)}
        </div></fieldset>
        ${seg('climb', 'Hoogteverschil', { any: 'Maakt niet uit', flat: 'Zo vlak mogelijk' }, 'any')}
        <p class="small muted" id="surfaceHint">Langs gewone wegen is hooguit ongeveer een kwart onverhard. Onder de route staat wat ze echt haalt.</p>
        <label data-for="nodes">Knooppunten na elkaar <span class="muted small">(of tik ze aan op de kaart)</span>
          <input name="refs" placeholder="bv. 12 34 56 12" autocomplete="off" inputmode="numeric"></label>
        <p class="muted small credits">Routes: eigen knooppuntennetwerk en openrouteservice. Kaart, knooppunten en adressen: OpenStreetMap.</p>
      </div>

      <!-- The first questions, one screen each: round trip or somewhere, on foot or by bike, and
           where you start. Then the planner plans a route at once with the usual settings. -->
      <section class="wizard" id="wizard" aria-label="Nieuwe route">
        <div class="wzhead"><button type="button" class="linkbtn" id="wzback">‹ Terug</button><span class="wzstep" id="wzstep" aria-live="polite"></span></div>
        <div class="wzpane" data-step="trip">
          <h2 tabindex="-1">Wat wil je doen?</h2>
          <button type="button" class="wzopt" data-trip="loop">${raw(WZ_ICONS.loop)}<span><b>Een rondrit</b><small>Terug naar waar je vertrekt</small></span></button>
          <button type="button" class="wzopt" data-trip="to">${raw(WZ_ICONS.to)}<span><b>Ergens naartoe</b><small>Naar een adres, plek of knooppunt</small></span></button>
        </div>
        <div class="wzpane" data-step="sport" hidden>
          <h2 tabindex="-1">Hoe ga je?</h2>
          <button type="button" class="wzopt" data-sport="walk">${raw(WZ_ICONS.walk)}<span><b>Te voet</b><small>Wandelen of lopen</small></span></button>
          <button type="button" class="wzopt" data-sport="bike">${raw(WZ_ICONS.bike)}<span><b>Met de fiets</b><small>Fietsen</small></span></button>
        </div>
        <div class="wzpane" data-step="from" hidden>
          <h2 tabindex="-1">Waar vertrek je?</h2>
          <button type="button" class="wzopt" data-from="here">${raw(WZ_ICONS.here)}<span><b>Mijn locatie</b><small>Waar je nu bent</small></span></button>
          ${home ? html`<button type="button" class="wzopt" data-from="home">${raw(WZ_ICONS.home)}<span><b>Thuis</b><small>${home.name || 'Je thuisadres'}</small></span></button>` : ''}
          <button type="button" class="wzopt" data-from="pick">${raw(WZ_ICONS.pick)}<span><b>Ander punt</b><small>Zoek het of tik het aan op de kaart</small></span></button>
        </div>
      </section>

      <!-- "Route bewaren": the name the planner made up, tap it to change it; then to the watch or just save. -->
      <dialog class="savebox" id="savebox" aria-labelledby="savetitle">
        <div class="optshead"><b id="savetitle">Route bewaren</b><button type="button" class="linkbtn" id="savecancel">Annuleer</button></div>
        <label class="routename" id="routenamewrap" title="Tik om de naam aan te passen"><input id="routename" maxlength="120" aria-label="Naam van de route (tik om aan te passen)" enterkeyhint="done" autocomplete="off"><svg class="pencil" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg></label>
        <p class="small muted">Tik op de naam om ze aan te passen.</p>
        <p class="alarm" id="saveerror" role="alert" hidden></p>
        <div class="plan-actions">
          <button type="button" id="saveonly">Alleen bewaren</button>
          <button type="button" class="primary" id="savewatch">Naar de watch</button>
        </div>
        <button type="button" class="linkbtn savenew" id="savenew" hidden>Als nieuwe route bewaren (de oude blijft)</button>
      </dialog>
    </div>
    <script src="/static/leaflet/leaflet.js"></script><link rel="stylesheet" href="/static/leaflet/leaflet.css"><script src="/static/arrows.js"></script><script src="/static/plan.js"></script>` });
}

export function pairPage({ link, token, csrf }) {
  return layout({
    title: 'Telefoon koppelen', active: 'instellingen', body: html`
    <section class="narrow">
      <h1>Telefoon koppelen</h1>
      ${link ? html`
        <p>Open deze pagina <b>op je telefoon</b> en tik op de knop. De app slaat de sleutel op en zet je activiteiten vanaf nu automatisch online.</p>
        <a class="button primary" href="${link}">Open Sports HUB-app</a>
        <p class="muted small">Werkt de knop niet? Dan is de app nog niet geïnstalleerd, of open je deze pagina niet op de telefoon. De sleutel wordt maar één keer getoond:</p>
        <code class="token">${token}</code>` : html`
        <p>Maak een sleutel voor de Sports HUB-app op je telefoon. Doe dit <b>op je telefoon</b>, in de browser.</p>
        <form method="post" action="/koppel" class="stack">
          <input type="hidden" name="csrf" value="${csrf}">
          <label>Naam van het toestel<input name="name" value="Pixel" maxlength="60" required></label>
          <button class="primary">Koppel deze telefoon</button>
        </form>`}
    </section>` });
}

export function settingsPage({ profile = {}, maxHr, home, phoneLog, tokens, csrf, saved, homeMissed, look: chosen = DEFAULT_LOOK, fontMissed, watchFontIdx = 0 }) {
  const rc = requestCtx.getStore() || {};
  const current = rc.theme || 'dark';
  const themes = rc.app ? '' : html`<div class="choices themes3">${Object.entries(THEMES).map(([k, label]) => html`<form method="post" action="/weergave">
      <input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="theme" value="${k}">
      <input type="hidden" name="next" value="/instellingen">
      <button aria-pressed="${k === current ? 'true' : 'false'}">${label}</button></form>`)}</div>`;
  // Accent: the tested colours, and any watch colour with enough contrast (the rest greyed out).
  const swatch = (hex, label) => html`<label class="swatch" title="${label}"><input type="radio" name="accent" value="${hex}"${hex === chosen.accent ? raw(' checked') : ''}${usableAccent(hex) ? '' : raw(' disabled')}><i style="background:${hex}"></i>${label.startsWith('#') ? '' : html`<span>${label}</span>`}</label>`;
  const presetHex = PRESETS.map(([h]) => h);
  // One form: a preview that follows every choice, the accent, the two fonts, and one Opslaan.
  // look.js turns each font field into a list where every font shows in its own letter.
  const stack = (f) => (f ? `"${f}",${SYSFONT}` : SYSFONT);
  const fontField = (name, label, what, value) => html`<div class="fontpick" data-fontpick="${name}">
        <label for="fp-${name}"><b>${label}</b> <span class="muted small">${what}</span></label>
        <input id="fp-${name}" name="${name}" value="${value}" maxlength="60" placeholder="Van het toestel" autocomplete="off"></div>`;
  const look = html`${themes}<form method="post" action="/instellingen/look" class="lookform" id="lookform">
      <input type="hidden" name="csrf" value="${csrf}">
      <div class="lookpreview" id="lookpreview" style="--pv-accent:${chosen.accent};--pv-head:${stack(chosen.font)};--pv-body:${stack(chosen.font2)}" aria-hidden="true">
        <span class="pv-tag">Voorbeeld</span>
        <b class="pv-h">Rondje langs de Nete</b>
        <div class="pv-row"><span><b class="pv-n">42,7 km</b> afstand</span><span><b class="pv-n">1:38:05</b> tijd</span><span class="pv-btn">Route plannen</span></div>
        <p class="pv-t">Vlak en rustig, met een koffiestop halfweg.</p>
      </div>
            <div class="lookseg" data-panes="look">
        <div class="segtabs" role="tablist" aria-label="Wat wil je aanpassen?"><button type="button" role="tab" id="tab-look-kleur" aria-controls="look-kleur" aria-selected="true">Kleur</button><button type="button" role="tab" id="tab-look-letters" aria-controls="look-letters" aria-selected="false" tabindex="-1">Lettertype</button></div>
        <fieldset id="look-kleur" role="tabpanel" aria-labelledby="tab-look-kleur"><legend class="sr-only">Accentkleur</legend>
          <div class="swatches">${PRESETS.map(([h, n]) => swatch(h, n))}</div>
          <details${presetHex.includes(chosen.accent) ? '' : raw(' open')}><summary>Eigen kleur…</summary>
            <p class="muted small">De watch kent 64 kleuren. Grijze vakjes hebben te weinig contrast met zwarte tekst en lijnen op zwart.</p>
            <div class="swatches grid">${WATCH_COLOURS.filter((h) => !presetHex.includes(h)).map((h) => swatch(h, h))}</div>
          </details></fieldset>
        <div id="look-letters" role="tabpanel" aria-labelledby="tab-look-letters" hidden>
          ${fontField('font', 'Hoofdfont', 'titels, cijfers en knoppen', chosen.font)}
          ${fontField('font2', 'Tweede font', 'gewone tekst', chosen.font2)}
          <p class="muted small fontnote">De schermen van de app zelf gebruiken het hoofdfont. Op de watch staan de cijfers in ${WATCH_FONTS[watchFontIdx] || 'Roboto'}${chosen.font && WATCH_FONTS[watchFontIdx] !== chosen.font ? ' (het dichtstbijzijnde ingebouwde)' : ''}.</p>
        </div>
      </div>
      ${fontMissed ? html`<p class="error">Dat lettertype vond ik niet bij Google Fonts. Kies er een uit de lijst.</p>` : ''}
      <div class="lookactions"><button class="primary">Opslaan</button><span class="lookdirty" id="lookdirty" role="status" hidden>Nog niet opgeslagen</span>${chosen.font || chosen.font2 || chosen.accent !== DEFAULT_LOOK.accent ? html`<button name="reset" value="1" class="linkbtn small">Terug naar standaard</button>` : ''}</div>
    </form><script src="/static/look.js?v=2" defer></script>`;
  const homeForm = html`<form method="post" action="/instellingen/thuis" class="stack" id="thuis">
      <input type="hidden" name="csrf" value="${csrf}">
      <label>Thuisadres <span class="muted small">(in de planner start of eindig je er met een tik)</span>
        <input name="home" value="${home ? home.address : ''}" maxlength="200" placeholder="Straat en nummer, gemeente" autocomplete="street-address"></label>
      ${homeMissed ? html`<p class="error">Dat adres vond ik niet op de kaart. Probeer het met straat, nummer en gemeente.</p>` : ''}
      ${home ? html`<p class="small muted">Op de kaart: ${home.name}</p>` : ''}
      <button>Opslaan</button>
    </form>`;
  const profileForm = html`<form method="post" action="/instellingen/profiel" class="stack" id="profiel">
      <input type="hidden" name="csrf" value="${csrf}">
      <p class="muted small">Voor de analyse op de pagina Gezondheid: je cijfers worden vergeleken met wat past bij je leeftijd, geslacht en bouw. Alles is vrij in te vullen.</p>
      <label>Geboortejaar <input type="number" name="birthYear" min="1915" max="2022" value="${profile.birthYear ?? ''}" inputmode="numeric" autocomplete="bday-year"></label>
      <label>Geslacht <select name="sex"><option value=""${profile.sex ? '' : raw(' selected')}>Zeg ik niet</option><option value="m"${profile.sex === 'm' ? raw(' selected') : ''}>Man</option><option value="v"${profile.sex === 'v' ? raw(' selected') : ''}>Vrouw</option></select></label>
      <label>Lengte <span class="muted small">(cm)</span> <input type="number" name="heightCm" min="100" max="230" value="${profile.heightCm ?? ''}" inputmode="numeric"></label>
      <label>Gewicht <span class="muted small">(kg)</span> <input type="number" name="weightKg" min="25" max="300" step="0.1" value="${profile.weightKg ?? ''}" inputmode="decimal"></label>
      <button>Opslaan</button>
    </form>`;
  const hrForm = html`<form method="post" action="/instellingen" class="stack" id="hartslag">
      <input type="hidden" name="csrf" value="${csrf}">
      <label>Maximale hartslag <span class="muted small">(voor de hartslagzones)</span>
        <input type="number" name="maxHr" min="120" max="230" value="${maxHr}" required></label>
      <button>Opslaan</button>
    </form>`;
  const phones = html`<div id="telefoons">${tokens.length ? html`<ul class="list">${tokens.map((t) => html`<li><div class="row">
      <span class="main"><b>${t.name}</b><span class="muted small">gekoppeld ${dateShort(t.created_at)}${t.last_used_at ? ` · laatst gebruikt ${dateLong(t.last_used_at)}` : ''}</span></span>
      <form method="post" action="/instellingen/tokens/${t.id}/intrekken" data-confirm="Deze telefoon ontkoppelen?">
        <input type="hidden" name="csrf" value="${csrf}"><button class="danger small">Ontkoppelen</button></form>
    </div></li>`)}</ul>` : html`<p class="empty">Nog geen telefoon gekoppeld.</p>`}
    <p><a class="button" href="/koppel">Telefoon koppelen</a></p>
    ${phoneLog && phoneLog.log.length ? html`<details class="phonelog"><summary>Gezondheid ophalen: wat de telefoon deed</summary>
      <ul class="small">${phoneLog.log.slice(-15).reverse().map(([t, msg]) => html`<li><span class="muted">${dateLong(new Date(t))}</span> ${msg}</li>`)}</ul></details>` : ''}</div>`;
  // Phone: one tab at a time; wide screens: all four side by side.
  return layout({
    title: 'Instellingen', active: 'instellingen', wide: true, body: html`
    <h1 class="sr-mobile">Instellingen</h1>
    ${saved ? html`<p class="ok">Opgeslagen.</p>` : ''}
    ${tokens.some((t) => !/import/i.test(t.name)) ? '' : html`<div class="box"><p><b>Koppel eerst je telefoon.</b> Dan komen je activiteiten vanzelf online en staan je routes klaar voor de watch.</p>
      <a class="button primary" href="/koppel">Telefoon koppelen</a></div>`}
    ${panes('instellingen', [
      { key: 'weergave', label: 'Weergave', body: look },
      { key: 'thuis', label: 'Thuis', body: homeForm },
      { key: 'hartslag', label: 'Profiel', body: html`${profileForm}${hrForm}` },
      { key: 'telefoons', label: 'Telefoons', body: phones },
    ], true)}
    <form method="post" action="/logout" class="logout"><input type="hidden" name="csrf" value="${csrf}"><button class="link">Uitloggen</button></form>` });
}

export function notFoundPage(loggedIn) {
  return layout({ title: 'Niet gevonden', loggedIn, body: html`<h1>Niet gevonden</h1><p><a href="/">Naar het overzicht</a></p>` });
}
