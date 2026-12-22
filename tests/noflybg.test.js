// Run with: node --test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dataIssues, isExplained, isMicro, isOpaque, isStrict, signals } from "../js/anomalies.js";
import { withoutContacts } from "../js/contacts.js";
import { diffZones } from "../js/diff.js";
import { altitudeBands, parseDataset, parseZone, zonesAt } from "../js/ed269.js";
import { toCSV, toGeoJSON } from "../js/export.js";

const json = JSON.parse(readFileSync(new URL("../data/BGRZoneVersion 22-12-2026.json", import.meta.url), "utf8"));
const { zones } = parseDataset(json);
const named = (name) => zones.find((zone) => zone.name === name);

const square = (size, limits = {}, extra = {}) =>
  parseZone({
    identifier: "SQ", name: "Square-0000001", restriction: "PROHIBITED", reason: ["SENSITIVE"], message: "",
    regulationExemption: "NO", applicability: [{ permanent: "YES" }],
    zoneAuthority: [{ name: "ГД ГВА", email: "uas@caa.bg", phone: "00359 2 937 1096", purpose: "INFORMATION", intervalBefore: "", contactName: "" }],
    geometry: [{
      lowerLimit: 0, upperLimit: 120, ...limits,
      horizontalProjection: { type: "Polygon", coordinates: [[[25, 42], [25 + size, 42], [25 + size, 42 + size], [25, 42 + size], [25, 42]]] },
    }],
    ...extra,
  });

test("parses every zone with a real area and a centroid", () => {
  assert.equal(zones.length, 890);
  for (const zone of zones) assert.ok(zone.area > 0 && zone.centroid.every(Number.isFinite), zone.fullName);
});

test("computes polygon area and centroid", () => {
  const zone = square(0.01);
  const expected = 1111.95 * 1111.95 * Math.cos((42.005 * Math.PI) / 180);
  assert.ok(Math.abs(zone.area / expected - 1) < 0.001);
  assert.ok(Math.abs(zone.centroid[0] - 42.005) < 1e-5 && Math.abs(zone.centroid[1] - 25.005) < 1e-5);
});

test("finds circles and polygons at a point", () => {
  assert.ok(zonesAt(zones, [42.66669, 23.414426]).includes(named("А1")));
  assert.equal(zonesAt([square(0.01)], [42.005, 25.005]).length, 1);
  assert.equal(zonesAt([square(0.01)], [42.005, 25.02]).length, 0);
});

test("splits altitude into bands with the strictest restriction", () => {
  const low = square(0.01, { upperLimit: 50 });
  const high = square(0.01, { lowerLimit: 50 }, { restriction: "REQ_AUTHORISATION" });
  assert.deepEqual(altitudeBands([low, high], [42.005, 25.005]), [
    { lower: 0, upper: 50, restriction: "PROHIBITED" },
    { lower: 50, upper: 120, restriction: "REQ_AUTHORISATION" },
  ]);
  assert.deepEqual(altitudeBands([], [42, 25]), [{ lower: 0, upper: 120, restriction: null }]);
});

test("separates code names from named sites", () => {
  for (const name of ["Зона H001", "Зона H006", "ВП_Сливен", "LBR5", "DR Zone 19", "А1"]) assert.ok(isOpaque(named(name)), name);
  for (const name of ["MIL_269", "HAIL1", "AEC", "Dunarit1", "Elatsite", "ARSENAL1", "София (LBSF)"]) assert.ok(!isOpaque(named(name)), name);
  assert.ok(isExplained(named("Beli Iskar")));
  assert.ok(zones.filter((zone) => zone.name.startsWith("MP")).every(isExplained));
});

test("does not flag what is normal for a military site", () => {
  assert.deepEqual(signals(named("MIL_269")), ["Имейлът е в безплатна поща (abv, gmail и др.)"]);
  const barracks = square(0.001, {}, { name: "MIL_1", zoneAuthority: [{ name: "СВ.", purpose: "NOTIFICATION", intervalBefore: "", contactNotes: ["email", "phone", "mobile"] }] });
  assert.deepEqual(signals(barracks), []);
});

test("replaces personal contacts with notes", () => {
  const clean = (contact) => withoutContacts({ zoneAuthority: [{ name: "СВ.", contactName: "Иван Примеров", ...contact }] }).zoneAuthority[0];
  const authority = clean({ email: "primer@abv.bg", phone: "+359 888 000 000" });
  assert.deepEqual(authority, { name: "СВ.", contactNotes: ["email", "freemail", "phone", "mobile", "plus"] });
  assert.deepEqual(clean({ email: "uas@caa.bg", phone: "00359 2 937 1096" }).contactNotes, []);
  assert.ok(clean({ email: "", phone: "00000" }).contactNotes.includes("email"));
  assert.ok(clean({ email: "", phone: "888 000000/00000" }).contactNotes.includes("malformed"));
  for (const phone of ["0888 000000/00000", "02 90 00 000  0888000000"]) assert.ok(clean({ email: "", phone }).contactNotes.includes("mobile"), phone);
  for (const phone of ["00359 2 937 1007", "02 90 00000", "00000"]) assert.ok(!clean({ email: "", phone }).contactNotes.includes("mobile"), phone);
  for (const zone of json.features) for (const a of zone.zoneAuthority) assert.ok(!("email" in a || "phone" in a || "contactName" in a));
});

test("flags micro and strict zones", () => {
  assert.ok(isMicro(named("DR Zone 2")));
  assert.ok(!zones.filter((zone) => isMicro(zone)).some((zone) => zone.reasons.includes("AIR_TRAFFIC")));
  assert.equal(zones.filter(isStrict).length, 223);
});

test("reports contradictory records", () => {
  assert.match(dataIssues(named("DR Zone 25")).join(), /извън България/);
  assert.match(dataIssues(named("Optics")).join(), /Нулева височина/);
  assert.match(dataIssues(named("TECHNOIMPORTEXPORT")).join(), /210 дни/);
});

test("diffs by identifier and falls back to the name", () => {
  const next = structuredClone(json);
  next.features[0].message = "променено";
  next.features[1].identifier = "REISSUED";
  const [gone] = next.features.splice(5, 1);
  next.features.push({ ...structuredClone(gone), identifier: "NEW", name: "New zone" });
  const diff = diffZones(zones, parseDataset(next).zones);
  assert.deepEqual(diff.added.map((zone) => zone.id), ["NEW"]);
  assert.deepEqual(diff.removed.map((zone) => zone.id), [gone.identifier]);
  assert.deepEqual(diff.modified.map(({ changes }) => changes.map((change) => change.label)), [["Съобщение"]]);
});

test("exports closed GeoJSON rings and one CSV record per zone", () => {
  const { features } = JSON.parse(toGeoJSON(zones));
  assert.equal(features.length, 890);
  for (const { geometry } of features) for (const ring of geometry.coordinates) assert.deepEqual(ring[0], ring.at(-1));
  assert.equal(toCSV(zones.slice(0, 1)).split("\r\n").length, 2);
});
