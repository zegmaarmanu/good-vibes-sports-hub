// Confirmation before destructive forms (inline handlers are blocked by the CSP).
document.addEventListener('submit', function (e) {
  var msg = e.target.getAttribute('data-confirm');
  if (msg && !window.confirm(msg)) e.preventDefault();
});

// Rides and routes lists: "Selecteren" switches check boxes on; the bar merges (rides) or
// deletes the chosen ones. data-one / data-many: "activiteit"/"activiteiten" or "route"/"routes".
(function () {
  var form = document.querySelector('form.rideselect');
  if (!form) return;
  var one = form.dataset.one || 'activiteit', many = form.dataset.many || 'activiteiten';
  var start = document.getElementById('selstart'), bar = document.getElementById('selbar');
  var count = document.getElementById('selcount'), merge = document.getElementById('selmerge'), del = document.getElementById('seldelete');
  function boxes() { return Array.prototype.slice.call(form.querySelectorAll('input[name=ids]')); }
  function chosen() { return boxes().filter(function (b) { return b.checked; }).length; }
  function update() {
    var n = chosen();
    count.textContent = n === 0 ? 'Niets gekozen' : n === 1 ? '1 ' + one + ' gekozen' : n + ' ' + many + ' gekozen';
    if (merge) merge.disabled = n < 2;
    del.disabled = n < 1;
    del.textContent = n > 1 ? n + ' verwijderen' : 'Verwijderen';
  }
  function setMode(on) {
    form.classList.toggle('selecting', on);
    bar.hidden = !on;
    start.setAttribute('aria-pressed', on ? 'true' : 'false');
    start.textContent = on ? 'Stoppen met selecteren' : 'Selecteren';
    if (!on) boxes().forEach(function (b) { b.checked = false; });
    update();
  }
  start.addEventListener('click', function () { setMode(!form.classList.contains('selecting')); });
  document.getElementById('seldone').addEventListener('click', function () { setMode(false); });
  form.addEventListener('change', update);
  // While selecting, tapping a ride chooses it instead of opening it.
  form.addEventListener('click', function (e) {
    if (!form.classList.contains('selecting')) return;
    var a = e.target.closest('ul.list a');
    if (!a) return;
    e.preventDefault();
    var box = a.parentNode.querySelector('input[name=ids]');
    box.checked = !box.checked;
    update();
  });
  form.addEventListener('submit', function (e) {
    var n = chosen(), what = e.submitter && e.submitter.value;
    if (what === 'delete' && !window.confirm(n === 1 ? 'Deze ' + one + ' definitief verwijderen?' : 'Deze ' + n + ' ' + many + ' definitief verwijderen?')) e.preventDefault();
    if (what === 'merge' && !window.confirm(n + ' activiteiten samenvoegen tot één nieuwe? De losse blijven staan.')) e.preventDefault();
  });
})();

// Forms that save themselves: the title (on Enter or when leaving the field) and the sport menu.
document.querySelectorAll('form[data-autosave]').forEach(function (f) {
  f.querySelectorAll('input[name=name]').forEach(function (inp) {
    var was = inp.value;
    inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') { inp.value = was; inp.blur(); } });
    inp.addEventListener('change', function () {
      inp.value = inp.value.trim();
      if (!inp.value) { inp.value = was; return; }
      if (inp.value !== was) f.requestSubmit();
    });
  });
  f.querySelectorAll('select').forEach(function (s) { s.addEventListener('change', function () { f.requestSubmit(); }); });
  // A date behind a title (Gezondheid): tapping the title opens the date picker, a choice goes there.
  f.querySelectorAll('input[type=date]').forEach(function (d) {
    d.addEventListener('change', function () { if (d.value) f.requestSubmit(); });
    d.closest('label').addEventListener('click', function (e) {
      if (e.target !== d && d.showPicker) { e.preventDefault(); try { d.showPicker(); } catch (_) { d.focus(); } }
    });
  });
});

// Tabs (views.js panes()): one panel at a time, so a page fits on one screen. Remembers the
// last tab per kind for this visit; a link to #something inside a panel opens that panel.
document.querySelectorAll('[data-panes]').forEach(function (box) {
  var name = box.getAttribute('data-panes');
  // Only this box's own tabs: a box inside a panel has its own.
  var tabs = Array.prototype.slice.call(box.querySelectorAll('.panetabs [role=tab], .segtabs [role=tab]')).filter(function (t) { return t.closest('[data-panes]') === box; });
  function show(tab, focus) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) tab.focus();
    // Overzicht: the activities and the chart of the chosen period (see dashboardPage).
    if (name === 'periode') document.querySelectorAll('[data-dashperiod]').forEach(function (x) { x.hidden = 'tab-periode-' + x.dataset.dashperiod !== tab.id; });
    try { sessionStorage.setItem('pane:' + name, tab.id); } catch (e) { /* private mode */ }
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { show(t); });
    t.addEventListener('keydown', function (e) {
      var to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      show(tabs[(to + tabs.length) % tabs.length], true);
    });
  });
  var target = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  var pane = target && target.closest('.pane');
  var want = null;
  if (pane && box.contains(pane)) want = document.getElementById(pane.getAttribute('aria-labelledby'));
  else { try { want = document.getElementById(sessionStorage.getItem('pane:' + name)); } catch (e) { /* private mode */ } }
  if (want && tabs.indexOf(want) >= 0) show(want);
});

// A page that waits for something (the written health analysis): reload after data-reload seconds.
(function () {
  var w = document.querySelector('[data-reload]');
  if (w) setTimeout(function () { location.reload(); }, (Number(w.getAttribute('data-reload')) || 6) * 1000);
})();

// Gezondheid (views.js healthPage): a period and a number, one chart at a time. The chosen number
// stays when the period changes; both are remembered for this visit.
(function () {
  var box = document.querySelector('[data-hstats]');
  if (!box) return;
  var tabs = Array.prototype.slice.call(box.querySelectorAll('[role=tab]'));
  var state = { p: 'dag', m: 'stappen' };
  try { var was = JSON.parse(sessionStorage.getItem('hstats') || 'null'); if (was && was.p && was.m) state = was; } catch (e) { /* private mode */ }
  function apply(focus) {
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-period') === state.p;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    box.querySelectorAll('.hperiod').forEach(function (s) { s.hidden = s.getAttribute('data-period') !== state.p; });
    box.querySelectorAll('.tile').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-metric') === state.m ? 'true' : 'false'); });
    box.querySelectorAll('.hpanel').forEach(function (d) { d.hidden = d.getAttribute('data-metric') !== state.m; });
    try { sessionStorage.setItem('hstats', JSON.stringify(state)); } catch (e) { /* private mode */ }
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { state.p = t.getAttribute('data-period'); apply(); });
    t.addEventListener('keydown', function (e) {
      var to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
      if (to === null) return;
      e.preventDefault();
      state.p = tabs[(to + tabs.length) % tabs.length].getAttribute('data-period');
      apply(true);
    });
  });
  box.addEventListener('click', function (e) {
    var b = e.target.closest('.tile');
    if (b) { state.m = b.getAttribute('data-metric'); apply(); }
  });
  apply();
})();

// GPX import in one step (views.js gpxDrop): choosing or dropping files sends them at once.
// For rides, each file's <type> says the sport (as gpxSport() on the server); only when a file
// has none, the box asks which sport, and the tap on a sport sends them.
(function () {
  var form = document.querySelector('form.gpxdrop');
  if (!form) return;
  var input = form.querySelector('input[type=file]'), drop = form.querySelector('.drop');
  var ask = form.querySelector('.dropsport'), busy = form.querySelector('.dropbusy');
  function sportOf(text) {
    var m = /<type>([^<]*)<\/type>/i.exec(text);
    var t = m ? m[1].toLowerCase() : '';
    return /run|lopen|walk|hik|wandel|cycl|bik|ride|fiets/.test(t);
  }
  function send() { busy.hidden = false; if (ask) ask.hidden = true; form.classList.add('busy'); form.submit(); }
  function picked() {
    var files = Array.prototype.slice.call(input.files || []);
    if (!files.length) return;
    if (!form.hasAttribute('data-ask-sport')) return send();
    Promise.all(files.map(function (f) { return f.text().then(function (t) { return sportOf(t) ? null : f.name; }); })).then(function (missing) {
      missing = missing.filter(Boolean);
      if (!missing.length) return send();
      form.querySelector('.dropnames').textContent = missing.length === 1 ? missing[0] : missing.length + ' bestanden';
      ask.hidden = false;
      ask.querySelector('button[name=sport]').focus();
    });
  }
  input.addEventListener('change', picked);
  if (ask) {
    form.addEventListener('submit', function () { busy.hidden = false; ask.hidden = true; });
    form.querySelector('.dropcancel').addEventListener('click', function () { input.value = ''; ask.hidden = true; });
  }
  // Drag files onto the box, or anywhere on the page: the box lights up.
  var depth = 0;
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; }
  document.addEventListener('dragenter', function (e) { if (!hasFiles(e)) return; depth++; drop.classList.add('over'); });
  document.addEventListener('dragleave', function (e) { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; drop.classList.remove('over'); } });
  document.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; drop.classList.remove('over');
    var gpx = Array.prototype.filter.call(e.dataTransfer.files, function (f) { return /\.gpx$/i.test(f.name); });
    if (!gpx.length) return;
    var dt = new DataTransfer();
    gpx.forEach(function (f) { dt.items.add(f); });
    input.files = dt.files;
    picked();
  });
})();

document.documentElement.classList.add('js');

// Charts: under the pointer a bar or a point on a line says its value, in the accent colour.
(function () {
  var charts = document.querySelectorAll('figure.chart svg');
  if (!charts.length) return;
  var tip = document.createElement('div');
  tip.className = 'charttip'; tip.hidden = true; tip.setAttribute('aria-hidden', 'true');
  document.body.appendChild(tip);
  function say(text, x, y) {
    tip.textContent = text; tip.hidden = false;
    var w = tip.offsetWidth;
    tip.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, x - w / 2)) + 'px';
    tip.style.top = Math.max(4, y - tip.offsetHeight - 10) + 'px';
  }
  function hush() { tip.hidden = true; }
  var NS = 'http://www.w3.org/2000/svg';
  charts.forEach(function (svg) {
    // Bars: the browser's own slow tooltip makes way for ours.
    svg.querySelectorAll('rect.bar').forEach(function (bar) {
      var t = bar.querySelector('title');
      if (!t || !t.textContent) return;
      bar.dataset.tip = t.textContent; t.remove();
      bar.addEventListener('pointerenter', function () { var r = bar.getBoundingClientRect(); say(bar.dataset.tip, r.left + r.width / 2, r.top); });
      bar.addEventListener('pointerleave', hush);
    });
    // Lines: a marker on the nearest point.
    var pts = [];
    try { pts = JSON.parse(svg.dataset.tips || '[]'); } catch (e) { /* no read-out */ }
    if (pts.length < 2) return;
    var mark = document.createElementNS(NS, 'g');
    mark.setAttribute('class', 'hovermark'); mark.style.display = 'none';
    mark.innerHTML = '<line y1="0" y2="0"/><circle r="5"/>';
    svg.appendChild(mark);
    var vb = svg.viewBox.baseVal;
    function move(e) {
      var r = svg.getBoundingClientRect(), x = (e.clientX - r.left) * vb.width / r.width, best = pts[0];
      for (var i = 1; i < pts.length; i++) if (Math.abs(pts[i][0] - x) < Math.abs(best[0] - x)) best = pts[i];
      mark.style.display = '';
      mark.setAttribute('transform', 'translate(' + best[0] + ',0)');
      mark.firstChild.setAttribute('y1', best[1]); mark.firstChild.setAttribute('y2', vb.height - 24);
      mark.lastChild.setAttribute('cy', best[1]);
      say(best[2], r.left + best[0] * r.width / vb.width, r.top + best[1] * r.height / vb.height);
    }
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', function () { mark.style.display = 'none'; hush(); });
  });
  window.addEventListener('scroll', hush, { passive: true });
})();

// Routes: the buttons above the list show one kind of route (junctions, round trip, compass...).
(() => {
  const bar = document.querySelector('[data-kindfilter]');
  if (!bar) return;
  const rows = [...document.querySelectorAll('.routelist > li[data-kinds]')];
  const count = document.getElementById('routecount');
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kind]');
    if (!b) return;
    const kind = b.getAttribute('aria-pressed') === 'true' ? '' : b.dataset.kind;   // a second tap: everything again
    bar.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.kind === kind)));
    let n = 0;
    rows.forEach((li) => {
      const show = !kind || li.dataset.kinds.split(' ').includes(kind);
      li.hidden = !show;
      if (show) n++; else li.querySelectorAll('input[type=checkbox]:checked').forEach((c) => { c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); });
    });
    if (count) count.textContent = kind ? `${n} van ${count.dataset.total} routes` : `${count.dataset.total} routes`;
  });
})();
