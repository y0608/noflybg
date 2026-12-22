import { isElevated } from "./ed269.js";

export const COLORS = {
  PROHIBITED: "#c8201e",
  REQ_AUTHORISATION: "#e07b00",
  CONDITIONAL: "#1f6fc4",
  added: "#14804a",
  removed: "#c8201e",
  modified: "#8a2be2",
};
const SELECTED = "#d4007a";
const DOT_BELOW_PX = 4;

const esri = (service, options) =>
  L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`, {
    maxNativeZoom: 18,
    maxZoom: 20,
    ...options,
  });

export function createMap(element, onClick) {
  const map = L.map(element, { zoomControl: false }).fitBounds([[41.2, 22.3], [44.3, 28.7]]);
  map.attributionControl.setPosition("bottomleft"); // the drawer covers the default corner
  L.control.zoom({ position: "bottomleft" }).addTo(map);
  L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);

  const street = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxNativeZoom: 19,
    maxZoom: 20,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const satellite = L.layerGroup([
    esri("World_Imagery", { attribution: "Снимки: Esri, Maxar, Earthstar Geographics" }),
    esri("Reference/World_Boundaries_and_Places"),
  ]);
  L.control.layers({ Карта: street, Сателит: satellite }, null, { collapsed: false, position: "topleft" }).addTo(map);

  // Elevated zones get their own canvas underneath, so an airport's outer ring never covers its core.
  const renderers = {};
  for (const [name, zIndex] of [["elevated", 410], ["ground", 420], ["selection", 430]]) {
    map.createPane(name).style.zIndex = zIndex;
    renderers[name] = L.canvas({ pane: name, padding: 0.3 });
  }
  const shapes = L.layerGroup().addTo(map);
  const dots = L.layerGroup().addTo(map);
  const selection = L.layerGroup().addTo(map);
  const pin = L.layerGroup().addTo(map);
  let shown = [];
  let colorOf = (zone) => COLORS[zone.restriction];

  const pixelRadius = (zone) =>
    zone.radius / ((156543.03 * Math.cos((zone.centroid[0] * Math.PI) / 180)) / 2 ** map.getZoom());

  const shapeLayer = (volume, style) =>
    volume.type === "Circle" ? L.circle(volume.center, { radius: volume.radius, ...style }) : L.polygon(volume.rings, style);

  function styleOf(zone) {
    const color = colorOf(zone);
    const pane = isElevated(zone) ? "elevated" : "ground";
    const base = { color, fillColor: color, pane, renderer: renderers[pane], interactive: false };
    if (isElevated(zone)) return { ...base, weight: 1.5, dashArray: "7 5", fillOpacity: 0.05 };
    // Large areas stay light so the small zones inside them remain readable.
    return { ...base, weight: 1.5, fillOpacity: zone.radius > 5000 ? 0.1 : zone.radius > 1500 ? 0.2 : 0.32 };
  }

  // A 20 m zone is invisible at country scale, so it is marked with a dot until it is big enough.
  function drawDots() {
    dots.clearLayers();
    for (const zone of shown.filter((z) => pixelRadius(z) < DOT_BELOW_PX)) {
      const color = colorOf(zone);
      L.circleMarker(zone.centroid, {
        radius: 3, weight: 1, color: "#fff", fillColor: color, fillOpacity: 1,
        pane: "ground", renderer: renderers.ground, interactive: false,
      }).addTo(dots);
    }
  }
  map.on("zoomend", drawDots);

  map.on("click", ({ latlng, containerPoint }) => {
    const nearby = shown.filter(
      (zone) => pixelRadius(zone) < DOT_BELOW_PX && map.latLngToContainerPoint(zone.centroid).distanceTo(containerPoint) <= 9,
    );
    onClick([latlng.lat, latlng.lng], nearby);
  });

  return {
    show(zones, color = (zone) => COLORS[zone.restriction]) {
      colorOf = color;
      shown = zones.toSorted((a, b) => b.area - a.area);
      shapes.clearLayers();
      for (const zone of shown) {
        for (const volume of zone.volumes) shapeLayer(volume, styleOf(zone)).addTo(shapes);
      }
      drawDots();
    },

    select(zone) {
      selection.clearLayers();
      const style = { color: SELECTED, weight: 3, fill: false, pane: "selection", renderer: renderers.selection, interactive: false };
      const layers = zone.volumes.map((volume) => shapeLayer(volume, style).addTo(selection));
      const bounds = layers.map((layer) => layer.getBounds()).reduce((a, b) => a.extend(b));
      // On wide screens the 25rem drawer covers the right side of the map.
      const drawer = matchMedia("(max-width: 800px)").matches ? 0 : 400;
      map.fitBounds(bounds, { maxZoom: 18, paddingTopLeft: [40, 40], paddingBottomRight: [40 + drawer, 40] });
    },

    markPoint(point) {
      selection.clearLayers();
      pin.clearLayers();
      L.circleMarker(point, {
        radius: 7, weight: 3, color: SELECTED, fillColor: "#fff", fillOpacity: 1,
        pane: "selection", renderer: renderers.selection, interactive: false,
      }).addTo(pin);
    },

    clearMarks() {
      selection.clearLayers();
      pin.clearLayers();
    },
  };
}
