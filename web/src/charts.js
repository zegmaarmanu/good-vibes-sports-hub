// Server-side SVG charts: no JavaScript needed, sharp at any size, follow the
// page colours through CSS variables (see public/app.css and DESIGN.md).

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

function niceStep(range, target) {
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

/** Keeps at most max points, taking the min and max of each bucket so peaks survive. */
function downsample(xs, ys, max = 500) {
  if (xs.length <= max) return xs.map((x, i) => [x, ys[i]]);
  const out = [];
  const size = xs.length / (max / 2);
  for (let b = 0; b < xs.length; b += size) {
    let lo = -1, hi = -1;
    for (let i = Math.floor(b); i < Math.min(xs.length, Math.floor(b + size)); i++) {
      if (ys[i] == null) continue;
      if (lo < 0 || ys[i] < ys[lo]) lo = i;
      if (hi < 0 || ys[i] > ys[hi]) hi = i;
    }
    for (const i of [lo, hi].filter((i) => i >= 0).sort((a, b) => a - b)) out.push([xs[i], ys[i]]);
  }
  return out;
}

/**
 * Line chart. xs/ys: equal-length arrays (ys may contain null for gaps).
 * fmtY formats axis labels; fill draws a light area under the line.
 */
export function lineChart({ xs, ys, title, unit = '', fmtX = (x) => x, fmtY = (y) => Math.round(y), fill = false, accent = false, h = 170, minStep = 0 }) {
  const W = 720, H = h, L = 44, Rm = 10, T = h > 200 ? 40 : 26, B = 24;
  const pts = downsample(xs, ys).filter((p) => p[1] != null && Number.isFinite(p[1]));
  if (pts.length < 2) return '';
  const x0 = pts[0][0], x1 = pts[pts.length - 1][0] || 1;
  let y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
  if (y1 - y0 < 1) { y0 -= 1; y1 += 1; }
  const ys0 = Math.max(niceStep(y1 - y0, 3), minStep);
  y0 = Math.floor(y0 / ys0) * ys0; y1 = Math.ceil(y1 / ys0) * ys0;
  const sx = (x) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - Rm);
  const sy = (y) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);

  let grid = '';
  for (let y = y0; y <= y1 + 1e-9; y += ys0) {
    grid += `<line x1="${L}" x2="${W - Rm}" y1="${sy(y)}" y2="${sy(y)}" class="grid"/>`;
    grid += `<text x="${L - 6}" y="${sy(y) + 4}" text-anchor="end" class="axis">${esc(fmtY(y))}</text>`;
  }
  const xs0 = niceStep(x1 - x0, 6);
  for (let x = Math.ceil(x0 / xs0) * xs0 || xs0; x <= x1; x += xs0) {   // skip 0: it collides with the y labels
    if (sx(x) < L + 24) continue;
    grid += `<text x="${sx(x)}" y="${H - 6}" text-anchor="middle" class="axis">${esc(fmtX(x))}</text>`;
  }
  // A gap in the values (null) breaks the line, so missing days do not look measured.
  const gapAfter = new Set();
  if (xs.length <= 500) xs.forEach((x, i) => { if (ys[i] == null && i > 0) gapAfter.add(xs[i - 1]); });
  let pen = false;
  const d = pts.map((p) => { const c = `${pen ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`; pen = !gapAfter.has(p[0]); return c; }).join('');
  // A value on its own between gaps would not show as a line: a dot.
  const dots = pts.filter((p, i) => (i === 0 || gapAfter.has(pts[i - 1][0])) && (i === pts.length - 1 || gapAfter.has(p[0])))
    .map((p) => `<circle cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="3" class="dot${accent ? ' accent' : ''}"/>`).join('');
  // For the hover read-out (app.js): at most 240 points as x, y and what to say there.
  const every = Math.ceil(pts.length / 240);
  const tips = esc(JSON.stringify(pts.filter((_, i) => i % every === 0).map((p) => [Math.round(sx(p[0])), Math.round(sy(p[1])), `${fmtX(p[0])} · ${fmtY(p[1])}${unit ? ` ${unit}` : ''}`]))).replace(/"/g, '&quot;');
  const area = fill ? `<path d="${d}L${sx(pts[pts.length - 1][0]).toFixed(1)},${sy(y0)}L${sx(pts[0][0]).toFixed(1)},${sy(y0)}Z" class="area"/>` : '';
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" data-tips="${tips}">
<text x="${L}" y="16" class="ctitle">${esc(title)}${unit ? ` <tspan class="axis">(${esc(unit)})</tspan>` : ''}</text>
${grid}${area}<path d="${d}" class="${accent ? 'line accent' : 'line'}"/>${dots}</svg></figure>`;
}

/**
 * Bar chart with labels under each bar. values: [{label, value, title}].
 * axis: for many bars. Lines with numbers on the left instead of a number on every bar, and only
 * the labels the caller gives (leave the others empty). mark: index of the bar in the accent
 * colour (the last one by default).
 */
export function barChart({ values, title, fmt = (v) => v, h = 180, axis = false, mark = values.length - 1 }) {
  const W = 720, H = h, T = h > 200 ? 46 : 30, B = 26, L = axis ? 46 : 8, Rm = 8;
  let max = Math.max(1, ...values.map((v) => v.value || 0));
  let grid = '';
  if (axis) {
    const step = niceStep(max, 3);
    max = Math.ceil(max / step) * step;
    for (let y = 0; y <= max + 1e-9; y += step) {
      const py = H - B - (y / max) * (H - T - B);
      grid += `<line x1="${L}" x2="${W - Rm}" y1="${py.toFixed(1)}" y2="${py.toFixed(1)}" class="grid"/>`;
      if (y > 0) grid += `<text x="${L - 6}" y="${(py + 5).toFixed(1)}" text-anchor="end" class="axis">${esc(fmt(y))}</text>`;
    }
  }
  const bw = (W - L - Rm) / values.length;
  let bars = '';
  values.forEach((v, i) => {
    const val = v.value || 0;
    const hh = (val / max) * (H - T - B);
    const x = L + i * bw + bw * 0.15;
    bars += `<rect x="${x.toFixed(1)}" y="${(H - B - hh).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${hh.toFixed(1)}" class="${i === mark ? 'bar accent' : 'bar'}"><title>${esc(v.title || '')}</title></rect>`;
    if (!axis && val > 0) bars += `<text x="${(x + bw * 0.35).toFixed(1)}" y="${(H - B - hh - 5).toFixed(1)}" text-anchor="middle" class="axis">${esc(fmt(val))}</text>`;
    // Without axis: every other label (counting back from the latest), so they stay readable on phones.
    if (axis ? v.label : (values.length - 1 - i) % 2 === 0) bars += `<text x="${(x + bw * 0.35).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="axis">${esc(v.label)}</text>`;
  });
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
<text x="${L}" y="16" class="ctitle">${esc(title)}</text>${grid}${bars}</svg></figure>`;
}

/**
 * A small picture of a route's shape: the line fitted in a w x h box, north up, with a dot where
 * it starts. points: [[lat, lon, ...], ...]. At most `max` points are drawn. '' when there is no shape.
 */
export function routeThumb(points, { w = 96, h = 64, pad = 7, max = 80 } = {}) {
  const all = (points || []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (all.length < 2) return '';
  const step = Math.max(1, (all.length - 1) / (max - 1));
  const pts = [];
  for (let i = 0; Math.round(i) < all.length - 1; i += step) pts.push(all[Math.round(i)]);
  pts.push(all[all.length - 1]);
  const k = Math.cos((pts[0][0] * Math.PI) / 180);             // a degree of longitude is shorter than one of latitude
  const xs = pts.map((p) => p[1] * k), ys = pts.map((p) => -p[0]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const dx = Math.max(...xs) - x0, dy = Math.max(...ys) - y0;
  const s = Math.min((w - 2 * pad) / (dx || 1e-9), (h - 2 * pad) / (dy || 1e-9));
  const ox = (w - dx * s) / 2, oy = (h - dy * s) / 2;
  const at = (i) => [((xs[i] - x0) * s + ox).toFixed(1), ((ys[i] - y0) * s + oy).toFixed(1)];
  const d = pts.map((_, i) => `${i ? 'L' : 'M'}${at(i).join(' ')}`).join('');
  const [sx, sy] = at(0);
  return `<svg class="rthumb" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}"/><circle cx="${sx}" cy="${sy}" r="3.2"/></svg>`;
}
