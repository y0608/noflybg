// ED-269 parsing and geometry. No DOM and no Leaflet here, so it runs in Node tests too.

import { withoutContacts } from "./contacts.js";

const EARTH_RADIUS = 6371008.8;
const rad = (deg) => (deg * Math.PI) / 180;

export const RESTRICTIONS = ["PROHIBITED", "REQ_AUTHORISATION", "CONDITIONAL"];

export function distance([lat1, lng1], [lat2, lng2]) {
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(a));
}

// Signed area (m²) and centroid of one ring, projected to a plane around its first point.
function ringMoments(ring) {
  const [lat0, lng0] = ring[0];
  const kx = rad(1) * EARTH_RADIUS * Math.cos(rad(lat0));
  const ky = rad(1) * EARTH_RADIUS;
  let area = 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < ring.length; i++) {
    const [latA, lngA] = ring[i];
    const [latB, lngB] = ring[(i + 1) % ring.length];
    const [xa, ya, xb, yb] = [(lngA - lng0) * kx, (latA - lat0) * ky, (lngB - lng0) * kx, (latB - lat0) * ky];
    const cross = xa * yb - xb * ya;
    area += cross / 2;
    mx += ((xa + xb) * cross) / 6;
    my += ((ya + yb) * cross) / 6;
  }
  return { area: Math.abs(area), centroid: [lat0 + my / area / ky, lng0 + mx / area / kx] };
}

function inRing([lat, lng], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [latA, lngA] = ring[i];
    const [latB, lngB] = ring[j];
    if (latA > lat !== latB > lat && lng < ((lngB - lngA) * (lat - latA)) / (latB - latA) + lngA) inside = !inside;
  }
  return inside;
}

function parseVolume(geometry) {
  const shape = geometry.horizontalProjection;
  const limits = {
    lower: geometry.lowerLimit,
    upper: geometry.upperLimit,
    lowerRef: geometry.lowerVerticalReference,
    upperRef: geometry.upperVerticalReference,
  };
  if (shape.type === "Circle") {
    const [lng, lat] = shape.center;
    return { ...limits, type: "Circle", center: [lat, lng], radius: shape.radius, centroid: [lat, lng], area: Math.PI * shape.radius ** 2 };
  }
  if (shape.type === "Polygon") {
    const rings = shape.coordinates.map((ring) => ring.map(([lng, lat]) => [lat, lng]));
    const [outer, ...holes] = rings.map(ringMoments);
    return {
      ...limits,
      type: "Polygon",
      rings,
      centroid: outer.centroid,
      area: outer.area - holes.reduce((sum, hole) => sum + hole.area, 0),
    };
  }
  throw new Error(`Непозната геометрия: ${shape.type}`);
}

export function parseZone(source) {
  const feature = withoutContacts(source);
  const volumes = feature.geometry.map(parseVolume);
  const largest = volumes.reduce((a, b) => (b.area > a.area ? b : a));
  const area = volumes.reduce((sum, volume) => sum + volume.area, 0);
  return {
    id: feature.identifier,
    fullName: feature.name.trim(),
    // "HAIL12-0000345" -> "HAIL12": the seven digits are the registry's serial number.
    name: feature.name.trim().replace(/-\d{7}$/, ""),
    restriction: feature.restriction,
    reasons: feature.reason,
    explanation: (feature.otherReasonInfo ?? "").replace(/\s+/g, " ").trim(),
    message: feature.message.trim(),
    exemption: feature.regulationExemption,
    applicability: feature.applicability,
    authorities: feature.zoneAuthority,
    volumes,
    lower: Math.min(...volumes.map((v) => v.lower)),
    upper: Math.max(...volumes.map((v) => v.upper)),
    area,
    centroid: largest.centroid,
    // Radius of a circle with the same area, so circles and polygons sort together.
    radius: Math.sqrt(area / Math.PI),
    raw: feature,
  };
}

export function parseDataset(json) {
  if (!Array.isArray(json?.features) || !json.features[0]?.geometry?.[0]?.horizontalProjection) {
    throw new Error("Файлът не е в очаквания формат ED-269: липсва features[] със зони.");
  }
  return { title: json.title, zones: json.features.map(parseZone) };
}

export const isElevated = (zone) => zone.lower > 0;

export function volumeContains(volume, point) {
  if (volume.type === "Circle") return distance(volume.center, point) <= volume.radius;
  // Even-odd over all rings, so a point in a hole is outside.
  return volume.rings.filter((ring) => inRing(point, ring)).length % 2 === 1;
}

export const zonesAt = (zones, point) => zones.filter((zone) => zone.volumes.some((v) => volumeContains(v, point)));

// Splits the air above a point into bands and gives each the strictest restriction that applies.
export function altitudeBands(zones, point) {
  const volumes = zones.flatMap((zone) =>
    zone.volumes.filter((v) => volumeContains(v, point)).map((v) => ({ zone, lower: v.lower, upper: v.upper })),
  );
  const limits = [...new Set([0, 120, ...volumes.flatMap((v) => [v.lower, v.upper])])].sort((a, b) => a - b);
  const bands = [];
  for (let i = 0; i < limits.length - 1; i++) {
    const active = volumes.filter((v) => v.lower <= limits[i] && v.upper >= limits[i + 1]).map((v) => v.zone);
    const restriction = RESTRICTIONS.find((r) => active.some((zone) => zone.restriction === r)) ?? null;
    const previous = bands.at(-1);
    if (previous?.restriction === restriction) previous.upper = limits[i + 1];
    else bands.push({ lower: limits[i], upper: limits[i + 1], restriction });
  }
  return bands;
}

// "P05DT00H00M" -> 5; an empty interval -> null.
export function leadDays(authority) {
  const match = authority.intervalBefore.match(/^P(\d+)D/);
  return match ? Number(match[1]) : null;
}
