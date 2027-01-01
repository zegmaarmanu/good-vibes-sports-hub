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
  var dragJustEnded = false;   // a dragged route was just let go: that release is no click
  var fineMq = window.matchMedia('(hover: hover) and (pointer: fine)');   // a mouse: the route can be dragged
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

  // Zoom buttons bottom left: the top of the map holds the map/list switch.
  var map = L.map(el, { zoomControl: false, preferCanvas: true }).setView([50.85, 4.35], 8);
  map.attributionControl.setPrefix(false);          // the credits on one line, clear of the zoom buttons
  L.control.zoom({ position: 'bottomleft' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://toerismevlaanderen.be/nl/cijfers/open-data" title="Knooppunten Vlaanderen: Toerisme Vlaanderen">Toerisme Vlaanderen</a>',
  }).addTo(map);

  var here = null, hereMarker = null;
  var picked = [];          // after the start: destinations, junctions or the target [{lat, lon, ref?}]
  var startPt = null;       // "Ander vertrekpunt": { lat, lon, name?, ref? }; "Mijn locatie" uses here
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

  // Two questions make the mode: a round trip or somewhere else (trip), and over what (via).
  // Somewhere else over junctions is "nodes", over roads "point"; only a compass is "target".
  var trip = function () { return val('trip'); };
  var via = function () { return val('via'); };
  var mode = function () {
    if (trip() === 'loop') return 'loop';
    if (byId('compass').checked) return 'target';
    return via() === 'road' ? 'point' : 'nodes';
  };
  var loopType = via;
  // Junction network shown on the map: in "Knooppunten", and in "Rondrit" over junctions.
  // Every visit starts without map layers (no junctions, no places): they are switched on per visit.
  var netShown = '';        // junction network switched on as a map layer ('rcn', 'rwn' or '')
  var currentNet = function () {
    var m = mode();
    if (m === 'nodes') return via();
    if (m === 'loop' && loopType() !== 'road') return loopType();
    return netShown || null;
  };
  var fromHere = function () { return val('from') === 'here'; };
  // Home, saved under Instellingen: a start choice, "Naar huis" and a house on the map.
  var home = root.dataset.home ? JSON.parse(root.dataset.home) : null;
  if (home) home.name = 'Thuis';
  var fromHome = function () { return !!home && val('from') === 'home'; };
  // Ordinary roads need openrouteservice; junction routes run on the own network copy.
  var needsOrs = function () { var m = mode(); return m === 'point' || (m === 'loop' && loopType() === 'road'); };

  var HINTS = {
    target: 'Tik op de kaart of zoek een adres. Geen route: op de watch wijst het kompas naar je doel.',
    point: 'Tik op de kaart om er een tussenstop van te maken.',
    loop: 'Tik op de kaart om er een tussenstop van te maken.',
    nodes: 'Tik de knooppunten aan in de volgorde van je tocht.',
  };
  function hint(t) { byId('planhint').textContent = t; }
  // The next thing to do: first the start, then (somewhere else) the end, then what the mode asks.
  function curHint() {
    return needStart() ? 'Tik je vertrekpunt aan op de kaart of zoek het hieronder.'
      : needEnd() ? 'Tik je eindpunt aan op de kaart of zoek het hieronder.' : HINTS[mode()];
  }

  function dot(p, fill, label) {
    var m = L.circleMarker([p.lat, p.lon], { radius: 9, color: '#000', weight: 2, fillColor: fill, fillOpacity: 1, pane: 'dots', renderer: dotRenderer });
    if (label) m.bindTooltip(label, { permanent: true, direction: 'top', className: 'pin' });
    return m;
  }

  var PIN = {
    start: '<path d="M9 6.5v11l9-5.5z" fill="currentColor"/>',
    end: '<path d="M5 21V3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M6 4h13v9H6z" fill="#fff" stroke="currentColor" stroke-width="1.6"/>'
      + '<path d="M6 4h3.3v3H6zM12.5 4h3.3v3h-3.3zM9.3 7h3.2v3H9.3zM15.8 7H19v3h-3.2zM6 10h3.3v3H6zM12.5 10h3.3v3h-3.3z" fill="currentColor"/>',
    home: '<path d="M3.5 11.5 12 4l8.5 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 10v10h4.5v-5.5h3V20H18V10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>',
    loop: '<path d="M19 12a7 7 0 1 1-2.05-4.95" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M19.5 3.5v5h-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  // The same pictures on the buttons as on the map: start, end (flag) and stop.
  function actIcon(what) {
    var d = what === 'stop' ? '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M5 21V4M5 4h12l-3 4 3 4H5"/>'
      : PIN[what].replace('fill="#fff"', 'style="fill:var(--paper)"');   // checks on the button's own colour
    return '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' + d + '</svg>';
  }
  var PIN_TITLE = { start: 'Start', end: 'Eindpunt', loop: 'Start en einde (rondrit)', home: 'Thuis' };
  function pin(p, kind, ref) {
    var m = L.marker([p.lat, p.lon], {
      icon: L.divIcon({ className: 'mk mk-' + kind, iconSize: [34, 34], iconAnchor: [17, 17],
        html: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">' + PIN[kind] + '</svg>' }),
      interactive: false, keyboard: false, zIndexOffset: 1000, title: PIN_TITLE[kind],
    });
    if (ref) m.bindTooltip(ref, { permanent: true, direction: 'top', offset: [0, -16], className: 'pin' });
    return m;
  }

  // A point the route goes via (tapped, searched or a junction): a clear numbered marker. Tap it:
  // what it is, and "Weghalen".
  function viaLabel(p, i) { return p.name || (p.ref ? 'Knooppunt ' + p.ref : 'Via-punt ' + (i + 1)); }
  function viaPin(p, i) {
    var m = L.marker([p.lat, p.lon], {
      icon: L.divIcon({ className: 'mk mk-via', iconSize: [32, 32], iconAnchor: [16, 16], html: '<b>' + esc(p.ref || String(i + 1)) + '</b>' }),
      keyboard: true, zIndexOffset: 900, title: viaLabel(p, i) + ' (tik om weg te halen)', riseOnHover: true,
    });
    if (p.name) m.bindTooltip(p.name, { permanent: true, direction: 'top', offset: [0, -16], className: 'pin' });
    m.on('click', function () {
      var box = document.createElement('div'); box.className = 'viapop';
      var t = document.createElement('b'); t.textContent = viaLabel(p, i);
      var sub = document.createElement('span'); sub.className = 'small muted'; sub.textContent = 'De route gaat via dit punt.';
      var del = document.createElement('button'); del.type = 'button'; del.className = 'small danger'; del.textContent = 'Weghalen';
      del.addEventListener('click', function () { map.closePopup(); removeVia(p); });
      box.appendChild(t); box.appendChild(sub); box.appendChild(del);
      L.popup({ offset: [0, -12], closeButton: true, className: 'viapopup' }).setLatLng([p.lat, p.lon]).setContent(box).openOn(map);
      del.focus();
    });
    return m;
  }
  function removeVia(p) {
    var i = picked.indexOf(p);
    if (i < 0) return;
    picked.splice(i, 1);
    redraw(); showActions(); autoPlan();
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // --- the plan shown on the map ---
  function showActions() {
    var m = mode(), go = byId('plango');
    byId('plansave').disabled = false;
    go.textContent = m === 'target' ? 'Doel bewaren' : preview ? (m === 'loop' ? 'Andere rondrit' : (m === 'point' || m === 'nodes') && toKm ? 'Andere route' : 'Opnieuw plannen') : 'Plan route';
    go.className = preview ? '' : 'primary';
    go.disabled = (!configured && needsOrs()) || (m !== 'target' && (needStart() || needEnd()));
    byId('plansave').hidden = !preview;
    var target = m === 'target' && picked.length;
    if (target && picked[0].name) suggestName(picked[0].name);   // the target's name, unless you typed one
    byId('routename').placeholder = m === 'target' ? 'Naam van je doel' : 'Naam van de route';
    root.classList.toggle('has-plan', !!preview);
    showStart(); showEnd();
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
    byId('planresstats').textContent = needEnd() ? 'Kies je eindpunt'
      : mode() === 'target' ? 'Alleen kompas' : 'Nog geen route';
  }

  function dropPreview() {
    preview = null;
    if (!typedName()) rname.value = '';            // the planner's name belonged to that route
    resultLayer.clearLayers();
    if (routeLine) { routeLine = null; if (nodes.length) drawNodes(); }
    emptyText();
    byId('planresnote').hidden = true;
    lastRes = null; renderList();
    showActions();
  }

  // Picks on the map. A shown plan stays until the new one replaces it (see autoPlan).
  function redraw() {
    pickLayer.clearLayers();
    // Start and end have their own icon; a round trip has one loop icon, start and end in one.
    var line = [], m = mode(), s = m === 'target' ? null : start();
    if (s) { line.push([s.lat, s.lon]); pin(s, m === 'loop' ? 'loop' : 'start', s.ref).addTo(pickLayer); }
    if (m !== 'loop') picked.forEach(function (p, i) {
      line.push([p.lat, p.lon]);
      if (i === picked.length - 1) pin(p, 'end', p.ref).addTo(pickLayer);
      else viaPin(p, i).addTo(pickLayer);
    });
    if (line.length > 1 && mode() !== 'loop') L.polyline(line, { color: '#000', weight: 3, dashArray: '6 8' }).addTo(pickLayer);
    drawDirection();
    byId('planundo').hidden = !((mode() === 'nodes' || mode() === 'point') && picked.length);
    searchFor();
    renderList();
    // The list of taps with "Wissen": only where you tap several points. The start has its own control.
    byId('plansum').hidden = !((mode() === 'nodes' || mode() === 'point') && picked.length);
    var n = picked.length;
    byId('plansummary').textContent =
      mode() === 'loop' ? (s ? 'Vertrek: ' + (s.ref ? 'knooppunt ' + s.ref : s === here ? 'jouw locatie' : 'gekozen punt') : 'Kies een vertrekpunt.')
        : mode() === 'nodes' ? (n ? 'Knooppunten: ' + picked.map(function (p) { return p.ref; }).join(' › ') : 'Nog geen knooppunten gekozen.')
          : mode() === 'target' ? (n ? 'Doel gekozen.' : 'Nog geen doel.')
            : (n ? n + (n === 1 ? ' punt' : ' punten') + ' gekozen.' : 'Nog geen bestemming.');
  }

  // The search on the map: only where it does something, and it says what it is for.
  function searchFor() {
    var m = mode(), form = byId('plansearch'), what = ownPending ? 'Zoek het adres van je stop'
      : needStart() ? 'Zoek je vertrekpunt'
        : needEnd() ? 'Zoek je eindpunt'
          : 'Zoek een adres of plek';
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

  function start() { return fromHome() ? home : fromHere() ? here : startPt; }
  // Step 1 is the start: until it is known, the map and the search pick it and the rest waits.
  function needStart() { return mode() !== 'target' && !fromHere() && !fromHome() && !startPt; }
  function hasStart() { return mode() === 'target' || !!start(); }
  function showStart() {
    var st = byId('startstatus'), s = start();
    root.classList.toggle('nostart', !hasStart());
    byId('startchange').hidden = mode() === 'target' || needStart();
    var t = mode() === 'target' ? ''
      : fromHome() ? 'Start: thuis'
      : fromHere() ? (here ? 'Start: jouw locatie' : 'Je locatie zoeken…')
        : s ? 'Start: ' + (s.name || (s.ref ? 'knooppunt ' + s.ref : 'gekozen punt'))
          : 'Tik je vertrekpunt aan op de kaart of zoek het hieronder.';
    // The same picture as on the map stands for "Start:" (the word stays for screen readers).
    var cap = function (x) { return x.charAt(0).toUpperCase() + x.slice(1); };
    st.innerHTML = /^Start: /.test(t) ? '<span class="sr">Start: </span>' + esc(cap(t.slice(7))) : esc(t);
    var ico = byId('startico'), kind = mode() === 'loop' ? 'loop' : 'start';
    ico.className = 'lineico mk mk-' + kind;
    ico.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18">' + PIN[kind] + '</svg>';
    showSetup();
    renderList();
  }
  function setStart(p) {
    startPt = { lat: p.lat, lon: p.lon, name: p.name || '', ref: p.ref };
    setVal('from', 'pick');
    hint(needEnd() ? 'Tik je eindpunt aan op de kaart of zoek het hieronder.' : HINTS[mode()]);
    redraw(); showActions(); autoPlan();
  }
  function setTrip(t) { setVal('trip', t); showMode(); }
  // Somewhere else: the end is the last point; points tapped after it go before it (via).
  function endPt() { var l = picked[picked.length - 1]; return trip() === 'to' && l ? l : null; }
  function needEnd() { return trip() === 'to' && !picked.length; }
  function setEnd(q) {
    picked = picked.filter(function (p) { return !p.end; });
    q.end = true;
    if (mode() === 'target') picked = [q]; else picked.push(q);
    if (q.name && mode() === 'target') suggestName(q.name);
  }
  function addVia(p) {
    var l = picked[picked.length - 1];
    if (l && l.end) picked.splice(picked.length - 1, 0, p); else picked.push(p);
  }
  function showEnd() {
    var e = endPt();
    byId('endchange').hidden = !e;
    byId('endstatus').innerHTML = trip() !== 'to' || needStart() ? ''
      : e ? '<span class="sr">Einde: </span>' + esc(e.name || (e.ref ? 'Knooppunt ' + e.ref : 'Gekozen punt'))
        : 'Waar ga je naartoe? Tik je eindpunt aan op de kaart of zoek het hieronder.';
    byId('endico').innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18">' + PIN.end + '</svg>';
    root.classList.toggle('noend', !!byId('endstatus').textContent && !e);
    var eh = byId('endhome');
    if (eh) eh.hidden = !(trip() === 'to' && !needStart() && !fromHome() && !(e && e.lat === home.lat && e.lon === home.lon));
    renderList();                                  // the list shows start and end too (desktop: with Wijzig)
  }

  function showMode() {
    var m = mode();
    // A plan still on its way belongs to the old mode: drop it, or it would zoom the map away.
    reqNo++; root.classList.remove('busy'); reversed = false;
    byId('planerror').hidden = true;
    root.querySelectorAll('[data-for]').forEach(function (x) { var f = x.dataset.for; x.hidden = f === 'to' ? trip() !== 'to' : f === 'len' ? !lenShown() : f !== m; });
    byId('dial').hidden = m !== 'loop' && m !== 'point' && m !== 'nodes';   // somewhere else: which side the route bends to
    byId('weerline').hidden = m !== 'loop';                                   // the weather only picks the way a round trip leaves
    hint(curHint());
    if (m === 'target' && picked.length > 1) picked = picked.slice(-1);
    // Sport only matters where the profile is not set by the network.
    byId('sportField').hidden = m === 'target';
    // "Over": the junctions that go with the sport, or ordinary roads.
    var walk = val('sport') === 'walk';
    root.querySelector('#viaField input[value=rcn]').parentNode.hidden = walk;
    root.querySelector('#viaField input[value=rwn]').parentNode.hidden = !walk;
    byId('viaField').hidden = m === 'target';
    byId('surfaceField').hidden = m === 'target';
    byId('surfaceHint').hidden = m === 'target';
    byId('climbField').hidden = m === 'target';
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
    setTimeout(function () { map.invalidateSize(); }, 0);   // the sheet may have changed height
  }

  // --- length slider ---
  // Round trip: how long the loop is. Somewhere else over roads: from the shortest way (left,
  // "kortste") to about three times as long, for a nicer or longer ride; the planner bends the
  // route out to one side. Shown once the shortest way is known; a new start or end starts short.
  var km = byId('km'), loopKm = null, toKm = 0, toShortKm = 0, toKey = '';
  // Somewhere else (over roads or junctions): a length from the shortest way up, and a direction.
  function isTo() { var m = mode(); return m === 'point' || m === 'nodes'; }
  function lenShown() { var m = mode(); return m === 'loop' || ((m === 'point' || m === 'nodes') && toShortKm > 0); }
  function kmRange() {
    if (mode() === 'point' || mode() === 'nodes') {
      if (loopKm === null) loopKm = Number(km.value);
      km.min = toShortKm || 1;
      km.max = Math.min(Math.max(Math.round(toShortKm * 3), toShortKm + 10), 300);
      km.value = toKm || km.min;
    } else {
      var walk = (mode() === 'loop' && loopType() === 'rwn') || val('sport') === 'walk';
      km.min = 3; km.max = walk ? 60 : 150;
      if (loopKm !== null) { km.value = loopKm; loopKm = null; }
      if (Number(km.value) > Number(km.max)) km.value = km.max;
    }
    kmShow();
  }
  function kmShow() {
    var shortest = isTo() && Number(km.value) <= Number(km.min);
    byId('kmOut').textContent = shortest ? 'Kortste' : km.value + ' km';
    km.style.setProperty('--fill', ((km.value - km.min) / ((km.max - km.min) || 1) * 100) + '%');
  }
  km.addEventListener('input', function () {
    if (isTo()) toKm = Number(km.value) <= Number(km.min) ? 0 : Number(km.value);
    kmShow(); redraw();
  });
  km.addEventListener('change', autoPlan);
  // Wanted share of unpaved road: Verhard 0, Gemengd 15, Veel onverhard 60 (%).

  // --- my location ---
  function locate() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(function (pos) {
      here = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      if (hereMarker) hereMarker.remove();
      hereMarker = L.circleMarker([here.lat, here.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#000', fillOpacity: 1 })
        .bindTooltip('Jij').addTo(map);
      if (fromHere()) map.setView([here.lat, here.lon], Math.max(map.getZoom(), 13));
      redraw(); showActions();
      autoPlan();
    }, function () {
      // No location: start from a point instead, and say so.
      setVal('from', 'pick'); redraw(); showActions();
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
        hint(curHint());
        drawNodes();
      }).catch(function () { if (my === nodeReq) hint('Knooppunten ophalen lukte niet.'); });
    }, 400);
  }
  var nodeReq = 0, routeLine = null;

  // Junctions on the planned route stand out (white, number); the others step back (small, grey,
  // number only when zoomed in) but can still be tapped. Without a route all are shown in full.
  // On the route: within ~30 m of the line itself (each segment, not only its points: on a long
  // straight stretch the points lie far apart and a junction sits between two of them).
  function onRoute(n) {
    if (!routeLine) return false;
    var kx = 111320 * Math.cos(n.lat * Math.PI / 180), ky = 111320;
    for (var i = 0; i < routeLine.length; i++) {
      var a = routeLine[i], b = routeLine[i + 1] || a;
      var ax = (a[1] - n.lon) * kx, ay = (a[0] - n.lat) * ky, bx = (b[1] - n.lon) * kx, by = (b[0] - n.lat) * ky;
      var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      var t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
      var x = ax + t * dx, y = ay + t * dy;
      if (x * x + y * y < 900) return true;
    }
    return false;
  }
  // Zoomed out the junctions would lie on top of each other: keep only those with room around
  // them on screen, the ones on the route first (they always stay). Zooming in shows more.
  function drawNodes() {
    nodeLayer.clearLayers();
    var dimAll = !!routeLine, labels = map.getZoom() >= 14, grid = {}, CELL = 40;
    var list = nodes.map(function (n) { return { n: n, on: !dimAll || onRoute(n), p: map.latLngToLayerPoint([n.lat, n.lon]) }; });
    if (dimAll) list.sort(function (a, b) { return b.on - a.on; });
    function room(x, gap, keep) {
      var cx = Math.floor(x.p.x / CELL), cy = Math.floor(x.p.y / CELL);
      for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) {
        var c = grid[(cx + i) + ',' + (cy + j)];
        if (c && !keep) for (var k = 0; k < c.length; k++) { var dx = c[k].x - x.p.x, dy = c[k].y - x.p.y; if (dx * dx + dy * dy < gap * gap) return false; }
      }
      (grid[cx + ',' + cy] = grid[cx + ',' + cy] || []).push(x.p);
      return true;
    }
    list.forEach(function (x) {
      var n = x.n, on = x.on;
      if (!room(x, on ? 38 : labels ? 30 : 18, dimAll && on)) return;
      var m = L.circleMarker([n.lat, n.lon], on
        ? { radius: 17, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1, pane: 'dots', renderer: dotRenderer, bubblingMouseEvents: false }
        : { radius: labels ? 12 : 7, color: '#000', weight: 1.5, fillColor: '#9a9a9a', fillOpacity: 0.7, pane: 'dots', renderer: dotRenderer, bubblingMouseEvents: false });
      // bubblingMouseEvents off: a tapped junction is not also a tap on the map (an extra stop).
      if (on || labels) m.bindTooltip(n.ref, { permanent: true, direction: 'center', className: on ? 'node' : 'node dim' });
      m.on('click', function () {
        if (dragJustEnded) return;                  // the dragged route was let go on this junction
        var p = { lat: n.lat, lon: n.lon, ref: n.ref, name: 'Knooppunt ' + n.ref };
        if (needStart() || mode() === 'loop') { setStart(p); return; }
        if (mode() !== 'nodes') { openCard({ lat: n.lat, lon: n.lon, ref: n.ref, kind: 'node', name: 'Knooppunt ' + n.ref }); return; }
        addVia(p);
        syncRefs(); redraw(); showActions(); autoPlan();
      }).addTo(nodeLayer);
    });
  }
  map.on('zoomend', function () { if (nodes.length) drawNodes(); });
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

  // --- drag the route with the mouse (desktop) ---
  // Press on the planned route and drag: a dashed bend follows the mouse. Let go on a junction
  // (junction routes) or anywhere (roads, round trips): the route then goes via that point, in
  // the place along the route where you took hold of it.
  function pointAlong(m) {
    var line = routeLine, acc = 0;
    if (m <= 0) return L.latLng(line[0][0], line[0][1]);
    for (var i = 1; i < line.length; i++) {
      var k = Math.cos(line[i][0] * Math.PI / 180);
      var dy = (line[i][0] - line[i - 1][0]) * 111320, dx = (line[i][1] - line[i - 1][1]) * 111320 * k, d = Math.sqrt(dx * dx + dy * dy);
      if (acc + d >= m) { var t = d ? (m - acc) / d : 0; return L.latLng(line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])); }
      acc += d;
    }
    var l = line[line.length - 1];
    return L.latLng(l[0], l[1]);
  }
  // The junction under the mouse: the nearest one within 30 px on screen.
  function nearNode(ll) {
    var pt = map.latLngToContainerPoint(ll), best = null, bd = 30 * 30;
    nodes.forEach(function (n) {
      var q = map.latLngToContainerPoint([n.lat, n.lon]), d = (q.x - pt.x) * (q.x - pt.x) + (q.y - pt.y) * (q.y - pt.y);
      if (d < bd) { bd = d; best = n; }
    });
    return best;
  }
  // Screen distance in px from a container point to the planned route, and where along it.
  function nearRoute(pt) {
    if (!routeLine) return null;
    var best = Infinity, bestLL = null, prev = null;
    for (var i = 0; i < routeLine.length; i++) {
      var q = map.latLngToContainerPoint(routeLine[i]);
      if (prev) {
        var dx = q.x - prev.x, dy = q.y - prev.y, l2 = dx * dx + dy * dy;
        var t = l2 ? Math.max(0, Math.min(1, ((pt.x - prev.x) * dx + (pt.y - prev.y) * dy) / l2)) : 0;
        var x = prev.x + t * dx - pt.x, y = prev.y + t * dy - pt.y, d = x * x + y * y;
        if (d < best) { best = d; bestLL = map.containerPointToLatLng([prev.x + t * dx, prev.y + t * dy]); }
      }
      prev = q;
    }
    return { px: Math.sqrt(best), ll: bestLL };
  }
  // The junctions lie on a layer above the route, so the map itself watches the mouse: pressed
  // within 8 px of the route, it takes hold of the route instead of moving the map.
  var dragMode = null, dragging = false;
  function routeDrag(line, m) { dragMode = fineMq.matches && m !== 'target' ? m : null; }
  map.on('mousemove', function (e) {
    var on = !!dragMode && !!routeLine && mode() === dragMode && nearRoute(e.containerPoint).px <= 8;
    el.classList.toggle('nearroute', on);
    if (on) el.title = dragMode === 'nodes' ? 'Sleep de route naar een ander knooppunt' : 'Sleep de route om ze via een ander punt te laten lopen';
    else if (el.title) el.title = '';
  });
  map.on('mousedown', function (e) {
    var m = dragMode;
    if (!m || dragging || e.originalEvent.button !== 0 || !routeLine || mode() !== m) return;
    var hit = nearRoute(e.containerPoint);
    if (!hit || hit.px > 8) return;
    dragging = true;                              // the map can report one press twice (canvas layers)
    map.dragging.disable();
    var start = hit.ll;
    var at = alongLine({ lat: start.lat, lon: start.lng }), len = lastRes ? lastRes.distanceM : 0;
    var span = Math.max(150, Math.min(600, len / 8));
    var a = pointAlong(at - span), b = pointAlong(at + span);
    var bend = null, dotm = null, target = null, to = start, moved = false, done = false;
    el.classList.add('dragroute');
    function move(ev) {
      var ll = map.mouseEventToLatLng(ev);
      if (!moved && map.latLngToContainerPoint(ll).distanceTo(e.containerPoint) < 6) return;
      if (!moved) {
        moved = true;
        // Lime dashes on a black casing: readable on the light and the dark map.
        bend = L.layerGroup([
          L.polyline([a, start, b], { color: '#000', weight: 7, opacity: 0.85, interactive: false }),
          L.polyline([a, start, b], { color: accent, weight: 4, dashArray: '8 8', interactive: false }),
        ]).addTo(map);
        dotm = L.circleMarker(start, { radius: 9, color: '#000', weight: 2, fillColor: accent, fillOpacity: 1, interactive: false }).addTo(map);
      }
      target = m === 'nodes' ? nearNode(ll) : null;
      to = target ? L.latLng(target.lat, target.lon) : ll;
      bend.eachLayer(function (l) { l.setLatLngs([a, to, b]); });
      dotm.setLatLng(to);
      dotm.setStyle({ fillColor: m === 'nodes' && !target ? '#9a9a9a' : accent });
    }
    function up() {
      if (done) return;
      done = true; dragging = false;
      document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
      if (bend) map.removeLayer(bend);
      if (dotm) map.removeLayer(dotm);
      map.dragging.enable();
      el.classList.remove('dragroute');
      if (!moved) return;                         // a plain click: as before (the map decides)
      dragJustEnded = true; setTimeout(function () { dragJustEnded = false; }, 50);
      dropOnRoute(m, at, to, target);
    }
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  });
  // Where a dragged route was let go: a junction (junction routes) or a stop, in route order.
  function dropOnRoute(m, at, ll, node) {
    if (m === 'nodes') {
      if (!node) { hint('Laat de route los op een knooppunt: ze loopt over knooppunten.'); return; }
      var i = 0;
      while (i < picked.length - 1 && alongLine(picked[i]) <= at) i++;
      picked.splice(i, 0, { lat: node.lat, lon: node.lon, ref: node.ref, name: 'Knooppunt ' + node.ref });
      syncRefs(); redraw(); showActions(); autoPlan();
      return;
    }
    if (stops.length >= MAX_STOPS) { hint('Hooguit ' + MAX_STOPS + ' tussenstops. Haal er eerst een weg.'); return; }
    var k = stops.length;
    if (stopsOrdered) { k = 0; while (k < stops.length && alongLine(stops[k]) <= at) k++; }
    tapStop({ lat: ll.lat, lon: ll.lng }, k);
  }

  map.on('click', function (e) {
    var m = mode();
    if (dragJustEnded) return;                      // the mouse let go of a dragged route
    if (takeOwnTap(e)) return;                      // "Eigen stop": this tap marks the stop
    if (!byId('poicard').hidden) { closeCard(); return; }   // a tap beside an open card only closes it
    var p = { lat: e.latlng.lat, lon: e.latlng.lng };
    if (needStart()) { setStart(p); nameStart(p); return; }   // step 1: the tap is the start
    byId('plansearch').q.value = '';                 // a tapped point replaces a searched one
    byId('planresults').hidden = true;
    // A round trip: the first tap was the start (and end); every next tap is a stop on the way.
    // The start moves only with "Wijzig" or a search.
    if (m === 'loop') { tapStop(p); return; }
    if (needEnd() || m === 'target') { setEnd(p); nameEnd(p); }   // step 2: the tap is the end
    else if (m === 'point') { tapStop(p); return; } // then, as in a round trip: a stop on the way
    else addVia(p);                                 // junctions: go via this point
    redraw(); showActions(); autoPlan();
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
    sform.q.value = '';
    var p = { lat: r.lat, lon: r.lon, name: short(r.name).slice(0, 60) };
    if (needStart()) { setStart(p); return; }
    if (needEnd()) { setEnd(p); redraw(); showActions(); autoPlan(); return; }
    // Otherwise show the place with what you can do with it: start, end or stop.
    openCard({ lat: r.lat, lon: r.lon, kind: 'place', name: p.name });
  }
  // What a found place or a card can be: the start, the end (or the target) or a stop.
  function tapStop(p, at) {
    if (stops.length >= MAX_STOPS) { hint('Hooguit ' + MAX_STOPS + ' tussenstops. Tik een stop aan om hem weg te halen.'); return; }
    var st = { lat: p.lat, lon: p.lon, name: 'Eigen stop', kind: 'own' };
    if (at >= 0 && at < stops.length) stops.splice(at, 0, st); else stops.push(st);
    stopsChanged();
    nameOwn(st);
  }
  // An own stop gets its address as the name, unless it was renamed in the meantime.
  function nameOwn(st) {
    var was = st.name;
    fetch('/plannen/adres?' + new URLSearchParams({ lat: st.lat, lon: st.lon }), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); }).then(function (res) {
        if (res && res.name && st.name === was && stops.indexOf(st) >= 0) { st.name = res.name.slice(0, 60); st.auto = true; drawStops(); renderList(); autoPlan(); }
      }).catch(function () {});
  }
  function act(what, p) {
    var m = mode(), q = { lat: p.lat, lon: p.lon, name: p.name || '', ref: p.ref };
    closeCard(); results.hidden = true; sugList = []; sform.q.value = '';
    if (what === 'start') { setStart(q); return; }
    if (what === 'end') {
      if (m === 'loop') { picked = []; setTrip('to'); }
      setEnd(q); syncRefs();
      redraw(); showActions(); autoPlan(); return;
    }
    if (what === 'stop') {
      if (stopIndex(p) >= 0 || stops.length >= MAX_STOPS) return;
      var s = { lat: p.lat, lon: p.lon, name: (p.name || 'Tussenstop').slice(0, 60), kind: KIND_STOP[p.kind] ? p.kind : 'own' };
      if (p.id) s.id = p.id;
      stops.push(s); stopsChanged();
    }
  }
  // An end tapped on the map gets its address as name, for the line "Einde: …".
  function nameEnd(p) {
    fetch('/plannen/adres?' + new URLSearchParams({ lat: p.lat, lon: p.lon }), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); }).then(function (res) {
        if (res && res.name && !p.name && picked.indexOf(p) >= 0) { p.name = res.name; showEnd(); if (mode() === 'target') suggestName(res.name); }
      }).catch(function () {});
  }
  // A start tapped on the map gets its address as name, for the line "Start: …".
  function nameStart(p) {
    fetch('/plannen/adres?' + new URLSearchParams({ lat: p.lat, lon: p.lon }), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); }).then(function (res) {
        if (res && res.name && startPt && startPt.lat === p.lat && startPt.lon === p.lon && !startPt.name) { startPt.name = res.name; showStart(); }
      }).catch(function () {});
  }
  function showList(list, empty) {
    results.innerHTML = '';
    sugAt = -1;
    if (!list.length) { results.hidden = !empty; if (empty) { results.innerHTML = '<li class="muted"></li>'; results.firstChild.textContent = empty; } return; }
    var acts = needStart() || needEnd() || ownPending ? [] : mode() === 'target' ? [['start', 'Start'], ['end', 'Eindpunt']] : [['start', 'Start'], ['end', 'Eindpunt'], ['stop', 'Tussenstop']];
    list.forEach(function (r, i) {
      var li = document.createElement('li');
      var a = document.createElement('button');
      a.type = 'button'; a.className = 'linkbtn'; a.textContent = r.name; a.tabIndex = -1;
      a.id = 'plansug' + i; a.setAttribute('role', 'option');
      // Keep the focus in the box on press, or its blur would close the list before the click.
      a.addEventListener('mousedown', function (e) { e.preventDefault(); });
      a.addEventListener('click', function () { choose(r); });
      li.appendChild(a);
      // Straight from the list: use it as start, end or stop.
      if (acts.length) {
        var row = document.createElement('div'); row.className = 'sugacts';
        acts.forEach(function (x) {
          var b = document.createElement('button');
          b.type = 'button'; b.className = 'small withico'; b.innerHTML = actIcon(x[0]); b.appendChild(document.createTextNode(x[1])); b.tabIndex = -1;
          b.disabled = x[0] === 'stop' && stops.length >= MAX_STOPS;
          b.addEventListener('mousedown', function (e) { e.preventDefault(); });
          b.addEventListener('click', function () { act(x[0], { lat: r.lat, lon: r.lon, name: short(r.name).slice(0, 60), kind: 'place' }); });
          row.appendChild(b);
        });
        li.appendChild(row);
      }
      results.appendChild(li);
    });
    results.hidden = false;
  }
  function mark(i) {
    var items = results.querySelectorAll('button[role=option]');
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
          var hq = q.toLowerCase();
          if (home && ('thuis'.indexOf(hq) === 0 || 'naar huis'.indexOf(hq) === 0 || hq === 'huis')) list = [{ name: 'Thuis', lat: home.lat, lon: home.lon }].concat(list);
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
    setTimeout(function () {
      if (document.activeElement === sform.q) return;
      if (sugList.length) results.hidden = true;
      searching(false);
    }, 150);
  });
  sform.q.addEventListener('focus', function () { searching(true); if (sugList.length) results.hidden = false; });
  // Phone, while you type: the sheet steps aside and the search sits at the top of the map, with
  // the suggestions under it; the keyboard then covers only the bottom of the map. Set on focus
  // (not on touch: the field would move away from under the finger).
  var phone = window.matchMedia('(max-width: 719px)');
  function searching(on) {
    if (!phone.matches || root.classList.contains('searching') === on) return;
    root.classList.toggle('searching', on);
    if (!on) window.scrollTo(0, 0);
    setTimeout(function () { map.invalidateSize(); }, 0);
  }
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
    if (n === 'trip' || n === 'compass') { showMode(); return; }
    if (n === 'via') {
      if (via() !== 'road') { setVal('sport', via() === 'rwn' ? 'walk' : 'bike'); setNetLayer(via()); }
      showMode(); return;
    }
    if (n === 'sport') {
      // On foot over the walking junctions, by bike over the cycling ones (ordinary roads stay).
      if (via() !== 'road') { setVal('via', val('sport') === 'walk' ? 'rwn' : 'rcn'); setNetLayer(via()); }
      showMode(); return;
    }
    if (n === 'surface' || n === 'climb' || n === 'dir') { redraw(); autoPlan(); return; }
    if (n === 'from') {
      // From here: a round trip forgets the tapped start. Elsewhere: the search on the map asks for it.
      if (fromHere()) locate();
      else if (fromHome()) map.setView([home.lat, home.lon], Math.max(map.getZoom(), 13));
      else if (!startPt) { hint('Tik je vertrekpunt aan op de kaart of zoek het hieronder.'); sform.q.focus(); }
      redraw(); showActions(); autoPlan(); return;
    }
    if (n === 'refs') refsTyped();
  });
  byId('endchange').addEventListener('click', function () {
    var e = endPt(); if (!e) return;
    picked.splice(picked.indexOf(e), 1); if (picked.length) picked[picked.length - 1].end = true;
    syncRefs(); if (preview) dropPreview();
    hint('Tik je eindpunt aan op de kaart of zoek het hieronder.');
    redraw(); showActions(); if (!phone.matches) sform.q.focus();
  });
  // Wijzig: a new start, searched or tapped on the map (also when it was your location or home).
  byId('startchange').addEventListener('click', function () {
    startPt = null; setVal('from', 'pick'); if (preview) dropPreview();
    hint(curHint());
    redraw(); showActions(); if (!phone.matches) sform.q.focus();
  });
  if (home) {
    byId('endhome').addEventListener('click', function () { act('end', home); });
    // The house on the map: tap it for start, end or stop.
    L.marker([home.lat, home.lon], {
      icon: L.divIcon({ className: 'mk mk-home', iconSize: [30, 30], iconAnchor: [15, 15],
        html: '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">' + PIN.home + '</svg>' }),
      title: 'Thuis', zIndexOffset: 500,
    }).on('click', function () { openCard({ lat: home.lat, lon: home.lon, kind: 'home', name: 'Thuis' }); }).addTo(map);
  }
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

  // Store the shown route; then go to its page (or, from the list, to its printable strip).
  function save(btn, after) {
    var err = byId('savebox').open ? byId('saveerror') : byId('planerror'), label = btn.textContent;
    if (!preview) return;
    err.hidden = true;
    btn.disabled = true; btn.textContent = 'Bewaren…';
    fetch('/plannen/bewaar', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf': csrf },
      body: JSON.stringify({ preview: preview.token, name: byId('routename').value.trim(), replace: edit && !saveNew ? edit.id : undefined }),
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res.id) { location.href = '/routes/' + res.id + (after || ''); return; }
      err.textContent = res.error || 'Bewaren lukte niet.'; err.hidden = false;
      btn.disabled = false; btn.textContent = label;
    }).catch(function () {
      err.textContent = 'Geen verbinding met de server.'; err.hidden = false;
      btn.disabled = false; btn.textContent = label;
    });
  }
  // "Route bewaren": first the name the planner made up (tap it to change it), then to the watch
  // or just save. In a browser without the app: save, or save as a GPX file.
  var saveAfter = '', inApp = document.body.classList.contains('inapp'), sbox = byId('savebox');
  if (!inApp) { byId('savewatch').textContent = 'Bewaren'; byId('saveonly').textContent = 'Bewaren als GPX'; }
  function openSave() {
    var target = mode() === 'target';
    if (!preview && !(target && picked.length)) return;
    if (!rname.value.trim() && preview) rname.value = preview.name;
    byId('savetitle').textContent = target ? 'Doel bewaren' : edit ? 'Route aanpassen' : 'Route bewaren';
    byId('saveerror').hidden = true;
    sbox.showModal();
  }
  function saveAs(btn, after) {
    if (mode() === 'target') { saveAfter = after; plan(); return; }
    save(btn, after);
  }
  byId('plansave').addEventListener('click', openSave);
  byId('savecancel').addEventListener('click', function () { sbox.close(); });
  sbox.addEventListener('click', function (e) { if (e.target === sbox) sbox.close(); });   // tap beside it
  byId('savewatch').addEventListener('click', function () { saveAs(this, inApp ? '?watch=1' : ''); });
  byId('saveonly').addEventListener('click', function () { saveAs(this, inApp ? '' : '?gpx=1'); });
  byId('savenew').addEventListener('click', function () { saveNew = true; save(this, ''); saveNew = false; });
  // Your answers to the first questions in one row under the search (phone); tap it to change them.
  function checkedText(name) {
    var i = document.querySelector('input[name="' + name + '"]:checked');
    return i && i.nextElementSibling ? i.nextElementSibling.textContent.replace(/\u00AD/g, '').trim() : '';
  }
  function showSetup() {
    var b = byId('setupsum');
    b.hidden = wzOpen;
    var st = byId('startstatus').textContent.replace(/^Start: /, '');
    byId('setupsumtext').textContent = [checkedText('trip'), checkedText('sport'), mode() === 'target' ? '' : st ? 'vanaf ' + (/^(Jouw locatie|Thuis)$/.test(st) ? st.toLowerCase() : st) : '']
      .filter(Boolean).join(' · ');
    b.setAttribute('aria-label', byId('setupsumtext').textContent + '. Tik om te wijzigen.');
  }
  byId('setupsum').addEventListener('click', function () { root.classList.remove('opts-open'); byId('planopts').setAttribute('aria-expanded', 'false'); openWizard(); });

  // --- the first questions ---
  // Round trip or somewhere, on foot or by bike, and where you start: one screen each. The
  // answers only count once all three are given; then the planner plans at once with the usual
  // settings (junctions of that sport, mixed surface, 30 km by bike or 8 km on foot).
  var wz = byId('wizard'), WZ_STEPS = ['trip', 'sport', 'from'], wzAt = 0, wzOpen = true, wzFirst = true, wzAns = {};
  var KM_DEFAULT = { bike: 30, walk: 8 };
  function wzShow(i) {
    wzAt = i;
    var step = WZ_STEPS[i], cur = wzAns[step];
    wz.querySelectorAll('.wzpane').forEach(function (p) { p.hidden = p.dataset.step !== step; });
    byId('wzstep').textContent = 'Vraag ' + (i + 1) + ' van ' + WZ_STEPS.length;
    var back = byId('wzback');
    back.hidden = i === 0 && wzFirst;               // the first time there is nothing to go back to
    back.textContent = i === 0 ? '‹ Terug naar de kaart' : '‹ Terug';
    wz.querySelectorAll('.wzpane:not([hidden]) .wzopt').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset[step] === cur ? 'true' : 'false');
    });
    var h = wz.querySelector('.wzpane:not([hidden]) h2');
    if (h) h.focus({ preventScroll: true });
  }
  function openWizard() {
    wzOpen = true; wzAns = { trip: trip(), sport: val('sport'), from: val('from') };
    closeCard(); map.closePopup(); setListView(false);
    root.classList.add('wz'); wz.hidden = false;
    clearTimeout(autoTimer); showSetup();
    wzShow(0);
  }
  function closeWizard() {
    wzOpen = false; root.classList.remove('wz'); wz.hidden = true;
    showSetup();
    setTimeout(function () { map.invalidateSize(); }, 0);
  }
  function wzDone() {
    var a = wzAns, sportChanged = wzFirst || a.sport !== val('sport'), fromBefore = val('from');
    setVal('trip', a.trip);
    setVal('sport', a.sport);
    if (sportChanged) {
      // Ordinary roads by default (junctions behind Opties); without openrouteservice: junctions.
      if (wzFirst) setVal('via', configured ? 'road' : a.sport === 'walk' ? 'rwn' : 'rcn');
      else if (via() !== 'road') setVal('via', a.sport === 'walk' ? 'rwn' : 'rcn');
      km.value = KM_DEFAULT[a.sport];
    }
    setVal('from', a.from);
    if (a.from === 'pick' && fromBefore !== 'pick') startPt = null;   // a new start: search it or tap it
    wzFirst = false;
    closeWizard();
    showMode();
    if (fromHere()) locate();
    else if (fromHome()) map.setView([home.lat, home.lon], Math.max(map.getZoom(), 13));
    else if (!startPt) hint('Tik je vertrekpunt aan op de kaart of zoek het hieronder.');
    if (!needStart() && needEnd()) hint('Tik je eindpunt aan op de kaart of zoek het hieronder.');
  }
  wz.addEventListener('click', function (e) {
    var b = e.target.closest('.wzopt');
    if (!b) return;
    var step = WZ_STEPS[wzAt];
    wzAns[step] = b.dataset[step];
    if (wzAt < WZ_STEPS.length - 1) wzShow(wzAt + 1); else wzDone();
  });
  byId('wzback').addEventListener('click', function () { if (wzAt > 0) wzShow(wzAt - 1); else if (!wzFirst) closeWizard(); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !wzOpen || wzFirst) return;
    if (wzAt > 0) wzShow(wzAt - 1); else closeWizard();
  });

  // --- places on the map (cafés, coffee, food) and stops (tussenstops) ---
  // Layers are switched on in the panel behind the layers button; the choice is remembered on
  // this device. A tapped place opens a card; "Tussenstop" makes the route pass it. "Eigen stop":
  // tap any spot and give it a name. Chosen stops stay on the map (white) with the layer off.
  var KIND = { cafe: 'Café', coffee: 'Koffie', food: 'Eten', smoke: 'Smokespot', own: 'Eigen stop' };
  var KIND_STOP = KIND;       // what the server keeps as a stop; a found address or a junction is "own"
  var KIND_LABEL = { place: 'Adres', node: 'Knooppunt', home: 'Jouw thuisadres' };
  var SEAT = { viewpoint: 'Smokespot · uitkijkpunt', picnic: 'Smokespot · picknicktafel', shelter: 'Smokespot · schuilhut', bench: 'Smokespot · bank' };
  var TYPE = { pub: 'café', bar: 'bar', biergarten: 'biertuin', cafe: 'koffiebar of tearoom', restaurant: 'restaurant', fast_food: 'frituur of snack', ice_cream: 'ijs' };
  var SHAPE = {
    cafe: 'M5 6h10v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM15 9h2.5a2.5 2.5 0 0 1 0 5H15M5 9.5h10',
    coffee: 'M4 10h12v4a6 6 0 0 1-6 6 6 6 0 0 1-6-6zM16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5c-1 1.4 1 2.6 0 4M12 3.5c-1 1.4 1 2.6 0 4',
    food: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-2.5 1.5-3.5 4-3.5 7v3H17',
    smoke: 'M3 13h18M5 13v6M19 13v6M5 9h14M5 5.5h14M7 5.5V13M17 5.5V13',
    own: 'M5 21V4M5 4h12l-3 4 3 4H5',
  };
  var MAX_STOPS = 5, POI_ZOOM = 11;   // from zoom 11: thinned to what fits, zooming in shows more
  var stops = [];             // [{ lat, lon, name, kind, id? }] in the order chosen; the server orders them
  var layers = {};            // kind -> on; all off at the start of a visit
  var poiLayer = L.layerGroup().addTo(map), stopLayer = L.layerGroup().addTo(map);
  var pois = [], poiReq = 0, poiTimer = null, ownPending = false, cardFor = null;

  function anyLayer() { return Object.keys(KIND).some(function (k) { return layers[k]; }); }
  function stopIndex(p) {
    for (var i = 0; i < stops.length; i++) {
      if ((p.id && stops[i].id === p.id) || (Math.abs(stops[i].lat - p.lat) < 1e-6 && Math.abs(stops[i].lon - p.lon) < 1e-6)) return i;
    }
    return -1;
  }
  function icon(kind, chosen, cycling, num) {
    return L.divIcon({
      className: 'poi' + (kind === 'smoke' ? ' smoke' : '') + (chosen ? ' chosen' : '') + (cycling ? ' cycling' : ''), iconSize: [30, 30], iconAnchor: [15, 15],
      html: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="' + SHAPE[kind] + '"/></svg>'
        + (num ? '<b class="num">' + num + '</b>' : ''),   // chosen stops: their place in the order
    });
  }
  function placeMarker(p, chosen, num) {
    return L.marker([p.lat, p.lon], { icon: icon(p.kind, chosen, p.cycling, num), keyboard: true, title: (num ? num + '. ' : '') + (p.name || KIND[p.kind]), riseOnHover: true })
      .on('click', function () { openCard(p); });
  }
  // Only markers that do not cover another one (34 px apart on screen); cyclists' cafés and
  // named places first. Redrawn on zoom, so zooming in shows the ones that were hidden.
  function drawPois() {
    poiLayer.clearLayers();
    var kept = [], list = pois.filter(function (p) { return layers[p.kind] && stopIndex(p) < 0; });
    list.sort(function (a, b) { return (b.cycling - a.cycling) || ((b.score || 0) - (a.score || 0)) || (!!b.name - !!a.name); });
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
    stops.forEach(function (s, i) {
      var mk = placeMarker(s, true, stops.length > 1 ? i + 1 : 0).addTo(stopLayer);
      // With a mouse an own stop can be dragged to another spot; it keeps its place in the order.
      if (s.kind === 'own' && fineMq.matches && mk.dragging) {
        mk.dragging.enable();
        mk.on('dragend', function () {
          var ll = mk.getLatLng();
          s.lat = ll.lat; s.lon = ll.lng;
          var named = s.auto || s.name === 'Eigen stop';
          stopsChanged();
          if (named) { s.name = 'Eigen stop'; nameOwn(s); }
        });
      }
    });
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
    if (stops.length < 2) stopsOrdered = false;     // nothing left to keep in order
    closeCard(); drawStops(); drawPois(); renderList(); autoPlan();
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
        if (byId('planhint').textContent === 'Zoom verder in om de plekken te zien.') hint(curHint());
        drawPois();
      }).catch(function () { if (my === poiReq) hint('Plekken ophalen lukte niet.'); });
    }, 300);
  }
  map.on('moveend', loadPois);

  function setLayer(kind, on) {
    layers[kind] = on;
    root.querySelectorAll('[data-layer]').forEach(function (b) { b.setAttribute('aria-pressed', layers[b.dataset.layer] ? 'true' : 'false'); });
    byId('layerbtn').classList.toggle('on', anyLayer() || !!netShown);
    if (on && map.getZoom() < POI_ZOOM) map.setZoom(POI_ZOOM); else loadPois();
  }
  byId('layerbtn').addEventListener('click', function () {
    var p = byId('layerpanel'), open = p.hidden;
    p.hidden = !open; this.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  root.querySelectorAll('[data-layer]').forEach(function (b) {
    b.addEventListener('click', function () { setLayer(b.dataset.layer, !layers[b.dataset.layer]); });
  });
  // Junction networks as a map layer, in every mode (one at a time). Tap a junction for its card.
  function setNetLayer(net, byUser) {
    netShown = net;
    root.querySelectorAll('[data-net]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.net === netShown ? 'true' : 'false'); });
    byId('layerbtn').classList.toggle('on', anyLayer() || !!netShown);
    if (currentNet()) { if (byUser && map.getZoom() < 12) map.setZoom(12); else loadNodes(); }
    else { nodeLayer.clearLayers(); netLayer.clearLayers(); netKey = ''; nodes = []; }
  }
  root.querySelectorAll('[data-net]').forEach(function (b) {
    b.addEventListener('click', function () { setNetLayer(netShown === b.dataset.net ? '' : b.dataset.net, true); });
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
    hint(curHint());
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
    byId('poikind').textContent = own ? 'Eigen stop' : (p.kind === 'smoke' && SEAT[p.type]) || (TYPE[p.type] || (p.source === 'kk' && p.type) || KIND[p.kind] || KIND_LABEL[p.kind] || 'Plek');
    input.value = i >= 0 ? stops[i].name : (p.name || (own ? '' : KIND[p.kind] || ''));
    input.placeholder = own ? 'Eigen stop' : 'Zonder naam';
    input.dataset.typed = '';
    var info = [];
    if (p.kind === 'smoke' && p.why) info.push(p.why);
    if (p.cycling && p.kind !== 'smoke') info.push('Fietscafé');
    if (p.plain) info.push('Gewoon café, geen keten');
    if (p.food) info.push('Ook eten');
    if (p.hours) info.push('Open: ' + p.hours);
    if (KIND[p.kind] && !own) info.push(p.source === 'kk' ? 'Volgens Kroeg & Karaf' : 'Volgens OpenStreetMap');
    var page = byId('poipage');
    page.hidden = !p.page;
    if (p.page) page.href = p.page;
    byId('poiinfo').textContent = info.join(' · ');
    var btn = byId('poistop'), target = mode() === 'target', s = start();
    btn.hidden = target;
    btn.setAttribute('aria-pressed', i >= 0 ? 'true' : 'false');
    btn.innerHTML = actIcon('stop'); btn.appendChild(document.createTextNode(i >= 0 ? 'Geen tussenstop' : 'Tussenstop'));
    btn.disabled = i < 0 && stops.length >= MAX_STOPS;
    if (btn.disabled) byId('poiinfo').textContent = 'Hooguit ' + MAX_STOPS + ' tussenstops.';
    var isStart = !!s && Math.abs(s.lat - p.lat) < 1e-6 && Math.abs(s.lon - p.lon) < 1e-6;
    var sb = byId('poistart');
    sb.hidden = target; sb.setAttribute('aria-pressed', isStart ? 'true' : 'false');
    byId('poiend').innerHTML = actIcon('end'); byId('poiend').appendChild(document.createTextNode(target ? 'Als doel' : 'Eindpunt'));
    // A chosen stop: its place in the order, one earlier or later (where the order is yours to choose).
    var ord = byId('poiorder'), canOrder = i >= 0 && canDrag();
    ord.hidden = !canOrder;
    if (canOrder) {
      byId('poiorderpos').textContent = 'Stop ' + (i + 1) + ' van ' + stops.length;
      byId('poiup').disabled = i === 0;
      byId('poidown').disabled = i === stops.length - 1;
    }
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
  function moveStop(i, d) {
    var to = i + d;
    if (i < 0 || to < 0 || to >= stops.length) return;
    stops.splice(to, 0, stops.splice(i, 1)[0]);
    stopsOrdered = true;
    stopsChanged();
  }
  ['poiup', 'poidown'].forEach(function (id, k) {
    byId(id).addEventListener('click', function () {
      var p = cardFor, i = p ? stopIndex(p) : -1;
      if (i < 0) return;
      p = stops[i];
      moveStop(i, k ? 1 : -1);
      openCard(p);                                    // stopsChanged closed it: show the new place
    });
  });
  byId('poistop').addEventListener('click', function () {
    var p = cardFor;
    if (!p) return;
    var i = stopIndex(p);
    if (i >= 0) { stops.splice(i, 1); stopsChanged(); return; }
    act('stop', withName(p));
  });
  function withName(p) { var q = {}; for (var k in p) q[k] = p[k]; q.name = cardName(); return q; }
  byId('poistart').addEventListener('click', function () { if (cardFor) act('start', withName(cardFor)); });
  byId('poiend').addEventListener('click', function () { if (cardFor) act('end', withName(cardFor)); });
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
  setLayer('cafe', false);   // draw the buttons: everything off
  setNetLayer(netShown || (via() !== 'road' ? via() : ''));   // a junction route: its network on the map

  // --- planning ---
  var seed = 0, autoTimer = null, waitTimer = null, reqNo = 0, reversed = false;

  function points() {
    var pts = [], m = mode(), s = m === 'target' ? null : start();
    if (s) pts.push([s.lat, s.lon]);
    if (m !== 'loop') picked.forEach(function (p) { pts.push([p.lat, p.lon]); });
    return pts;
  }
  // Replan by itself as soon as there is enough to plan with.
  function autoPlan() {
    clearTimeout(autoTimer);
    if (wzOpen || holdPlan) return;                  // first the questions; an opened route shows as saved
    var m = mode(), n = points().length;
    if (m === 'target' || (!configured && needsOrs()) || (m === 'loop' ? n < 1 : n < 2)) { if (preview) dropPreview(); return; }
    autoTimer = setTimeout(function () { plan(); }, 600);   // one plan per change of mind, not per step
  }

  function plan() {
    var err = byId('savebox').open ? byId('saveerror') : byId('planerror'), go = byId('plango');
    var m = mode(), pts = points();
    err.hidden = true;
    clearInterval(waitTimer);
    if (fromHere() && !here && m !== 'target') {
      err.textContent = 'Je locatie is nog niet bekend. Wacht even of kies "Ander vertrekpunt".'; err.hidden = false; return;
    }
    if (m === 'loop' || m === 'target' ? pts.length < 1 : pts.length < 2) {
      err.textContent = m === 'target' ? 'Kies een doel: tik op de kaart of zoek een adres.' : m === 'loop' ? 'Kies een vertrekpunt.' : m === 'nodes' ? 'Kies minstens twee knooppunten (of één, vanaf je locatie).' : 'Tik je bestemming aan op de kaart.';
      err.hidden = false; return;
    }
    // Somewhere else: another start, end, stop or sport starts again from the shortest way.
    var key = JSON.stringify([pts, stops.length, val('sport'), val('surface'), val('climb')]);
    if ((m === 'point' || m === 'nodes') && key !== toKey) { toKey = key; toKm = 0; toShortKm = 0; }
    var my = ++reqNo;
    root.classList.add('busy');
    go.disabled = true;
    byId('plansave').disabled = true;
    go.textContent = m === 'target' ? 'Bewaren…' : 'Bezig…';
    fetch('/plannen', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf': csrf },
      body: JSON.stringify({
        mode: m, sport: val('sport'), unpaved: Number(val('surface')), flat: val('climb') === 'flat', points: m === 'loop' ? pts.slice(0, 1) : pts,
        km: m === 'point' || m === 'nodes' ? toKm : Number(km.value), seed: seed, reverse: reversed, heading: (m === 'loop' || m === 'point' || m === 'nodes') && val('dir') !== '' ? Number(val('dir')) : null,
        name: m === 'target' ? byId('routename').value.trim() : typedName(), net: currentNet() || undefined,
        refs: (m === 'nodes' && start() && start().ref ? [start()].concat(picked) : picked).map(function (p) { return p.ref; }).filter(Boolean),
        // Dragged into an order in the list: keep it (riding order; reversed it is sent the other way).
        ordered: stopsOrdered && (m === 'point' || m === 'nodes' || m === 'loop'),
        stops: m === 'target' ? [] : (stopsOrdered && reversed ? stops.slice().reverse() : stops).map(function (s) { return { lat: s.lat, lon: s.lon, name: s.name, kind: s.kind, id: s.id }; }),
      }),
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (my !== reqNo) return;                     // a newer plan is on its way
      root.classList.remove('busy');
      if (res.id) { location.href = '/routes/' + res.id + saveAfter; return; }
      if (res.preview) { showPlan(res, m); return; }
      showActions();
      if (res.retryS) { planAgainIn(res.retryS, err, my); return; }
      err.textContent = res.error || 'Plannen lukte niet.'; err.hidden = false;
    }).catch(function () {
      if (my !== reqNo) return;
      root.classList.remove('busy');
      err.textContent = 'Geen verbinding met de server.'; err.hidden = false;
      showActions();
    });
  }

  // Too many routes in a minute: count down and plan by itself, unless something changes first.
  function planAgainIn(s, err, my) {
    var end = Date.now() + s * 1000;
    clearInterval(waitTimer);
    function tick() {
      if (my !== reqNo) { clearInterval(waitTimer); return; }
      var left = Math.ceil((end - Date.now()) / 1000);
      if (left <= 0) { clearInterval(waitTimer); plan(); return; }
      err.textContent = 'Even te veel routes na elkaar. Nieuwe poging over ' + left + ' s.'; err.hidden = false;
    }
    waitTimer = setInterval(tick, 1000); tick();
  }

  // A planned route on the map, with its length, notes and list (also a saved route opened to change it).
  function showPlan(res, m) {
        preview = { token: res.preview, name: res.name };
        if (!typedName()) byId('routename').value = res.name;
        resultLayer.clearLayers();
        var line = L.polyline(res.line, { color: '#000', weight: 9, opacity: 0.9 }).addTo(resultLayer);
        L.polyline(res.line, { color: accent, weight: 5, interactive: false }).addTo(resultLayer);
        if (window.routeArrows) routeArrows(map, resultLayer, res.line, 'arrows');
        routeLine = res.line;
        routeDrag(line, m);
        if (nodes.length) drawNodes();
        // A round trip is always shown whole; otherwise zoom out only when the route does not
        // fit, so tapping junctions keeps its place on the map.
        map.invalidateSize();
        if (m === 'loop' || !map.getBounds().contains(line.getBounds())) map.fitBounds(line.getBounds(), { padding: [20, 20] });
        // Only what helps to decide: length and climbing. The junctions are on the map.
        byId('planresstats').textContent = (res.distanceM / 1000).toFixed(1).replace('.', ',') + ' km'
          + (res.ascentM >= 1 ? ' · ↑ ' + (res.flat && res.flat.estimate ? '± ' : '') + Math.round(res.ascentM) + ' m' : '');
        var note = byId('planresnote');
        // Only say something when the route leaves the signposted network.
        note.textContent = res.noLinks ? 'Volgt gewone wegen: geen officiële verbindingen in de kaartgegevens.'
          : res.offNetwork ? (res.offNetwork === 1 ? 'Eén stuk' : res.offNetwork + ' stukken') + ' buiten de knooppuntenroutes.' : '';
        // The unpaved share on the small line under it, before any network remark.
        var sft = surfaceText(res.surface);
        if (sft) note.textContent = sft + (note.textContent ? ' · ' + note.textContent : '');
        // As flat as possible: what it was compared with, or that the heights are not known.
        var fl = res.flat;
        if (fl) note.textContent = (!fl.known ? 'Hoogtes niet gevonden, dus niet vergeleken' : fl.compared > 1 ? 'Vlakste van ' + fl.compared + ' (tot ↑ ' + Math.round(fl.steepestM) + ' m)' : 'Geen andere route om mee te vergelijken')
          + (note.textContent ? ' · ' + note.textContent : '');
        // The stops alone make a longer loop than asked: say so instead of a surprise.
        if (res.minKm) note.textContent = 'Minstens ' + res.minKm + ' km met deze tussenstops' + (note.textContent ? ' · ' + note.textContent : '');
        note.hidden = !note.textContent;
        // The stops in the order the route passes them, so the chips and the list show that order.
        var along = (res.stops || []).map(function (x) { var i = stopIndex(x); return i >= 0 ? stops[i] : null; });
        if (along.length === stops.length && along.every(Boolean)) { stops = along; drawStops(); }
        lastRes = { distanceM: res.distanceM, nodes: res.nodes || [], stops: res.stops || [], loop: m === 'loop' };
        if ((m === 'point' || m === 'nodes') && !toKm) { toShortKm = Math.max(1, Math.ceil(res.distanceM / 1000)); kmRange(); }
        root.querySelectorAll('[data-for=len]').forEach(function (x) { x.hidden = !lenShown(); });
        showSetup();
        renderList();
        showActions();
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
  // --- direction from the weather: into the wind first, or the driest side (see weather.js) ---
  byId('weerbtn').addEventListener('click', function () {
    var s = start(), out = byId('weertext'), btn = byId('weerbtn');
    if (!s) { out.textContent = 'Kies eerst een vertrekpunt.'; return; }
    btn.disabled = true; out.textContent = 'Weerbericht ophalen…';
    fetch('/plannen/weer?' + new URLSearchParams({ lat: s.lat, lon: s.lon, km: val('km'), sport: loopType() === 'rwn' ? 'walk' : val('sport') }), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (w) {
        btn.disabled = false;
        if (w.error || typeof w.heading !== 'number') { out.textContent = w.error || 'Het weerbericht lukte niet.'; return; }
        out.textContent = w.text;
        setDir(w.heading);
      })
      .catch(function () { btn.disabled = false; out.textContent = 'Het weerbericht is nu niet bereikbaar. Kies de richting zelf.'; });
  });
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
    if (mode() === 'target') { openSave(); return; }
    if (preview && (mode() === 'loop' || (isTo() && toKm))) seed++;   // another loop, or bend to the other side
    clearTimeout(autoTimer);
    plan();
  });

  // The map over the whole window (phone too), to look at the route; the button or Esc goes back.
  function bigMap(on) {
    root.classList.toggle('bigmap', on);
    var b = byId('bigmapbtn');
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', on ? 'Kaart kleiner' : 'Kaart groot');
    b.title = on ? 'Kaart kleiner (Esc)' : 'Kaart groot';
    setTimeout(function () { map.invalidateSize(); if (routeLine) map.fitBounds(L.latLngBounds(routeLine), { padding: [40, 40] }); }, 50);
  }
  byId('bigmapbtn').addEventListener('click', function () { bigMap(!root.classList.contains('bigmap')); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && root.classList.contains('bigmap')) bigMap(false); });

  // --- the route as a list (instead of the map) ---
  // Start, the junctions and stops in riding order with the km in between, and the end. Stops can
  // be dragged (or moved with the arrow keys) into another order, removed, or added by search or
  // on the map. From here the route is saved and printed as a junction strip.
  var lastRes = null, stopsOrdered = false, listOpen = false, nodesOpen = false, wideMq = window.matchMedia('(min-width: 720px)');
  var edit = root.dataset.edit ? JSON.parse(root.dataset.edit) : null, holdPlan = false, saveNew = false;
  var rlist = byId('rlitems');
  function km1(m) { return (Math.round(m / 100) / 10).toFixed(1).replace('.', ','); }
  function svgOf(kind) {
    return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="' + (SHAPE[kind] || SHAPE.own) + '"/></svg>';
  }
  // The same order as the printed strip (itinerary() on the server).
  function listItems() {
    var m = mode(), s = start(), e = endPt();
    if (!lastRes) {
      var out = [{ type: 'start', name: s ? (s.name || (s.ref ? 'Knooppunt ' + s.ref : 'Gekozen punt')) : '', ref: s && s.ref }];
      vias().forEach(function (v) { out.push({ type: 'via', p: v, name: viaLabel(v, picked.indexOf(v)) }); });
      stops.forEach(function (x) { out.push({ type: 'stop', name: x.name, kind: x.kind, lat: x.lat, lon: x.lon }); });
      if (m !== 'loop') out.push({ type: 'end', name: e ? (e.name || (e.ref ? 'Knooppunt ' + e.ref : 'Gekozen punt')) : '', ref: e && e.ref });
      else out.push({ type: 'end', loop: true });
      return out;
    }
    var items = [];
    vias().forEach(function (v) { items.push({ type: 'via', p: v, name: viaLabel(v, picked.indexOf(v)), at: alongLine(v) }); });
    var chosen = vias();
    lastRes.nodes.forEach(function (n) {
      // A junction you chose has its own row already.
      if (chosen.some(function (v) { return v.ref === n.ref && Math.abs(alongLine(v) - n.at) < 300; })) return;
      items.push({ type: 'node', ref: n.ref, at: n.at });
    });
    lastRes.stops.forEach(function (x) { items.push({ type: 'stop', name: x.name, kind: x.kind, lat: x.lat, lon: x.lon, at: x.at }); });
    items.sort(function (a, b) { return a.at - b.at || (a.type === 'node' ? -1 : 1); });
    var len = lastRes.distanceM;
    var first = items[0] && items[0].type === 'node' && items[0].at < 60 ? items.shift() : null;
    var l = items[items.length - 1];
    var last = l && l.type === 'node' && len - l.at < 60 ? items.pop() : null;
    return [{ type: 'start', ref: first && first.ref, name: s && s.name, at: 0 }].concat(items,
      [{ type: 'end', ref: last ? last.ref : lastRes.loop && first ? first.ref : null, name: !lastRes.loop && e ? e.name : '', at: len, loop: lastRes.loop }]);
  }
  // Via points, not the end: in the junction mode the junctions you chose (they get their own
  // rows, to move or remove), on roads the searched via points.
  function vias() {
    var m = mode();
    return m === 'point' ? picked.filter(function (p) { return !p.end; }) : m === 'nodes' ? picked.slice(0, -1) : [];
  }
  // The chosen points in the order they can be moved in: in the junction mode the end (the last
  // junction) moves along, on roads the end stays the end.
  function viaOrder() { return mode() === 'nodes' ? picked.slice() : vias(); }
  function setViaOrder(list) {
    picked = mode() === 'nodes' ? list : list.concat(picked.filter(function (p) { return p.end; }));
    if (mode() === 'nodes') syncRefs();
    redraw(); showActions(); autoPlan();
  }
  function moveVia(p, d) {
    var list = viaOrder(), i = list.indexOf(p), j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    list.splice(j, 0, list.splice(i, 1)[0]);
    setViaOrder(list);
  }
  // Metres along the planned line to the point nearest p (for the list order and the km).
  function alongLine(p) {
    var line = routeLine || [], best = 0, bd = Infinity, acc = 0, k = Math.cos(p.lat * Math.PI / 180);
    for (var i = 0; i < line.length; i++) {
      if (i) { var dy = (line[i][0] - line[i - 1][0]) * 111320, dx = (line[i][1] - line[i - 1][1]) * 111320 * k; acc += Math.sqrt(dx * dx + dy * dy); }
      var ey = (line[i][0] - p.lat) * 111320, ex = (line[i][1] - p.lon) * 111320 * k, d = ex * ex + ey * ey;
      if (d < bd) { bd = d; best = acc; }
    }
    return best;
  }
  function canDrag() { var m = mode(); return (m === 'point' || m === 'nodes' || m === 'loop') && stops.length > 1; }
  function renderList() {
    if (!listOpen) return;
    var all = listItems(), m = mode(), drag = canDrag();
    // The junctions the route passes: folded away by default (start, stops and end stay), one tap shows them.
    var nn = all.filter(function (it) { return it.type === 'node'; }).length;
    var nb = byId('rlnodes');
    nb.hidden = !nn;
    nb.textContent = nodesOpen ? 'Knooppunten verbergen' : nn + ' knooppunten tonen';
    nb.setAttribute('aria-expanded', nodesOpen ? 'true' : 'false');
    var items = nodesOpen ? all : all.filter(function (it) { return it.type !== 'node'; });
    rlist.innerHTML = '';
    items.forEach(function (it, i) {
      var prev = items[i - 1];
      if (i && lastRes) {
        var g = document.createElement('li'); g.className = 'gap'; g.setAttribute('aria-hidden', 'true');
        g.innerHTML = '<span class="line"></span><span class="dist"></span>';
        g.lastChild.textContent = km1(it.at - prev.at) + ' km';
        rlist.appendChild(g);
      }
      var li = document.createElement('li'); li.className = it.type === 'node' ? 'junction' : it.type;   // .node is the junction badge elsewhere
      var mk = document.createElement('span'); mk.className = 'mk';
      if (it.type === 'stop') mk.innerHTML = svgOf(it.kind);
      else if (it.type === 'via') mk.textContent = it.p.ref || String(picked.indexOf(it.p) + 1);
      else if (it.type === 'node' || it.ref) mk.textContent = it.ref;
      else mk.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">' + PIN[it.type === 'start' ? (m === 'loop' ? 'loop' : 'start') : it.loop ? 'loop' : 'end'] + '</svg>';
      var what = document.createElement('span'); what.className = 'what';
      var t = document.createElement('b'), sub = document.createElement('small');
      if (it.type === 'node') { t.textContent = 'Knooppunt ' + it.ref; sub.textContent = ''; }
      else if (it.type === 'via') { t.textContent = it.name; sub.textContent = it.p.ref ? 'Gekozen knooppunt' : 'Via-punt'; }
      else if (it.type === 'stop') {
        // The name of a stop: tap it and type (Enter or tapping elsewhere keeps it).
        t = document.createElement('input');
        t.className = 'rlname'; t.value = it.name; t.maxLength = 60; t.enterKeyHint = 'done'; t.autocomplete = 'off';
        t.setAttribute('aria-label', 'Naam van de stop (tik om aan te passen)');
        t.addEventListener('focus', function () { var el = this; setTimeout(function () { el.select(); }, 0); });
        t.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); this.blur(); } });
        t.addEventListener('change', function () {
          var j = stopIndex(it), v = this.value.trim().slice(0, 60);
          if (j < 0) return;
          if (!v) { this.value = stops[j].name; return; }
          stops[j].name = v; drawStops(); autoPlan();
        });
        sub.textContent = KIND[it.kind] || 'Tussenstop';
      }
      else if (it.type === 'start') { t.textContent = 'Start'; sub.textContent = it.name || (it.ref ? 'Knooppunt ' + it.ref : !start() ? 'Nog te kiezen' : fromHere() ? 'Jouw locatie' : ''); }
      else { t.textContent = it.loop ? 'Terug aan de start' : 'Einde'; sub.textContent = it.loop ? '' : it.name || (it.ref ? 'Knooppunt ' + it.ref : endPt() ? '' : 'Nog te kiezen'); }
      what.appendChild(t); if (sub.textContent) what.appendChild(sub);
      var side = document.createElement('span'); side.className = 'side';
      if (lastRes) { var tot = document.createElement('span'); tot.className = 'tot'; tot.textContent = 'km ' + km1(it.at); side.appendChild(tot); }
      // Desktop: start and end are changed here, in the list (the lines above it step aside).
      if (wideMq.matches && (it.type === 'start' || (it.type === 'end' && !it.loop))) {
        var isStart = it.type === 'start';
        if (isStart ? m !== 'target' && !needStart() : !!endPt()) {
          var ch = document.createElement('button');
          ch.type = 'button'; ch.className = 'linkbtn';
          ch.textContent = 'Wijzig'; ch.setAttribute('aria-label', isStart ? 'Start wijzigen' : 'Einde wijzigen');
          ch.addEventListener('click', function () { byId(isStart ? 'startchange' : 'endchange').click(); });
          side.appendChild(ch);
        }
        var eh = !isStart && byId('endhome');
        if (eh && trip() === 'to' && !needStart() && !fromHome() && !(endPt() && endPt().lat === home.lat && endPt().lon === home.lon)) {
          var hb = document.createElement('button');
          hb.type = 'button'; hb.className = 'small'; hb.textContent = 'Naar huis';
          hb.addEventListener('click', function () { eh.click(); });
          side.appendChild(hb);
        }
      }
      if (it.type === 'stop') {
        var si = stopIndex(it);
        if (drag) {
          var grip = document.createElement('button');
          grip.type = 'button'; grip.className = 'grip small';
          grip.setAttribute('aria-label', it.name + ' verplaatsen (pijltjestoetsen)');
          grip.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
          grip.addEventListener('pointerdown', function (e) { dragStop(e, li); });
          grip.addEventListener('keydown', function (e) {
            var d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
            if (!d) return;
            e.preventDefault();
            var order = stopOrder(), at = order.indexOf(si), to = at + d;
            if (to < 0 || to >= order.length) return;
            order.splice(to, 0, order.splice(at, 1)[0]);
            reorder(order);
            var again = rlist.querySelectorAll('li.stop .grip')[to]; if (again) again.focus();
          });
          side.appendChild(grip);
          // One place earlier or later with a tap, for who does not drag.
          [['▲', -1, 'eerder'], ['▼', 1, 'later']].forEach(function (x) {
            var b = document.createElement('button');
            b.type = 'button'; b.className = 'mv small'; b.textContent = x[0];
            b.setAttribute('aria-label', it.name + ' ' + x[2]);
            var order0 = stops.indexOf(stops[si]);
            b.disabled = x[1] < 0 ? order0 === 0 : order0 === stops.length - 1;
            b.addEventListener('click', function () { moveStop(stopIndex(it), x[1]); });
            side.appendChild(b);
          });
        }
        var del = document.createElement('button');
        del.type = 'button'; del.className = 'del small'; del.textContent = '✕';
        del.setAttribute('aria-label', it.name + ' weghalen');
        del.addEventListener('click', function () { var j = stopIndex(it); if (j >= 0) { stops.splice(j, 1); stopsChanged(); } });
        side.appendChild(del);
        li.dataset.stop = String(si);
      }
      if (it.type === 'via') {
        var vlist = viaOrder(), vi = vlist.indexOf(it.p);
        if (vlist.length > 1) {
          var vgrip = document.createElement('button');
          vgrip.type = 'button'; vgrip.className = 'grip small';
          vgrip.setAttribute('aria-label', it.name + ' verplaatsen (pijltjestoetsen)');
          vgrip.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
          vgrip.addEventListener('pointerdown', function (e) {
            dragRows(e, li, 'li.via', function (from, to) {
              var rows = viaRows(), list = viaOrder(), moved = rows.splice(from, 1)[0];
              rows.splice(to, 0, moved);
              // The rows in their new order, then whatever is not a row (the end) where it was.
              var rest = list.filter(function (x) { return rows.indexOf(x) < 0; });
              setViaOrder(mode() === 'nodes' ? rows.concat(rest) : rows);
            });
          });
          vgrip.addEventListener('keydown', function (e) {
            var d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
            if (!d) return;
            e.preventDefault();
            var p0 = it.p;
            moveVia(p0, d);
            var k = viaRows().indexOf(p0), again = rlist.querySelectorAll('li.via .grip')[k]; if (again) again.focus();
          });
          side.appendChild(vgrip);
          [['▲', -1, 'eerder'], ['▼', 1, 'later']].forEach(function (x) {
            var b = document.createElement('button');
            b.type = 'button'; b.className = 'mv small'; b.textContent = x[0];
            b.setAttribute('aria-label', it.name + ' ' + x[2]);
            b.disabled = x[1] < 0 ? vi <= 0 : vi >= vlist.length - 1;
            b.addEventListener('click', function () { moveVia(it.p, x[1]); });
            side.appendChild(b);
          });
        }
        li.dataset.via = String(picked.indexOf(it.p));
        var vdel = document.createElement('button');
        vdel.type = 'button'; vdel.className = 'del small'; vdel.textContent = '✕';
        vdel.setAttribute('aria-label', it.name + ' weghalen');
        vdel.addEventListener('click', function () { removeVia(it.p); });
        side.appendChild(vdel);
      }
      li.appendChild(mk); li.appendChild(what); li.appendChild(side);
      rlist.appendChild(li);
    });
    var note = byId('rlnote');
    note.textContent = !lastRes ? (stops.length ? 'Kilometers volgen zodra de route gepland is.' : 'Nog geen route.')
      : drag || vias().length ? 'Sleep een rij aan ' + '≡' + ' naar een andere plek in de volgorde.' : '';
    if (lastRes && fineMq.matches && mode() !== 'target') note.textContent += (note.textContent ? ' ' : '') + 'Op de kaart sleep je de route met de muis via een ander punt.';
    byId('rladdbtn').disabled = stops.length >= MAX_STOPS || mode() === 'target';
    byId('rladdbtn').textContent = stops.length >= MAX_STOPS ? 'Hooguit ' + MAX_STOPS + ' tussenstops' : '+ Tussenstop';
  }
  function stopOrder() { return Array.prototype.map.call(rlist.querySelectorAll('li.stop'), function (li) { return Number(li.dataset.stop); }); }
  function reorder(order) {
    stops = order.map(function (i) { return stops[i]; });
    stopsOrdered = true;                             // in riding order; plan() sends it reversed when needed
    stopsChanged();
  }
  function viaRows() { return Array.prototype.map.call(rlist.querySelectorAll('li.via'), function (li) { return picked[Number(li.dataset.via)]; }); }
  function dragStop(e, li) {
    dragRows(e, li, 'li.stop', function (from, to) {
      var order = stopOrder();
      order.splice(to, 0, order.splice(from, 1)[0]);
      reorder(order);
    });
  }
  // Drag a row by its handle: the row follows the finger; where it is let go decides the order.
  function dragRows(e, li, sel, done) {
    e.preventDefault();
    var h = e.currentTarget, y0 = e.clientY, rows = Array.prototype.slice.call(rlist.querySelectorAll(sel));
    var from = rows.indexOf(li), to = from;
    h.setPointerCapture(e.pointerId);
    li.classList.add('dragging');
    function move(ev) {
      li.style.transform = 'translateY(' + (ev.clientY - y0) + 'px)';
      to = 0;
      rows.forEach(function (r) { if (r === li) return; var b = r.getBoundingClientRect(); if (ev.clientY > b.top + b.height / 2) to++; });
    }
    function up() {
      h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
      li.classList.remove('dragging'); li.style.transform = '';
      if (to === from) return;
      done(from, to);
    }
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
  }
  function setListView(on) {
    // Desktop: the list sits in the panel on the right; "Lijst" shows it big, in the map's place.
    if (wideMq.matches) {
      listBig = on;
      if (!on) addForm(false);
      dockList();
      if (!on) setTimeout(function () { map.invalidateSize(); }, 0);
      return;
    }
    listOpen = on;
    if (on && root.classList.contains('bigmap')) bigMap(false);   // the list is not a map: back to the normal screen
    root.classList.toggle('listview', on);
    byId('routelist').hidden = !on;
    byId('vwlist').setAttribute('aria-pressed', on ? 'true' : 'false');
    byId('vwmap').setAttribute('aria-pressed', on ? 'false' : 'true');
    if (on) { closeCard(); map.closePopup(); renderList(); byId('routelist').scrollTop = 0; }
    else { addForm(false); setTimeout(function () { map.invalidateSize(); }, 0); }
  }
  byId('rlnodes').addEventListener('click', function () { nodesOpen = !nodesOpen; renderList(); });
  byId('vwlist').addEventListener('click', function () { setListView(true); });
  byId('vwmap').addEventListener('click', function () { setListView(false); });
  // Desktop: the list sits in the panel on the right (in place of the stop chips), next to the map,
  // so map and list are both in view. Phone: it takes the map's place behind the Kaart/Lijst switch.
  var listBig = false;
  function dockList() {
    var rl = byId('routelist'), sheet = root.querySelector('.plan-sheet');
    if (wideMq.matches) {
      if (listBig) { root.querySelector('.plan-map').appendChild(rl); root.classList.remove('listdock'); root.classList.add('listview'); }
      else { sheet.insertBefore(rl, sheet.querySelector('.plan-actions')); root.classList.add('listdock'); root.classList.remove('listview'); }
      byId('vwlist').setAttribute('aria-pressed', listBig ? 'true' : 'false'); byId('vwmap').setAttribute('aria-pressed', listBig ? 'false' : 'true');
      listOpen = true; rl.hidden = false; renderList();
    } else {
      listBig = false; root.classList.remove('listview');
      root.querySelector('.plan-map').appendChild(rl);
      root.classList.remove('listdock');
      listOpen = false; rl.hidden = true;
      byId('vwlist').setAttribute('aria-pressed', 'false'); byId('vwmap').setAttribute('aria-pressed', 'true');
    }
  }
  dockList();
  if (wideMq.addEventListener) wideMq.addEventListener('change', dockList);
  // Add a stop from the list: search a place or address, or go to the map and tap it.
  var rls = byId('rlsearch'), rlr = byId('rlresults'), rlTimer = null, rlReq = 0;
  function addForm(open) {
    byId('rladdform').hidden = !open;
    byId('rladdbtn').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) rls.q.focus(); else { rls.q.value = ''; rlr.hidden = true; }
  }
  byId('rladdbtn').addEventListener('click', function () { addForm(byId('rladdform').hidden); });
  function rlShow(list, empty) {
    rlr.innerHTML = '';
    if (!list.length) { rlr.hidden = !empty; if (empty) { var li0 = document.createElement('li'); li0.className = 'muted'; li0.textContent = empty; rlr.appendChild(li0); } return; }
    list.forEach(function (r) {
      var li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.className = 'linkbtn'; b.textContent = r.name;
      b.addEventListener('click', function () {
        act('stop', { lat: r.lat, lon: r.lon, name: short(r.name).slice(0, 60), kind: 'place' });
        addForm(false);
      });
      li.appendChild(b); rlr.appendChild(li);
    });
    rlr.hidden = false;
  }
  rls.q.addEventListener('input', function () {
    clearTimeout(rlTimer);
    var q = this.value.trim(), my = ++rlReq;
    if (q.length < 3) { rlShow([]); return; }
    rlTimer = setTimeout(function () {
      var c = map.getCenter();
      fetch('/plannen/suggesties?' + new URLSearchParams({ q: q, lat: c.lat, lon: c.lng, z: map.getZoom() }), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); }).then(function (list) { if (my === rlReq && Array.isArray(list)) rlShow(list, 'Niets gevonden.'); })
        .catch(function () {});
    }, 250);
  });
  rls.addEventListener('submit', function (e) {
    e.preventDefault();
    var q = this.q.value.trim(), my = ++rlReq;
    if (q.length < 3) return;
    var b = map.getBounds();
    rlShow([], 'Zoeken…');
    fetch('/plannen/zoek?' + new URLSearchParams({ q: q, s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() }), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); }).then(function (list) {
        if (my !== rlReq) return;
        if (list.error || !list.length) { rlShow([], list.error || 'Niets gevonden.'); return; }
        rlShow(list);
      }).catch(function () { rlShow([], 'Zoeken lukte niet.'); });
  });
  byId('rlonmap').addEventListener('click', function () {
    setListView(false);
    if (!ownPending) byId('ownstop').click();
  });

  // A saved route opened to change it ("Aanpassen in de planner"): no questions, the answers
  // come from the route, and it shows as it was saved until something is changed. Saving then
  // replaces it ("Als nieuwe route bewaren" keeps it).
  if (edit) {
    wzFirst = false; wzOpen = false; root.classList.remove('wz'); wz.hidden = true;
    setVal('trip', edit.trip); setVal('sport', edit.sport); setVal('via', edit.via); setVal('from', 'pick');
    startPt = { lat: edit.start.lat, lon: edit.start.lon, name: edit.start.name || '', ref: edit.start.ref };
    picked = edit.picked.map(function (p) { return { lat: p.lat, lon: p.lon, ref: p.ref, end: p.end, name: p.name }; });
    stops = edit.stops.slice();
    if (edit.trip === 'loop') km.value = edit.km;
    // An own name stays; a name the planner made (numbers, "Rondje 31 km", "Fiets 9,6 km") follows the changes.
    var madeName = /^(\d{1,3}-)+\d{1,3} (rondje \d+ km|fietsen|wandelen)$|^Rondje \d+ km\b|^(Fiets|E-bike|Wandelen)( offroad| verhard)? \d+(,\d)? km$/.test(edit.name);
    rname.value = edit.name; rname.dataset.typed = madeName ? '' : '1';
    syncRefs();
    holdPlan = true;
    showMode();
    holdPlan = false;
    drawStops();
    redraw();
    toKey = JSON.stringify([points(), stops.length, val('sport'), val('surface'), val('climb')]);
    showPlan(edit.res, mode());
    setTimeout(function () { map.invalidateSize(); map.fitBounds(L.polyline(edit.res.line).getBounds(), { padding: [20, 20] }); }, 0);
    showStart(); showEnd();
    byId('savenew').hidden = false;
    if (inApp) byId('saveonly').textContent = 'Bewaren';
    if (!startPt.ref) nameStart(startPt);
    if (picked.length && picked[picked.length - 1].end) nameEnd(picked[picked.length - 1]);
  } else {
    showMode();
    wzShow(0);
  }
  // The map's box is only final once the page is laid out (sticky header, phone bars).
  window.addEventListener('load', function () { map.invalidateSize(); });
  window.addEventListener('resize', function () { map.invalidateSize(); });
})();
