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
  var dot = function (p, fill) {
    return L.circleMarker(p, { radius: 7, color: '#000', weight: 2, fillColor: fill, fillOpacity: 1 }).addTo(map);
  };
  dot(pts[0], '#fff').bindTooltip('Start');
  dot(pts[pts.length - 1], accent).bindTooltip('Einde');
  map.fitBounds(line.getBounds(), { padding: [24, 24] });
  if (window.routeArrows) routeArrows(map, L.layerGroup().addTo(map), pts);
})();
