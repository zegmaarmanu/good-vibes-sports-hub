// Direction arrows along a route line (Leaflet). Chevrons sit every ~100 screen pixels and are
// redrawn after each zoom or pan (only the visible part gets arrows), so they stay evenly spaced at any zoom level.
// routeArrows(map, parent, latlngs, pane?) adds them to the layer group `parent`; once that group is
// cleared, the arrows stop redrawing themselves.
(function () {
  var GAP = 110;
  // A black disc (like the line's casing) with an accent chevron: readable on the line and on any map.
  var SVG = '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="10" fill="#000"/>'
    + '<path d="M8 5.5l4.5 4.5-4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  window.routeArrows = function (map, parent, latlngs, pane) {
    var layer = L.layerGroup().addTo(parent);
    var lls = latlngs.map(function (p) { return L.latLng(p); });
    function draw() {
      if (!parent.hasLayer(layer) || !map.hasLayer(parent)) { map.off('moveend', draw); return; }
      layer.clearLayers();
      var view = map.getBounds().pad(0.3), next = GAP / 2, acc = 0, prev = map.latLngToLayerPoint(lls[0]);
      for (var i = 1; i < lls.length; i++) {
        var cur = map.latLngToLayerPoint(lls[i]), dx = cur.x - prev.x, dy = cur.y - prev.y, d = Math.sqrt(dx * dx + dy * dy);
        while (d > 0 && next <= acc + d) {
          var t = (next - acc) / d, ll = map.layerPointToLatLng(L.point(prev.x + dx * t, prev.y + dy * t));
          if (view.contains(ll)) {
            var deg = Math.atan2(dy, dx) * 180 / Math.PI;
            L.marker(ll, {
              interactive: false, keyboard: false, pane: pane || 'markerPane',
              icon: L.divIcon({ className: 'route-arrow', iconSize: [20, 20], iconAnchor: [10, 10],
                html: '<span style="transform:rotate(' + deg.toFixed(0) + 'deg)">' + SVG + '</span>' }),
            }).addTo(layer);
          }
          next += GAP;
        }
        acc += d; prev = cur;
      }
    }
    map.on('moveend', draw);
    draw();
    return layer;
  };
})();
