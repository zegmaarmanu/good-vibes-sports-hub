// Draws the ride or route on an OpenStreetMap map (Leaflet), from data-geo.
(function () {
  var el = document.getElementById('map');
  if (!el || !window.L) return;
  var pts = JSON.parse(el.dataset.geo || '[]');
  if (pts.length < 1) { el.remove(); return; }
  var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#aaff00';
  var map = L.map(el, { scrollWheelZoom: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  if (pts.length === 1) {   // a target without a route
    L.circleMarker(pts[0], { radius: 10, color: '#000', weight: 3, fillColor: accent, fillOpacity: 1 }).bindTooltip('Doel').addTo(map);
    map.setView(pts[0], 15);
    return;
  }
  // Black casing under the line keeps it readable on busy map areas.
  L.polyline(pts, { color: '#000', weight: 9, opacity: 0.9 }).addTo(map);
  var line = L.polyline(pts, { color: accent, weight: 5 }).addTo(map);
  // Start, end and round trip with the same pictures as in the planner.
  var PIN = {
    start: '<path d="M9 6.5v11l9-5.5z" fill="currentColor"/>',
    end: '<path d="M5 21V3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M6 4h13v9H6z" fill="#fff" stroke="currentColor" stroke-width="1.6"/>'
      + '<path d="M6 4h3.3v3H6zM12.5 4h3.3v3h-3.3zM9.3 7h3.2v3H9.3zM15.8 7H19v3h-3.2zM6 10h3.3v3H6zM12.5 10h3.3v3h-3.3z" fill="currentColor"/>',
    loop: '<path d="M19 12a7 7 0 1 1-2.05-4.95" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M19.5 3.5v5h-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  var pin = function (p, kind, title) {
    return L.marker(p, { icon: L.divIcon({ className: 'mk mk-' + kind, iconSize: [30, 30], iconAnchor: [15, 15],
      html: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' + PIN[kind] + '</svg>' }), title: title, keyboard: false, zIndexOffset: 1000 }).addTo(map);
  };
  var a = pts[0], z = pts[pts.length - 1];
  if (map.distance(a, z) < 80) pin(a, 'loop', 'Start en einde');
  else { pin(z, 'end', 'Einde'); pin(a, 'start', 'Start'); }
  // Stops on the route: a square with their number, as in the list next to the map.
  JSON.parse(el.dataset.stops || '[]').forEach(function (st, i) {
    var tip = document.createElement('span');   // the name as text, never as HTML
    tip.textContent = (i + 1) + '. ' + st[2];
    L.marker([st[0], st[1]], { icon: L.divIcon({ className: 'mk mk-stop', iconSize: [30, 30], iconAnchor: [15, 15], html: '<b>' + (i + 1) + '</b>' }),
      title: (i + 1) + '. ' + st[2], keyboard: false, zIndexOffset: 900 }).bindTooltip(tip, { direction: 'top', offset: [0, -14] }).addTo(map);
  });
  map.fitBounds(line.getBounds(), { padding: [24, 24] });
  if (window.routeArrows) routeArrows(map, L.layerGroup().addTo(map), pts);
})();
