import { CONTACT_NOTES } from "./contacts.js";
import { signals } from "./anomalies.js";

const CIRCLE_STEPS = 64;

function circleRing([lat, lng], radius) {
  const dLat = radius / 111195;
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  const ring = Array.from({ length: CIRCLE_STEPS }, (_, i) => {
    const angle = (2 * Math.PI * i) / CIRCLE_STEPS;
    return [lng + dLng * Math.cos(angle), lat + dLat * Math.sin(angle)];
  });
  return [...ring, ring[0]];
}

const polygonOf = (volume) =>
  volume.type === "Circle"
    ? [circleRing(volume.center, volume.radius)]
    : volume.rings.map((ring) => ring.map(([lat, lng]) => [lng, lat]));

function properties(zone) {
  const [authority] = zone.authorities;
  return {
    identifier: zone.id,
    name: zone.fullName,
    restriction: zone.restriction,
    reason: zone.reasons.join(" "),
    explanation: zone.explanation,
    lower_m: zone.lower,
    upper_m: zone.upper,
    shape: zone.volumes[0].type,
    radius_m: zone.volumes[0].radius ?? "",
    area_m2: Math.round(zone.area),
    lat: Number(zone.centroid[0].toFixed(6)),
    lng: Number(zone.centroid[1].toFixed(6)),
    regulationExemption: zone.exemption,
    authority: authority.name.trim(),
    purpose: authority.purpose,
    intervalBefore: authority.intervalBefore,
    contact_notes: authority.contactNotes.map((id) => CONTACT_NOTES[id].label).join("; "),
    message: zone.message,
    signals: signals(zone).join("; "),
  };
}

// `extra(zone)` adds columns, such as the kind of change in compare mode.
export function toGeoJSON(zones, extra = () => ({})) {
  return JSON.stringify({
    type: "FeatureCollection",
    features: zones.map((zone) => ({
      type: "Feature",
      id: zone.id,
      properties: { ...properties(zone), ...extra(zone) },
      geometry:
        zone.volumes.length === 1
          ? { type: "Polygon", coordinates: polygonOf(zone.volumes[0]) }
          : { type: "MultiPolygon", coordinates: zone.volumes.map(polygonOf) },
    })),
  });
}

export function toCSV(zones, extra = () => ({})) {
  const rows = zones.map((zone) => ({ ...properties(zone), ...extra(zone) }));
  const cell = (value) => `"${String(value).replaceAll('"', '""')}"`;
  const lines = [Object.keys(rows[0]), ...rows.map(Object.values)].map((row) => row.map(cell).join(","));
  // The BOM makes Excel read the Cyrillic as UTF-8.
  return "\uFEFF" + lines.join("\r\n");
}
