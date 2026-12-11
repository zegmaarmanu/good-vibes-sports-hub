// Draws the ride or route on an OpenStreetMap map (Leaflet), from data-geo.
(function () {
  var el = document.getElementById('map');
  if (!el || !window.L) return;
  var pts = JSON.parse(el.dataset.geo || '[]');
  if (pts.length < 2) { el.remove(); return; }
  var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff5500';
  var map = L.map(el, { scrollWheelZoom: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  // White casing under the line keeps it readable on busy map areas.
  L.polyline(pts, { color: '#fff', weight: 8, opacity: 0.9 }).addTo(map);
  var line = L.polyline(pts, { color: accent, weight: 4 }).addTo(map);
  var dot = function (p, fill) {
    return L.circleMarker(p, { radius: 7, color: '#000', weight: 2, fillColor: fill, fillOpacity: 1 }).addTo(map);
  };
  dot(pts[0], '#fff').bindTooltip('Start');
  dot(pts[pts.length - 1], '#000').bindTooltip('Einde');
  map.fitBounds(line.getBounds(), { padding: [24, 24] });
})();
