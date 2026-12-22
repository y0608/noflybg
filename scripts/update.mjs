// Downloads the current zones from the DG CAA portal. Run with: node scripts/update.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { withoutContacts } from "../js/contacts.js";
import { parseDataset } from "../js/ed269.js";

// The same request as the public "Изтегляне на JSON" button on https://uas.caa.bg
const SOURCE = "https://uas.caa.bg/api/common/GvaMap/ExportZonesJson";
const data = (name) => new URL(`../data/${encodeURIComponent(name)}`, import.meta.url);

setDefaultAutoSelectFamilyAttemptTimeout(5000); // The default 250 ms per address fails on a slow connection.
const response = await fetch(SOURCE, { headers: { "User-Agent": "noflybg-updater" }, signal: AbortSignal.timeout(60_000) });
if (!response.ok) throw new Error(`${SOURCE} returned ${response.status}`);
const json = await response.json();
parseDataset(json); // Throws if the format changed, so a broken file is never published.
if (!/^BGRZoneVersion \d{2}-\d{2}-\d{4}$/.test(json.title)) throw new Error(`Unexpected title: ${json.title}`);
json.features = json.features.map(withoutContacts); // Personal contacts never reach the repository.

const latest = JSON.parse(readFileSync(data("latest.json"), "utf8"));
const current = JSON.parse(readFileSync(data(latest.file), "utf8"));
// The title may carry a new date even when no zone changed, so only the zones are compared.
if (JSON.stringify(current.features) === JSON.stringify(json.features)) {
  console.log(`No changes since ${latest.file}`);
} else {
  latest.file = `${json.title}.json`;
  writeFileSync(data(latest.file), JSON.stringify(json, null, 2) + "\n");
  console.log(`Saved ${latest.file}: ${json.features.length} zones, was ${current.features.length}`);
}
// Written on every run, because the site shows when the data was last checked.
latest.checked = new Date().toISOString().slice(0, 10);
writeFileSync(data("latest.json"), JSON.stringify(latest, null, 2) + "\n");
