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
export function lineChart({ xs, ys, title, unit = '', fmtX = (x) => x, fmtY = (y) => Math.round(y), fill = false, accent = false }) {
  const W = 720, H = 170, L = 44, Rm = 10, T = 26, B = 24;
  const pts = downsample(xs, ys).filter((p) => p[1] != null && Number.isFinite(p[1]));
  if (pts.length < 2) return '';
  const x0 = pts[0][0], x1 = pts[pts.length - 1][0] || 1;
  let y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
  if (y1 - y0 < 1) { y0 -= 1; y1 += 1; }
  const ys0 = niceStep(y1 - y0, 3);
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
    grid += `<text x="${sx(x)}" y="${H - 6}" text-anchor="middle" class="axis">${esc(fmtX(x))}</text>`;
  }
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
  const area = fill ? `<path d="${d}L${sx(pts[pts.length - 1][0]).toFixed(1)},${sy(y0)}L${sx(pts[0][0]).toFixed(1)},${sy(y0)}Z" class="area"/>` : '';
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
<text x="${L}" y="16" class="ctitle">${esc(title)}${unit ? ` <tspan class="axis">(${esc(unit)})</tspan>` : ''}</text>
${grid}${area}<path d="${d}" class="${accent ? 'line accent' : 'line'}"/></svg></figure>`;
}

/** Bar chart with labels under each bar. values: [{label, value, title}] */
export function barChart({ values, title, fmt = (v) => v }) {
  const W = 720, H = 180, T = 30, B = 26, L = 8;
  const max = Math.max(1, ...values.map((v) => v.value));
  const bw = (W - L * 2) / values.length;
  let bars = '';
  values.forEach((v, i) => {
    const h = (v.value / max) * (H - T - B);
    const x = L + i * bw + bw * 0.15;
    const last = i === values.length - 1;
    bars += `<rect x="${x.toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${h.toFixed(1)}" class="${last ? 'bar accent' : 'bar'}"><title>${esc(v.title || '')}</title></rect>`;
    if (v.value > 0) bars += `<text x="${(x + bw * 0.35).toFixed(1)}" y="${(H - B - h - 5).toFixed(1)}" text-anchor="middle" class="axis">${esc(fmt(v.value))}</text>`;
    // Every other label (counting back from the latest), so they stay readable on phones.
    if ((values.length - 1 - i) % 2 === 0) bars += `<text x="${(x + bw * 0.35).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="axis">${esc(v.label)}</text>`;
  });
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
<text x="${L}" y="16" class="ctitle">${esc(title)}</text>${bars}</svg></figure>`;
}
