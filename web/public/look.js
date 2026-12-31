// Settings › Weergave (views.js settingsPage): the preview follows every choice at once, and each
// font field becomes a list of all Google Fonts where every font shows in its own letter.
// Nothing is kept until Opslaan. Fonts come from this site (/instellingen/font*.css), not from Google.
(function () {
  var form = document.getElementById('lookform'), pv = document.getElementById('lookpreview');
  if (!form || !pv) return;
  var SYS = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  var KINDS = [['', 'Alle'], ['s', 'Schreefloos'], ['r', 'Schreef'], ['d', 'Display'], ['h', 'Handschrift'], ['m', 'Monospace']];
  var STEP = 40;
  var dirty = document.getElementById('lookdirty');
  var first = snapshot();

  function snapshot() {
    var a = form.querySelector('input[name=accent]:checked');
    return [a ? a.value : '', form.elements.font.value, form.elements.font2.value].join('|');
  }
  function clean(s) { return String(s || '').replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, ' ').trim(); }
  function stack(f) { return f ? '"' + f + '",' + SYS : SYS; }
  function css(href) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); }
  var whole = {};
  function loadWhole(f) { if (f && !whole[f]) { whole[f] = 1; css('/instellingen/font.css?f=' + encodeURIComponent(f)); } }
  function refresh() {
    var a = form.querySelector('input[name=accent]:checked');
    if (a) pv.style.setProperty('--pv-accent', a.value);
    var f = clean(form.elements.font.value), f2 = clean(form.elements.font2.value);
    loadWhole(f); loadWhole(f2);
    pv.style.setProperty('--pv-head', stack(f));
    pv.style.setProperty('--pv-body', stack(f2));
    if (dirty) dirty.hidden = snapshot() === first;
  }
  form.addEventListener('change', refresh);

  // The list, fetched once when a picker opens: [[name, kind]], most used first.
  var list = null, waiting = [];
  function withList(cb) {
    if (list) return cb(list);
    waiting.push(cb);
    if (waiting.length > 1) return;
    fetch('/instellingen/fontlist.json', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (l) {
      list = l.map(function (f) { return typeof f === 'string' ? [f, 's'] : f; }); waiting.splice(0).forEach(function (f) { f(l); });
    }).catch(function () { waiting.length = 0; });
  }
  // Names in their own letter: asked for in groups, only for rows that come into view.
  var named = {}, queue = [], timer = null;
  function wantName(f) {
    if (named[f]) return;
    named[f] = 1; queue.push(f);
    clearTimeout(timer);
    timer = setTimeout(function () {
      while (queue.length) css('/instellingen/fontnames.css?f=' + encodeURIComponent(queue.splice(0, 24).join('|')));
    }, 120);
  }

  var pickers = [];
  Array.prototype.forEach.call(form.querySelectorAll('[data-fontpick]'), function (box) {
    var input = box.querySelector('input');
    var label = box.querySelector('label b').textContent;
    input.hidden = true;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'fontbtn'; btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', label + ' kiezen');
    var name = document.createElement('span'), arrow = document.createElement('i');
    arrow.textContent = '▾'; arrow.setAttribute('aria-hidden', 'true');
    btn.appendChild(name); btn.appendChild(arrow);
    box.appendChild(btn);
    var panel = null, ul = null, search = null, kind = '', shown = [], count = 0, io = null;

    function showValue() {
      var f = clean(input.value);
      name.textContent = f || 'Van het toestel';
      name.style.fontFamily = stack(f);
      loadWhole(f);
    }
    function row(f, text) {
      var li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('span');
      b.type = 'button'; b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', clean(input.value) === f ? 'true' : 'false');
      s.textContent = text || f;
      if (f) { s.style.fontFamily = stack(f); li.setAttribute('data-family', f); }
      b.appendChild(s);
      b.addEventListener('click', function () { input.value = f; showValue(); close(); refresh(); btn.focus(); });
      li.appendChild(b);
      return li;
    }
    function more() {
      var frag = document.createDocumentFragment(), to = Math.min(shown.length, count + STEP);
      for (var i = count; i < to; i++) frag.appendChild(row(shown[i][0]));
      count = to;
      ul.appendChild(frag);
      Array.prototype.forEach.call(ul.querySelectorAll('li[data-family]:not([data-seen])'), function (li) { li.setAttribute('data-seen', '1'); io ? io.observe(li) : wantName(li.getAttribute('data-family')); });
    }
    function fill() {
      var q = search.value.trim().toLowerCase();
      shown = (list || []).filter(function (f) { return (!kind || f[1] === kind) && (!q || f[0].toLowerCase().indexOf(q) >= 0); });
      ul.textContent = ''; count = 0; ul.scrollTop = 0;
      if (!q && !kind) ul.appendChild(row('', 'Van het toestel'));
      if (!shown.length) { var li = document.createElement('li'); li.className = 'none muted'; li.textContent = list ? 'Niets gevonden.' : 'Lettertypes laden…'; ul.appendChild(li); return; }
      more();
    }
    function open() {
      pickers.forEach(function (p) { if (p !== close) p(); });
      panel = document.createElement('div'); panel.className = 'fontpanel';
      var tools = document.createElement('div'); tools.className = 'fonttools';
      search = document.createElement('input'); search.type = 'search'; search.placeholder = 'Zoek een lettertype…';
      search.setAttribute('aria-label', 'Zoek een lettertype'); search.autocomplete = 'off';
      var kinds = document.createElement('div'); kinds.className = 'fontkinds';
      KINDS.forEach(function (k) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = k[1];
        b.setAttribute('aria-pressed', k[0] === kind ? 'true' : 'false');
        b.addEventListener('click', function () {
          kind = k[0];
          Array.prototype.forEach.call(kinds.children, function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
          fill();
        });
        kinds.appendChild(b);
      });
      tools.appendChild(search); tools.appendChild(kinds);
      ul = document.createElement('ul'); ul.className = 'fontlist'; ul.setAttribute('role', 'listbox'); ul.setAttribute('aria-label', label);
      panel.appendChild(tools); panel.appendChild(ul);
      box.appendChild(panel);
      btn.setAttribute('aria-expanded', 'true');
      if (window.IntersectionObserver) io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { wantName(e.target.getAttribute('data-family')); io.unobserve(e.target); } });
      }, { root: ul, rootMargin: '150px 0px' });
      var t = null;
      search.addEventListener('input', function () { clearTimeout(t); t = setTimeout(fill, 150); });
      search.addEventListener('keydown', function (e) { if (e.key === 'Enter') e.preventDefault(); if (e.key === 'Escape') { close(); btn.focus(); } });
      ul.addEventListener('scroll', function () { if (ul.scrollTop + ul.clientHeight > ul.scrollHeight - 300 && count < shown.length) more(); });
      fill();
      withList(function () { if (panel) fill(); });
    }
    function close() {
      if (!panel) return;
      if (io) { io.disconnect(); io = null; }
      panel.remove(); panel = null;
      btn.setAttribute('aria-expanded', 'false');
    }
    pickers.push(close);
    btn.addEventListener('click', function () { panel ? close() : open(); });
    showValue();
  });
  refresh();
})();
