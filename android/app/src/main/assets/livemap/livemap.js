// The map on the live screen: the route, what was ridden and where you are now. LiveMapView (Kotlin)
// calls the functions on window.live; route and position need no internet, only the map pictures do.
(function () {
  var accent = '#aaff00';
  var map = L.map('map', { zoomControl: false, preferCanvas: true, attributionControl: true }).setView([51.05, 3.72], 9);
  map.attributionControl.setPrefix('');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  var routeLayer = L.layerGroup().addTo(map), signLayer = L.layerGroup();
  map.createPane('track').style.zIndex = 420;
  map.createPane('me').style.zIndex = 700;
  var trackCanvas = L.canvas({ pane: 'track' });
  var trackCase = L.polyline([], { renderer: trackCanvas, pane: 'track', color: '#000', weight: 8, interactive: false }).addTo(map);
  var track = L.polyline([], { renderer: trackCanvas, pane: 'track', color: '#fff', weight: 4, interactive: false }).addTo(map);
  var acc = null, me = null, last = null, route = [], follow = true, started = false;
  var btnFollow = document.getElementById('follow'), btnWhole = document.getElementById('whole');

  function buttons() { btnFollow.hidden = follow || !last; btnWhole.hidden = route.length < 2; }
  function setFollow(on) { follow = on; buttons(); }
  // Junction numbers and stops only when there is room for them.
  function signs() { if (map.getZoom() >= 13) signLayer.addTo(map); else signLayer.remove(); }
  map.on('zoomend', signs);
  map.on('dragstart', function () { setFollow(false); });
  btnFollow.onclick = function () { setFollow(true); if (last) map.setView(last, Math.max(map.getZoom(), 16)); };
  btnWhole.onclick = function () { setFollow(false); map.fitBounds(L.latLngBounds(route), { padding: [30, 30] }); };
  document.getElementById('zin').onclick = function () { zoom(1); };
  document.getElementById('zout').onclick = function () { zoom(-1); };
  // While following, zooming keeps you in the middle.
  function zoom(d) { if (follow && last) map.setView(last, map.getZoom() + d); else map.setZoom(map.getZoom() + d); }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function icon(cls, html, size) { return L.divIcon({ className: cls, html: html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }); }
  // An arrow in the direction you ride; a dot while the direction is not known (standing still).
  function meIcon(course) {
    var inner = course >= 0
      ? '<path transform="rotate(' + course + ')" d="M0-15L10 11L0 5L-10 11Z" fill="' + accent + '"/>'
      : '<circle r="8" fill="' + accent + '"/>';
    var svg = '<svg viewBox="-24 -24 48 48" width="48" height="48"><circle r="22" fill="#000"/><circle r="19" fill="#000" stroke="#fff" stroke-width="3"/>' + inner + '</svg>';
    return icon('me', svg, 48);
  }

  window.live = {
    look: function (color, light) {
      accent = color;
      document.documentElement.style.setProperty('--accent', color);
      document.documentElement.classList.toggle('light', light);
    },
    // pts: the whole route, or one point (a target); nodes: [ref, lat, lon]; stops: [name, lat, lon]
    route: function (pts, nodes, stops) {
      routeLayer.clearLayers(); signLayer.clearLayers(); route = pts;
      if (pts.length > 1) {
        L.polyline(pts, { color: '#000', weight: 11, interactive: false }).addTo(routeLayer);
        L.polyline(pts, { color: accent, weight: 7, interactive: false }).addTo(routeLayer);
        routeArrows(map, routeLayer, pts);
      }
      if (pts.length) L.marker(pts[pts.length - 1], { icon: icon('end', '', 22), interactive: false }).addTo(routeLayer);
      nodes.forEach(function (n) { L.marker([n[1], n[2]], { icon: icon('ref', esc(n[0]), 30), interactive: false }).addTo(signLayer); });
      stops.forEach(function (s, i) { L.marker([s[1], s[2]], { icon: icon('stop', String(i + 1), 28), interactive: false }).addTo(signLayer); });
      signs(); buttons();
      if (!last && pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30] });
    },
    clearTrack: function () { track.setLatLngs([]); trackCase.setLatLngs([]); },
    addTrack: function (pts) {
      var all = track.getLatLngs().concat(pts.map(function (p) { return L.latLng(p); }));
      track.setLatLngs(all); trackCase.setLatLngs(all);
    },
    pos: function (lat, lon, accuracy, course) {
      last = L.latLng(lat, lon);
      if (!me) {
        acc = L.circle(last, { radius: accuracy, color: accent, weight: 1, fillColor: accent, fillOpacity: 0.15, interactive: false }).addTo(map);
        me = L.marker(last, { pane: 'me', icon: meIcon(course), interactive: false, keyboard: false }).addTo(map);
      } else { acc.setLatLng(last).setRadius(accuracy); me.setLatLng(last).setIcon(meIcon(course)); }
      if (follow) {
        if (!started) map.setView(last, 16, { animate: false });
        else {
          // Only once you are well off the middle: less redrawing, less battery.
          var s = map.getSize();
          if (map.latLngToContainerPoint(last).distanceTo(s.divideBy(2)) > Math.min(s.x, s.y) * 0.15) map.panTo(last);
        }
        started = true;
      }
      buttons();
    },
    size: function () { map.invalidateSize(); if (follow && last) map.setView(last, map.getZoom(), { animate: false }); },
  };
})();
