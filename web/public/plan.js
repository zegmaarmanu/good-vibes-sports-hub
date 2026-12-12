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
    root.classList.toggle('has-plan', !!preview);
    // Undo the last tap: for routes built from taps.
    byId('planundo').hidden = !((m === 'nodes' || m === 'point') && picked.length);
    var rev = byId('planrev');
    rev.hidden = !preview || m === 'target';
    rev.setAttribute('aria-pressed', reversed ? 'true' : 'false');
  }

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
    var m = mode(), form = byId('plansearch'), what =
      m === 'target' ? 'Zoek je doel'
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
  var results = byId('planresults');
  function choose(r) {
    results.hidden = true;
    byId('plansearch').q.value = r.name.split(',').slice(0, 2).join(',').trim();
    byId('plansearch').q.blur();
    map.setView([r.lat, r.lon], 14);
    var p = { lat: r.lat, lon: r.lon };
    var m = mode();
    if (m === 'nodes') return;                      // just show the place; junctions are tapped
    if (m === 'loop') { picked = [p]; setVal('from', 'pick'); }
    else if (m === 'target') picked = [p];
    else picked.push(p);
    if (m === 'target' && !$('input[name=name]').value) $('input[name=name]').value = r.name.split(',').slice(0, 2).join(',').trim();
    redraw(); autoPlan();
  }
  byId('plansearch').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = this.q.value.trim();
    if (q.length < 3) return;
    var b = map.getBounds();
    results.hidden = false;
    results.innerHTML = '<li class="muted">Zoeken…</li>';
    fetch('/plannen/zoek?' + new URLSearchParams({ q: q, s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() }), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); }).then(function (list) {
        results.innerHTML = '';
        if (list.error || !list.length) { results.innerHTML = '<li class="muted"></li>'; results.firstChild.textContent = list.error || 'Niets gevonden.'; return; }
        list.forEach(function (r) {
          var li = document.createElement('li');
          var a = document.createElement('button');
          a.type = 'button'; a.className = 'linkbtn'; a.textContent = r.name;
          a.addEventListener('click', function () { choose(r); });
          li.appendChild(a); results.appendChild(li);
        });
        if (list.length === 1) choose(list[0]);
      }).catch(function () { results.innerHTML = '<li class="muted">Zoeken lukte niet.</li>'; });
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
      body: JSON.stringify({ preview: preview.token, name: $('input[name=name]').value }),
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res.id) { location.href = '/routes/' + res.id; return; }
      err.textContent = res.error || 'Bewaren lukte niet.'; err.hidden = false;
      btn.disabled = false; btn.textContent = 'Route bewaren';
    }).catch(function () {
      err.textContent = 'Geen verbinding met de server.'; err.hidden = false;
      btn.disabled = false; btn.textContent = 'Route bewaren';
    });
  });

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
        name: $('input[name=name]').value, net: currentNet() || undefined,
        refs: picked.map(function (p) { return p.ref; }).filter(Boolean),
      }),
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (my !== reqNo) return;                     // a newer plan is on its way
      root.classList.remove('busy');
      if (res.id) { location.href = '/routes/' + res.id; return; }
      if (res.preview) {
        preview = { token: res.preview, name: res.name };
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
