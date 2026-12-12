// Route planner page: pick points or junctions on the map, the server plans the route.
// Every change (a tap, the length slider, the direction, a choice) replans at once, so the
// route on the map always matches the settings below it. "Route bewaren" stores it.
(function () {
  var root = document.getElementById('planner');
  var el = document.getElementById('planmap');
  if (!root || !el || !window.L) return;
  var $ = function (sel) { return root.querySelector(sel); };
  var byId = function (id) { return document.getElementById(id); };
  var csrf = root.dataset.csrf;
  var configured = !!root.dataset.configured;
  var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#aaff00';

  // Value of a group of radio buttons, or of an input.
  function val(name) {
    var x = root.querySelector('input[name=' + name + ']:checked') || root.querySelector('[name=' + name + ']:not([type=radio])');
    return x ? x.value : '';
  }
  function setVal(name, v) {
    var x = root.querySelector('input[name=' + name + '][value="' + v + '"]');
    if (x) x.checked = true;
  }

  var map = L.map(el, { zoomControl: true, preferCanvas: true }).setView([50.85, 4.35], 8);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);

  var here = null, hereMarker = null;
  var picked = [];          // [{lat, lon, ref?}]
  var nodes = [];           // junctions of the current network in view
  // Official links between the junctions: own pane below the route and the junctions.
  map.createPane('network').style.zIndex = 350;
  var netRenderer = L.canvas({ pane: 'network' });
  // Direction arrows sit on the route, under the junctions and picked points, so numbers stay readable.
  map.createPane('arrows').style.zIndex = 450;
  map.createPane('dots').style.zIndex = 500;
  var dotRenderer = L.canvas({ pane: 'dots', tolerance: 10 });   // small junction dots stay easy to tap
  var netLayer = L.layerGroup().addTo(map);
  var nodeLayer = L.layerGroup().addTo(map);
  var pickLayer = L.layerGroup().addTo(map);
  var resultLayer = L.layerGroup().addTo(map);
  var preview = null;       // planned route not saved yet: { token, name }

  var mode = function () { return val('mode'); };
  var loopType = function () { return val('loopType'); };
  // Junction network shown on the map: in "Knooppunten", and in "Rondrit" over junctions.
  var currentNet = function () {
    var m = mode();
    if (m === 'nodes') return val('net');
    if (m === 'loop' && loopType() !== 'road') return loopType();
    return null;
  };
  var fromHere = function () { return val('from') === 'here'; };
  // Ordinary roads need openrouteservice; junction routes run on the own network copy.
  var needsOrs = function () { var m = mode(); return m === 'point' || (m === 'loop' && loopType() === 'road'); };

  var HINTS = {
    target: 'Tik op de kaart of zoek een adres. Geen route: op de watch wijst het kompas naar je doel.',
    point: 'Tik op de kaart waar je naartoe wilt. Tik meer punten om via die punten te gaan.',
    loop: 'Tik op de kaart voor een ander vertrekpunt.',
    nodes: 'Tik de knooppunten aan in de volgorde van je tocht.',
  };
  function hint(t) { byId('planhint').textContent = t; }

  function dot(p, fill, label) {
    var m = L.circleMarker([p.lat, p.lon], { radius: 9, color: '#000', weight: 2, fillColor: fill, fillOpacity: 1, pane: 'dots', renderer: dotRenderer });
    if (label) m.bindTooltip(label, { permanent: true, direction: 'top', className: 'pin' });
    return m;
  }

  // --- the plan shown on the map ---
  function showActions() {
    var m = mode(), go = byId('plango');
    byId('plansave').disabled = false;
    go.textContent = m === 'target' ? 'Doel bewaren' : preview ? (m === 'loop' ? 'Andere rondrit' : 'Opnieuw plannen') : 'Plan route';
    go.className = preview ? '' : 'primary';
    go.disabled = !configured && needsOrs();
    byId('plansave').hidden = !preview;
    var target = m === 'target' && picked.length;
    byId('routenamewrap').hidden = !preview && !target;
    byId('routename').placeholder = m === 'target' ? 'Naam van je doel' : 'Naam van de route';
    root.classList.toggle('has-plan', !!preview);
    // Undo the last tap: for routes built from taps.
    byId('planundo').hidden = !((m === 'nodes' || m === 'point') && picked.length);
    var rev = byId('planrev');
    rev.hidden = !preview || m === 'target';
    rev.setAttribute('aria-pressed', reversed ? 'true' : 'false');
  }

  // The route name at the top of the sheet: the planner's name until you type your own.
  // Your own name is kept for the next plans; clear it to get the planner's name back.
  var rname = byId('routename');
  function typedName() { return rname.dataset.typed ? rname.value.trim() : ''; }
  function suggestName(v) { if (!typedName()) rname.value = v; }
  rname.addEventListener('focus', function () { var el = this; setTimeout(function () { el.select(); }, 0); });
  rname.addEventListener('input', function () { this.dataset.typed = this.value.trim() ? '1' : ''; });
  rname.addEventListener('change', function () { if (!this.value.trim() && preview) this.value = preview.name; });
  rname.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); this.blur(); } });

  // What to do next, while there is no route yet.
  function emptyText() {
    byId('planresstats').textContent = { loop: 'Nog geen route', nodes: 'Tik knooppunten aan', point: 'Tik je bestemming aan', target: 'Tik je doel aan' }[mode()];
  }

  function dropPreview() {
    preview = null;
    resultLayer.clearLayers();
    if (routeLine) { routeLine = null; if (nodes.length) drawNodes(); }
    emptyText();
    byId('planresnote').hidden = true;
    showActions();
  }

  // Picks on the map. A shown plan stays until the new one replaces it (see autoPlan).
  function redraw() {
    pickLayer.clearLayers();
    var line = [];
    if (fromHere() && here) line.push([here.lat, here.lon]);
    picked.forEach(function (p, i) {
      line.push([p.lat, p.lon]);
      dot(p, i === picked.length - 1 ? accent : '#fff', p.ref || String(i + 1)).addTo(pickLayer);
    });
    if (line.length > 1 && mode() !== 'loop') L.polyline(line, { color: '#000', weight: 3, dashArray: '6 8' }).addTo(pickLayer);
    drawDirection();
    byId('planundo').hidden = !((mode() === 'nodes' || mode() === 'point') && picked.length);
    searchFor();
    // The list of taps with "Wissen": only where you tap several points. The start has its own control.
    byId('plansum').hidden = !((mode() === 'nodes' || mode() === 'point') && picked.length);
    var n = picked.length, s = start();
    byId('plansummary').textContent =
      mode() === 'loop' ? (s ? 'Vertrek: ' + (s.ref ? 'knooppunt ' + s.ref : s === here ? 'jouw locatie' : 'gekozen punt') : 'Kies een vertrekpunt.')
        : mode() === 'nodes' ? (n ? 'Knooppunten: ' + picked.map(function (p) { return p.ref; }).join(' › ') : 'Nog geen knooppunten gekozen.')
          : mode() === 'target' ? (n ? 'Doel gekozen.' : 'Nog geen doel.')
            : (n ? n + (n === 1 ? ' punt' : ' punten') + ' gekozen.' : 'Nog geen bestemming.');
  }

  // The search on the map: only where it does something, and it says what it is for.
  function searchFor() {
    var m = mode(), form = byId('plansearch'), what = ownPending ? 'Zoek het adres van je stop'
      : m === 'target' ? 'Zoek je doel'
        : m === 'nodes' ? 'Zoek een plaats'
          : m === 'point' ? (fromHere() || picked.length ? 'Zoek je bestemming' : 'Zoek je vertrekpunt')
            : fromHere() ? '' : 'Zoek je vertrekpunt';
    form.hidden = !what;
    if (!what) byId('planresults').hidden = true;
    form.q.placeholder = what;
    form.q.setAttribute('aria-label', what || 'Zoeken');
  }

  // Round trip: a dashed line from the start in the chosen direction, as far as the loop reaches.
  function drawDirection() {
    var s = start(), d = val('dir');
    if (mode() !== 'loop' || !s || d === '') return;
    var reach = Number(val('km')) * 1000 / Math.PI;
    var b = Number(d) * Math.PI / 180;
    var end = [s.lat + reach * Math.cos(b) / 111320, s.lon + reach * Math.sin(b) / (111320 * Math.cos(s.lat * Math.PI / 180))];
    L.polyline([[s.lat, s.lon], end], { color: '#000', weight: 2, dashArray: '4 8', opacity: 0.8, interactive: false }).addTo(pickLayer);
  }

  function start() { return fromHere() && here ? here : picked[0]; }

  function showMode() {
    var m = mode();
    // A plan still on its way belongs to the old mode: drop it, or it would zoom the map away.
    reqNo++; root.classList.remove('busy'); reversed = false;
    byId('planerror').hidden = true;
    root.querySelectorAll('[data-for]').forEach(function (x) { x.hidden = x.dataset.for !== m; });
    hint(HINTS[m]);
    if ((m === 'loop' || m === 'target') && picked.length > 1) picked = picked.slice(-1);
    if (m === 'target' && picked.some(function (p) { return p.ref; })) picked = [];
    if (m === 'point' && picked.some(function (p) { return p.ref; })) picked = [];
    if (m === 'nodes' && picked.some(function (p) { return !p.ref; })) picked = [];
    // A target needs no start; junctions start at the first one you tap, unless you start from here.
    byId('fromField').hidden = m === 'target';
    byId('fromPickLabel').textContent = m === 'nodes' ? 'Vanaf 1e knooppunt' : 'Ander vertrekpunt';
    // Sport only matters where the profile is not set by the network.
    byId('sportField').hidden = m === 'target' || (m === 'loop' && loopType() !== 'road') || m === 'nodes';
    byId('surfaceField').hidden = m === 'target';
    byId('surfaceHint').hidden = m === 'target';
    kmRange();
    if (!preview) emptyText();
    // Junctions are only shown from zoom 12: go there at once instead of asking to zoom in.
    if (m === 'nodes' && map.getZoom() < 12) {
      var c = start() || (here ? here : null);
      if (c) map.setView([c.lat, c.lon], 13); else map.setZoom(13);
    }
    if (currentNet()) loadNodes(); else { nodeLayer.clearLayers(); netLayer.clearLayers(); netKey = ''; nodes = []; }
    if (typeof drawStops === 'function') { closeCard(); drawStops(); }
    redraw();
    showActions();
    autoPlan();
  }

  // --- length slider ---
  var km = byId('km');
  function kmRange() {
    var walk = (mode() === 'loop' && loopType() === 'rwn') || val('sport') === 'walk';
    km.max = walk ? 60 : 150;
    if (Number(km.value) > Number(km.max)) km.value = km.max;
    kmShow();
  }
  function kmShow() {
    byId('kmOut').textContent = km.value + ' km';
    km.style.setProperty('--fill', ((km.value - km.min) / (km.max - km.min) * 100) + '%');
  }
  km.addEventListener('input', function () { kmShow(); redraw(); });
  km.addEventListener('change', autoPlan);
  // Wanted share of unpaved road.
  var unp = byId('unpaved');
  function unpShow() {
    byId('unpavedOut').textContent = unp.value + '%';
    unp.style.setProperty('--fill', unp.value + '%');
  }
  unp.addEventListener('input', unpShow);
  unpShow();

  // --- my location ---
  function locate() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(function (pos) {
      here = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      if (hereMarker) hereMarker.remove();
      hereMarker = L.circleMarker([here.lat, here.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#000', fillOpacity: 1 })
        .bindTooltip('Jij').addTo(map);
      if (!picked.length) map.setView([here.lat, here.lon], 13);
      redraw();
      autoPlan();
    }, function () {
      // No location: start from a point instead, and say so.
      setVal('from', 'pick'); redraw();
      hint('Je locatie is niet beschikbaar. Zoek je vertrekpunt of tik het aan op de kaart.');
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  // --- junctions ---
  var loadTimer = null;
  function loadNodes() {
    clearTimeout(loadTimer);
    loadTimer = setTimeout(function () {
      if (!currentNet()) return;
      loadNetwork();
      if (map.getZoom() < 12) { nodeLayer.clearLayers(); hint('Zoom verder in om de knooppunten te zien.'); return; }
      // A margin around the view, so panning shows junctions at once; only the newest answer counts.
      var b = map.getBounds().pad(0.25), my = ++nodeReq;
      var q = new URLSearchParams({ net: currentNet(), s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() });
      fetch('/plannen/knooppunten?' + q, { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (list) {
        if (my !== nodeReq) return;
        if (list.error) { hint(list.error); return; }
        nodes = list;
        hint(HINTS[mode()]);
        drawNodes();
      }).catch(function () { if (my === nodeReq) hint('Knooppunten ophalen lukte niet.'); });
    }, 400);
  }
  var nodeReq = 0, routeLine = null;

  // Junctions on the planned route stand out (white, number); the others step back (small, grey,
  // number only when zoomed in) but can still be tapped. Without a route all are shown in full.
  function onRoute(n) {
    if (!routeLine) return false;
    for (var i = 0; i < routeLine.length; i += 2) {
      var p = routeLine[i], dy = (p[0] - n.lat) * 111320, dx = (p[1] - n.lon) * 111320 * 0.64;
      if (dx * dx + dy * dy < 900) return true;        // within ~30 m
    }
    return false;
  }
  function drawNodes() {
    nodeLayer.clearLayers();
    var dimAll = !!routeLine, labels = map.getZoom() >= 14;
    nodes.forEach(function (n) {
      var on = !dimAll || onRoute(n);
      var m = L.circleMarker([n.lat, n.lon], on
        ? { radius: 17, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1, pane: 'dots', renderer: dotRenderer }
        : { radius: labels ? 12 : 7, color: '#000', weight: 1.5, fillColor: '#9a9a9a', fillOpacity: 0.7, pane: 'dots', renderer: dotRenderer });
      if (on || labels) m.bindTooltip(n.ref, { permanent: true, direction: 'center', className: on ? 'node' : 'node dim' });
      m.on('click', function () {
        var p = { lat: n.lat, lon: n.lon, ref: n.ref };
        if (mode() === 'loop') { picked = [p]; setVal('from', 'pick'); } else picked.push(p);
        syncRefs(); redraw(); autoPlan();
      }).addTo(nodeLayer);
    });
  }
  map.on('zoomend', function () { if (routeLine && nodes.length) drawNodes(); });
  // The signposted links, so you can see which junctions connect.
  var netKey = '';
  function loadNetwork() {
    var net = currentNet();
    if (!net || map.getZoom() < 12) { netLayer.clearLayers(); netKey = ''; return; }
    var b = map.getBounds().pad(0.2);
    var key = net + map.getZoom() + b.toBBoxString();
    if (key === netKey) return;
    netKey = key;
    var q = new URLSearchParams({ net: net, s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() });
    fetch('/plannen/netwerk?' + q, { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (res) {
      if (key !== netKey) return;
      netLayer.clearLayers();
      (res.lines || []).forEach(function (l) {
        // Grey, so the planned route (lime) stands out on top of it.
        L.polyline(l, { color: '#8a8a8a', weight: 3, opacity: 0.9, interactive: false, pane: 'network', renderer: netRenderer }).addTo(netLayer);
      });
    }).catch(function () {});
  }

  function syncRefs() { $('input[name=refs]').value = picked.map(function (p) { return p.ref; }).join(' '); }

  // Typed numbers: each one is the nearest junction with that number to the previous one.
  function refsTyped() {
    var refs = $('input[name=refs]').value.split(/[^0-9A-Za-z]+/).filter(Boolean);
    var prev = start() || { lat: map.getCenter().lat, lon: map.getCenter().lng };
    var out = [];
    refs.forEach(function (ref) {
      var best = null, bd = Infinity;
      nodes.forEach(function (n) {
        if (n.ref !== ref) return;
        var d = Math.pow(n.lat - prev.lat, 2) + Math.pow((n.lon - prev.lon) * Math.cos(prev.lat * Math.PI / 180), 2);
        if (d < bd) { bd = d; best = n; }
      });
      if (best) { out.push({ lat: best.lat, lon: best.lon, ref: ref }); prev = best; }
    });
    picked = out;
    redraw(); autoPlan();
  }

  map.on('click', function (e) {
    var m = mode();
    if (takeOwnTap(e)) return;                      // "Eigen stop": this tap marks the stop
    if (!byId('poicard').hidden) { closeCard(); return; }   // a tap beside an open card only closes it
    if (m === 'nodes') return;                      // junctions are picked by tapping them
    var p = { lat: e.latlng.lat, lon: e.latlng.lng };
    byId('plansearch').q.value = '';                 // a tapped point replaces a searched one
    byId('planresults').hidden = true;
    if (m === 'loop') { picked = [p]; setVal('from', 'pick'); }
    else if (m === 'target') picked = [p];
    else picked.push(p);
    redraw(); autoPlan();
  });

  // --- address search ---
  // While typing: suggestions (Photon). "Zoek" or Enter without a highlighted suggestion: the
  // full search (Nominatim). With "Eigen stop" on, the chosen address becomes the stop.
  var results = byId('planresults'), sform = byId('plansearch');
  var sugTimer = null, sugReq = 0, sugList = [], sugAt = -1;
  function short(name) { return name.split(',').slice(0, 2).join(',').trim(); }
  function choose(r) {
    clearTimeout(sugTimer); sugReq++;
    results.hidden = true; sugList = []; sugAt = -1;
    sform.q.blur();
    map.setView([r.lat, r.lon], Math.max(map.getZoom(), 15));
    if (ownPending) {
      sform.q.value = '';
      stopOwnPending();
      openCard({ lat: r.lat, lon: r.lon, kind: 'own', name: short(r.name).slice(0, 60), fresh: true });
      return;
    }
    sform.q.value = short(r.name);
    var p = { lat: r.lat, lon: r.lon };
    var m = mode();
    if (m === 'nodes') return;                      // just show the place; junctions are tapped
    if (m === 'loop') { picked = [p]; setVal('from', 'pick'); }
    else if (m === 'target') picked = [p];
    else picked.push(p);
    if (m === 'target') suggestName(short(r.name));
    redraw(); autoPlan();
  }
  function showList(list, empty) {
    results.innerHTML = '';
    sugAt = -1;
    if (!list.length) { results.hidden = !empty; if (empty) { results.innerHTML = '<li class="muted"></li>'; results.firstChild.textContent = empty; } return; }
    list.forEach(function (r, i) {
      var li = document.createElement('li');
      var a = document.createElement('button');
      a.type = 'button'; a.className = 'linkbtn'; a.textContent = r.name; a.tabIndex = -1;
      a.id = 'plansug' + i; a.setAttribute('role', 'option');
      // Keep the focus in the box on press, or its blur would close the list before the click.
      a.addEventListener('mousedown', function (e) { e.preventDefault(); });
      a.addEventListener('click', function () { choose(r); });
      li.appendChild(a); results.appendChild(li);
    });
    results.hidden = false;
  }
  function mark(i) {
    var items = results.querySelectorAll('button');
    if (!items.length) return;
    sugAt = (i + items.length) % items.length;
    items.forEach(function (b, j) { b.classList.toggle('on', j === sugAt); });
    sform.q.setAttribute('aria-activedescendant', items[sugAt].id);
    items[sugAt].scrollIntoView({ block: 'nearest' });
  }
  sform.q.setAttribute('role', 'combobox');
  sform.q.setAttribute('aria-autocomplete', 'list');
  sform.q.setAttribute('aria-controls', 'planresults');
  results.setAttribute('role', 'listbox');
  sform.q.addEventListener('input', function () {
    clearTimeout(sugTimer);
    var q = this.value.trim(), my = ++sugReq;
    sform.q.removeAttribute('aria-activedescendant');
    if (q.length < 3) { sugList = []; showList([]); return; }
    sugTimer = setTimeout(function () {
      var c = map.getCenter();
      fetch('/plannen/suggesties?' + new URLSearchParams({ q: q, lat: c.lat, lon: c.lng, z: map.getZoom() }), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); }).then(function (list) {
          if (my !== sugReq || !Array.isArray(list)) return;
          sugList = list; showList(list);
        }).catch(function () { /* no suggestions: "Zoek" still works */ });
    }, 250);
  });
  sform.q.addEventListener('keydown', function (e) {
    if (results.hidden || !sugList.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); mark(sugAt + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(sugAt - 1); }
    else if (e.key === 'Enter' && sugAt >= 0) { e.preventDefault(); choose(sugList[sugAt]); }
    else if (e.key === 'Escape') { results.hidden = true; sugAt = -1; }
  });
  sform.q.addEventListener('blur', function () {
    setTimeout(function () { if (sugList.length && document.activeElement !== sform.q) results.hidden = true; }, 150);
  });
  sform.q.addEventListener('focus', function () { if (sugList.length) results.hidden = false; });
  sform.addEventListener('submit', function (e) {
    e.preventDefault();
    clearTimeout(sugTimer); sugReq++; sugList = [];
    var q = this.q.value.trim();
    if (q.length < 3) return;
    var b = map.getBounds();
    showList([], 'Zoeken…');
    fetch('/plannen/zoek?' + new URLSearchParams({ q: q, s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() }), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); }).then(function (list) {
        if (list.error || !list.length) { showList([], list.error || 'Niets gevonden.'); return; }
        showList(list);
        if (list.length === 1) choose(list[0]);
      }).catch(function () { showList([], 'Zoeken lukte niet.'); });
  });
  map.on('moveend', function () { if (currentNet()) loadNodes(); });

  // --- choices ---
  root.addEventListener('change', function (e) {
    var n = e.target.name;
    if (n === 'mode') { showMode(); return; }
    if (n === 'loopType') {
      if (loopType() !== 'road') setVal('sport', loopType() === 'rwn' ? 'walk' : 'bike');
      if (picked.some(function (p) { return p.ref; })) picked = [];
      showMode(); return;
    }
    if (n === 'net') { setVal('sport', val('net') === 'rwn' ? 'walk' : 'bike'); picked = []; syncRefs(); showMode(); return; }
    if (n === 'sport') { kmRange(); autoPlan(); return; }
    if (n === 'unpaved' || n === 'dir') { redraw(); autoPlan(); return; }
    if (n === 'from') {
      // From here: a round trip forgets the tapped start. Elsewhere: the search on the map asks for it.
      if (fromHere()) { if (mode() === 'loop') picked = []; locate(); }
      else if (mode() === 'loop' && !picked.length) hint('Zoek je vertrekpunt of tik het aan op de kaart.');
      redraw(); autoPlan(); return;
    }
    if (n === 'refs') refsTyped();
  });
  byId('planclear').addEventListener('click', function () { picked = []; syncRefs(); redraw(); autoPlan(); });
  byId('planundo').addEventListener('click', function () { picked.pop(); syncRefs(); redraw(); showActions(); autoPlan(); });
  // Options: one tap away, over the map on a phone, always open on a wide screen.
  function opts(open) {
    root.classList.toggle('opts-open', open);
    byId('planopts').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) byId('planoptsdone').focus(); else byId('planopts').focus();
  }
  byId('planopts').addEventListener('click', function () { opts(!root.classList.contains('opts-open')); });
  byId('planoptsdone').addEventListener('click', function () { opts(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && root.classList.contains('opts-open')) opts(false); });

  byId('plansave').addEventListener('click', function () {
    var btn = this, err = byId('planerror');
    if (!preview) return;
    err.hidden = true;
    btn.disabled = true; btn.textContent = 'Bewaren…';
    fetch('/plannen/bewaar', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf': csrf },
      body: JSON.stringify({ preview: preview.token, name: byId('routename').value.trim() }),
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res.id) { location.href = '/routes/' + res.id; return; }
      err.textContent = res.error || 'Bewaren lukte niet.'; err.hidden = false;
      btn.disabled = false; btn.textContent = 'Route bewaren';
    }).catch(function () {
      err.textContent = 'Geen verbinding met de server.'; err.hidden = false;
      btn.disabled = false; btn.textContent = 'Route bewaren';
    });
  });

  // --- places on the map (cafés, coffee, food) and stops (tussenstops) ---
  // Layers are switched on in the panel behind the layers button; the choice is remembered on
  // this device. A tapped place opens a card; "Tussenstop" makes the route pass it. "Eigen stop":
  // tap any spot and give it a name. Chosen stops stay on the map (white) with the layer off.
  var KIND = { cafe: 'Café', coffee: 'Koffie', food: 'Eten', own: 'Eigen stop' };
  var TYPE = { pub: 'café', bar: 'bar', biergarten: 'biertuin', cafe: 'koffiebar of tearoom', restaurant: 'restaurant', fast_food: 'frituur of snack', ice_cream: 'ijs' };
  var SHAPE = {
    cafe: 'M5 6h10v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM15 9h2.5a2.5 2.5 0 0 1 0 5H15M5 9.5h10',
    coffee: 'M4 10h12v4a6 6 0 0 1-6 6 6 6 0 0 1-6-6zM16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5c-1 1.4 1 2.6 0 4M12 3.5c-1 1.4 1 2.6 0 4',
    food: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-2.5 1.5-3.5 4-3.5 7v3H17',
    own: 'M5 21V4M5 4h12l-3 4 3 4H5',
  };
  var MAX_STOPS = 5, POI_ZOOM = 11;   // from zoom 11: thinned to what fits, zooming in shows more
  var stops = [];             // [{ lat, lon, name, kind, id? }] in the order chosen; the server orders them
  var layers = {};            // kind -> on
  try { layers = JSON.parse(localStorage.getItem('gvs-layers') || '{}') || {}; } catch (e) { layers = {}; }
  var poiLayer = L.layerGroup().addTo(map), stopLayer = L.layerGroup().addTo(map);
  var pois = [], poiReq = 0, poiTimer = null, ownPending = false, cardFor = null;

  function anyLayer() { return Object.keys(KIND).some(function (k) { return layers[k]; }); }
  function stopIndex(p) {
    for (var i = 0; i < stops.length; i++) {
      if ((p.id && stops[i].id === p.id) || (Math.abs(stops[i].lat - p.lat) < 1e-6 && Math.abs(stops[i].lon - p.lon) < 1e-6)) return i;
    }
    return -1;
  }
  function icon(kind, chosen, cycling) {
    return L.divIcon({
      className: 'poi' + (chosen ? ' chosen' : '') + (cycling ? ' cycling' : ''), iconSize: [30, 30], iconAnchor: [15, 15],
      html: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="' + SHAPE[kind] + '"/></svg>',
    });
  }
  function placeMarker(p, chosen) {
    return L.marker([p.lat, p.lon], { icon: icon(p.kind, chosen, p.cycling), keyboard: true, title: p.name || KIND[p.kind], riseOnHover: true })
      .on('click', function () { openCard(p); });
  }
  // Only markers that do not cover another one (34 px apart on screen); cyclists' cafés and
  // named places first. Redrawn on zoom, so zooming in shows the ones that were hidden.
  function drawPois() {
    poiLayer.clearLayers();
    var kept = [], list = pois.filter(function (p) { return layers[p.kind] && stopIndex(p) < 0; });
    list.sort(function (a, b) { return (b.cycling - a.cycling) || (!!b.name - !!a.name); });
    list.forEach(function (p) {
      var pt = map.latLngToContainerPoint([p.lat, p.lon]);
      for (var i = 0; i < kept.length; i++) if (Math.abs(kept[i].x - pt.x) < 34 && Math.abs(kept[i].y - pt.y) < 34) return;
      kept.push(pt);
      placeMarker(p, false).addTo(poiLayer);
    });
  }
  map.on('zoomend', function () { if (pois.length) drawPois(); });
  function drawStops() {
    stopLayer.clearLayers();
    stops.forEach(function (s) { placeMarker(s, true).addTo(stopLayer); });
    var list = byId('planstops');
    list.innerHTML = '';
    list.hidden = !stops.length || mode() === 'target';
    stops.forEach(function (s, i) {
      var li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.className = 'small chip';
      b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="' + SHAPE[s.kind] + '"/></svg>';
      var t = document.createElement('span'); t.textContent = s.name; b.appendChild(t);
      var x = document.createElement('span'); x.className = 'x'; x.setAttribute('aria-hidden', 'true'); x.textContent = '✕'; b.appendChild(x);
      b.setAttribute('aria-label', s.name + ' als tussenstop weghalen');
      b.addEventListener('click', function () { stops.splice(i, 1); stopsChanged(); });
      li.appendChild(b); list.appendChild(li);
    });
  }
  function stopsChanged() {
    closeCard(); drawStops(); drawPois(); autoPlan();
  }
  function loadPois() {
    clearTimeout(poiTimer);
    poiTimer = setTimeout(function () {
      if (!anyLayer()) { pois = []; drawPois(); return; }
      if (map.getZoom() < POI_ZOOM) { pois = []; drawPois(); if (!preview) hint('Zoom verder in om de plekken te zien.'); return; }
      var b = map.getBounds().pad(0.15), my = ++poiReq;
      var kinds = Object.keys(KIND).filter(function (k) { return layers[k]; }).join(',');
      // About one place per 44 px square of the (padded) view, so the markers do not overlap.
      var size = map.getSize(), fit = Math.round((size.x * 1.3 / 44) * (size.y * 1.3 / 44));
      var q = new URLSearchParams({ kinds: kinds, s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast(), limit: fit });
      fetch('/plannen/plekken?' + q, { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (res) {
        if (my !== poiReq) return;
        if (res.error) { hint(res.error); return; }
        pois = res.pois || [];
        if (byId('planhint').textContent === 'Zoom verder in om de plekken te zien.') hint(HINTS[mode()]);
        drawPois();
      }).catch(function () { if (my === poiReq) hint('Plekken ophalen lukte niet.'); });
    }, 300);
  }
  map.on('moveend', loadPois);

  function setLayer(kind, on) {
    layers[kind] = on;
    try { localStorage.setItem('gvs-layers', JSON.stringify(layers)); } catch (e) { /* private mode: not remembered */ }
    root.querySelectorAll('[data-layer]').forEach(function (b) { b.setAttribute('aria-pressed', layers[b.dataset.layer] ? 'true' : 'false'); });
    byId('layerbtn').classList.toggle('on', anyLayer());
    if (on && map.getZoom() < POI_ZOOM) map.setZoom(POI_ZOOM); else loadPois();
  }
  byId('layerbtn').addEventListener('click', function () {
    var p = byId('layerpanel'), open = p.hidden;
    p.hidden = !open; this.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  root.querySelectorAll('[data-layer]').forEach(function (b) {
    b.addEventListener('click', function () { setLayer(b.dataset.layer, !layers[b.dataset.layer]); });
  });
  // "Eigen stop": tap the spot on the map, or search its address in the box at the top.
  byId('ownstop').addEventListener('click', function () {
    if (ownPending) { stopOwnPending(); return; }
    ownPending = true;
    this.setAttribute('aria-pressed', 'true');
    byId('layerpanel').hidden = true; byId('layerbtn').setAttribute('aria-expanded', 'false');
    closeCard();
    searchFor();
    sform.q.value = ''; results.hidden = true;
    hint('Tik de plek van je stop aan, of zoek het adres.');
    sform.q.focus();
  });
  function stopOwnPending() {
    ownPending = false;
    byId('ownstop').setAttribute('aria-pressed', 'false');
    searchFor();
    hint(HINTS[mode()]);
  }
  // A tap while "Eigen stop" is on marks the spot instead of doing what the mode does.
  function takeOwnTap(e) {
    if (!ownPending) return false;
    stopOwnPending();
    results.hidden = true;
    openCard({ lat: e.latlng.lat, lon: e.latlng.lng, kind: 'own', name: '', fresh: true });
    return true;
  }

  // The name at the top of the card is filled in for you (the place's name, the address of a
  // tapped spot) and can be changed right there: tap it, type, Enter.
  var nameReq = 0;
  function openCard(p) {
    cardFor = p;
    var i = stopIndex(p), own = p.kind === 'own', fresh = !!p.fresh, input = byId('poiname');
    byId('poikind').textContent = own ? 'Eigen stop' : (TYPE[p.type] || KIND[p.kind]);
    input.value = i >= 0 ? stops[i].name : (p.name || (own ? '' : KIND[p.kind]));
    input.placeholder = own ? 'Eigen stop' : 'Zonder naam';
    input.dataset.typed = '';
    var info = [];
    if (p.cycling) info.push('Fietscafé');
    if (p.plain) info.push('Gewoon café, geen keten');
    if (p.food) info.push('Ook eten');
    if (p.hours) info.push('Open: ' + p.hours);
    if (!own) info.push('Volgens OpenStreetMap');
    byId('poiinfo').textContent = info.join(' · ');
    var btn = byId('poistop'), target = mode() === 'target';
    btn.hidden = target;
    btn.setAttribute('aria-pressed', i >= 0 ? 'true' : 'false');
    btn.textContent = i >= 0 ? 'Geen tussenstop' : fresh ? 'Stop toevoegen' : 'Tussenstop';
    btn.disabled = i < 0 && stops.length >= MAX_STOPS;
    if (btn.disabled) byId('poiinfo').textContent = 'Hooguit ' + MAX_STOPS + ' tussenstops.';
    byId('poitarget').hidden = !target;
    byId('poicard').hidden = false;
    // A tapped spot without a name: ask for the address and use it, unless you typed already.
    if (own && !input.value) {
      var my = ++nameReq;
      input.placeholder = 'Adres zoeken…';
      fetch('/plannen/adres?' + new URLSearchParams({ lat: p.lat, lon: p.lon }), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); }).then(function (res) {
          if (my !== nameReq || cardFor !== p) return;
          input.placeholder = 'Eigen stop';
          if (res && res.name && !input.dataset.typed) {
            p.name = res.name; input.value = res.name;
            var j = stopIndex(p);
            if (j >= 0 && stops[j].name === 'Eigen stop') { stops[j].name = res.name; drawStops(); autoPlan(); }
          }
        }).catch(function () { if (my === nameReq) input.placeholder = 'Eigen stop'; });
    }
  }
  function closeCard() { cardFor = null; nameReq++; byId('poicard').hidden = true; }
  function cardName() {
    var p = cardFor, v = byId('poiname').value.trim().slice(0, 60);
    return v || (p && p.kind === 'own' ? 'Eigen stop' : (p && (p.name || KIND[p.kind])) || 'Tussenstop');
  }
  byId('poiclose').addEventListener('click', closeCard);
  byId('poistop').addEventListener('click', function () {
    var p = cardFor;
    if (!p) return;
    var i = stopIndex(p);
    if (i >= 0) { stops.splice(i, 1); stopsChanged(); return; }
    if (stops.length >= MAX_STOPS) return;
    var s = { lat: p.lat, lon: p.lon, name: cardName(), kind: p.kind };
    if (p.id) s.id = p.id;
    stops.push(s);
    stopsChanged();
  });
  var nameInput = byId('poiname');
  // One tap selects the whole name, so typing replaces it at once.
  nameInput.addEventListener('focus', function () { var el = this; setTimeout(function () { el.select(); }, 0); });
  nameInput.addEventListener('input', function () { this.dataset.typed = '1'; });
  // A stop that is already chosen: renaming it is enough, no extra button.
  nameInput.addEventListener('change', function () {
    var i = cardFor ? stopIndex(cardFor) : -1;
    if (i >= 0) { stops[i].name = cardName(); drawStops(); autoPlan(); }
  });
  nameInput.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    var i = cardFor ? stopIndex(cardFor) : -1;
    if (i >= 0) { stops[i].name = cardName(); this.value = stops[i].name; drawStops(); autoPlan(); this.blur(); }
    else byId('poistop').click();
  });
  // In "Doel": a place can be the target itself.
  byId('poitarget').addEventListener('click', function () {
    var p = cardFor;
    if (!p) return;
    picked = [{ lat: p.lat, lon: p.lon }];
    if (p.name) suggestName(p.name);
    closeCard(); redraw(); autoPlan();
  });
  setLayer('cafe', !!layers.cafe);   // draw the buttons as remembered

  // --- planning ---
  var seed = 0, autoTimer = null, reqNo = 0, reversed = false;

  function points() {
    var pts = [];
    if (fromHere() && here && mode() !== 'target') pts.push([here.lat, here.lon]);
    picked.forEach(function (p) { pts.push([p.lat, p.lon]); });
    return pts;
  }
  // Replan by itself as soon as there is enough to plan with.
  function autoPlan() {
    clearTimeout(autoTimer);
    var m = mode(), n = points().length;
    if (m === 'target' || (!configured && needsOrs()) || (m === 'loop' ? n < 1 : n < 2)) { if (preview) dropPreview(); return; }
    autoTimer = setTimeout(function () { plan(); }, 350);
  }

  function plan() {
    var err = byId('planerror'), go = byId('plango');
    var m = mode(), pts = points();
    err.hidden = true;
    if (fromHere() && !here && m !== 'target') {
      err.textContent = 'Je locatie is nog niet bekend. Wacht even of kies "Ander vertrekpunt".'; err.hidden = false; return;
    }
    if (m === 'loop' || m === 'target' ? pts.length < 1 : pts.length < 2) {
      err.textContent = m === 'target' ? 'Kies een doel: tik op de kaart of zoek een adres.' : m === 'loop' ? 'Kies een vertrekpunt.' : m === 'nodes' ? 'Kies minstens twee knooppunten (of één, vanaf je locatie).' : 'Tik je bestemming aan op de kaart.';
      err.hidden = false; return;
    }
    var my = ++reqNo;
    root.classList.add('busy');
    go.disabled = true;
    byId('plansave').disabled = true;
    go.textContent = m === 'target' ? 'Bewaren…' : 'Bezig…';
    fetch('/plannen', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf': csrf },
      body: JSON.stringify({
        mode: m, sport: val('sport'), unpaved: Number(unp.value), points: m === 'loop' ? pts.slice(0, 1) : pts,
        km: Number(km.value), seed: seed, reverse: reversed, heading: m === 'loop' && val('dir') !== '' ? Number(val('dir')) : null,
        name: m === 'target' ? byId('routename').value.trim() : typedName(), net: currentNet() || undefined,
        refs: picked.map(function (p) { return p.ref; }).filter(Boolean),
        stops: m === 'target' ? [] : stops.map(function (s) { return { lat: s.lat, lon: s.lon, name: s.name, kind: s.kind, id: s.id }; }),
      }),
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (my !== reqNo) return;                     // a newer plan is on its way
      root.classList.remove('busy');
      if (res.id) { location.href = '/routes/' + res.id; return; }
      if (res.preview) {
        preview = { token: res.preview, name: res.name };
        if (!typedName()) byId('routename').value = res.name;
        resultLayer.clearLayers();
        var line = L.polyline(res.line, { color: '#000', weight: 9, opacity: 0.9 }).addTo(resultLayer);
        L.polyline(res.line, { color: accent, weight: 5 }).addTo(resultLayer);
        if (window.routeArrows) routeArrows(map, resultLayer, res.line, 'arrows');
        routeLine = res.line;
        if (nodes.length) drawNodes();
        // A round trip is always shown whole; otherwise zoom out only when the route does not
        // fit, so tapping junctions keeps its place on the map.
        map.invalidateSize();
        if (m === 'loop' || !map.getBounds().contains(line.getBounds())) map.fitBounds(line.getBounds(), { padding: [20, 20] });
        // Only what helps to decide: length and climbing. The junctions are on the map.
        byId('planresstats').textContent = (res.distanceM / 1000).toFixed(1).replace('.', ',') + ' km'
          + (res.ascentM >= 1 ? ' · ↑ ' + Math.round(res.ascentM) + ' m' : '');
        var note = byId('planresnote');
        // Only say something when the route leaves the signposted network.
        note.textContent = res.noLinks ? 'Volgt gewone wegen: geen officiële verbindingen in de kaartgegevens.'
          : res.offNetwork ? (res.offNetwork === 1 ? 'Eén stuk' : res.offNetwork + ' stukken') + ' buiten de knooppuntenroutes.' : '';
        // The unpaved share on the small line under it, before any network remark.
        var sft = surfaceText(res.surface);
        if (sft) note.textContent = sft + (note.textContent ? ' · ' + note.textContent : '');
        // The stops alone make a longer loop than asked: say so instead of a surprise.
        if (res.minKm) note.textContent = 'Minstens ' + res.minKm + ' km met deze tussenstops' + (note.textContent ? ' · ' + note.textContent : '');
        note.hidden = !note.textContent;
        showActions();
        return;
      }
      err.textContent = res.error || 'Plannen lukte niet.'; err.hidden = false;
      showActions();
    }).catch(function () {
      if (my !== reqNo) return;
      root.classList.remove('busy');
      err.textContent = 'Geen verbinding met de server.'; err.hidden = false;
      showActions();
    });
  }

  // Share of unpaved road, when the planner knows it (routes over ordinary roads).
  function surfaceText(sf) {
    if (!sf) return '';
    var all = sf.paved + sf.unpaved + sf.unknown;
    if (all < 100 || sf.unknown > all / 2) return '';   // mostly unknown: say nothing rather than a wrong number
    return Math.round(100 * sf.unpaved / all) + '% onverhard';
  }

  // --- departure direction: the compass dial ---
  var dial = byId('dial'), NAMES = ['N', 'NO', 'O', 'ZO', 'Z', 'ZW', 'W', 'NW'];
  function setDir(deg) {      // deg: 0..315 in steps of 45, or null for "Vrij"
    var inp = byId('dir'), v = deg === null ? '' : String(deg);
    dial.classList.toggle('set', deg !== null);
    if (deg !== null) dial.querySelector('.needle').style.transform = 'rotate(' + deg + 'deg)';
    byId('dirtext').textContent = deg === null ? 'Vrij' : NAMES[deg / 45];
    dial.setAttribute('aria-valuetext', deg === null ? 'Vrij' : NAMES[deg / 45]);
    if (deg !== null) dial.setAttribute('aria-valuenow', deg); else dial.removeAttribute('aria-valuenow');
    if (inp.value === v) return;
    inp.value = v;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function dirAt(e) {         // compass point under the finger, or null in the middle
    var r = dial.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
    if (Math.sqrt(x * x + y * y) < r.width * 0.22) return null;
    return (Math.round(((Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360 / 45) % 8) * 45;
  }
  var dialDown = null;
  dial.addEventListener('pointerdown', function (e) {
    dialDown = { dir: dirAt(e), moved: false, lock: e.target.closest('.lock') };
    dial.setPointerCapture(e.pointerId); e.preventDefault();
  });
  dial.addEventListener('pointermove', function (e) {
    if (!dialDown) return;
    var d = dirAt(e);
    if (d !== null && d !== dialDown.dir) { dialDown.moved = true; dialDown.dir = d; setDir(d); }
  });
  dial.addEventListener('pointerup', function (e) {
    if (!dialDown) return;
    var d = dialDown;
    dialDown = null;
    if (d.moved) return;
    // A tap: the lock or the middle frees the direction, elsewhere picks that compass point.
    setDir(d.lock ? null : dirAt(e));
  });
  dial.addEventListener('pointercancel', function () { dialDown = null; });
  dial.addEventListener('keydown', function (e) {
    var cur = byId('dir').value === '' ? null : Number(byId('dir').value);
    var step = { ArrowRight: 45, ArrowUp: 45, ArrowLeft: -45, ArrowDown: -45 }[e.key];
    if (step) { setDir(((cur === null ? (step > 0 ? -45 : 45) : cur) + step + 360) % 360); e.preventDefault(); }
    else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === '0') { setDir(null); e.preventDefault(); }
  });

  // The same route the other way round (the arrows on the line show which way).
  byId('planrev').addEventListener('click', function () { reversed = !reversed; clearTimeout(autoTimer); plan(); });

  byId('plango').addEventListener('click', function () {
    if (preview && mode() === 'loop') seed++;       // "Andere rondrit": same settings, another loop
    clearTimeout(autoTimer);
    plan();
  });

  showMode();
  if (fromHere()) locate();
  // The map's box is only final once the page is laid out (sticky header, phone bars).
  window.addEventListener('load', function () { map.invalidateSize(); });
  window.addEventListener('resize', function () { map.invalidateSize(); });
})();
