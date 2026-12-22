import { CONTACT_NOTES } from "./contacts.js";
import { leadDays } from "./ed269.js";

const STANDARD_AUTHORITY = "ГД ГВА";

// Up to five letters and a number (HAIL12, MIL_7, Зона H001, А1), a bare acronym (AEC),
// or a known placeholder. Longer words such as ARSENAL1 or Dunarit2 do name the site.
const CODE_NAMES = [
  /^(?:(?:Зона|DR Zone)[\s-]*)?\p{Lu}{0,5}[\s_-]*\d+$/u,
  /^\p{Lu}{1,4}$/u,
  /^ВП_/,
  /^SENSITIVE/,
];
// Airspace and list references such as "TRA32B D207" or "LBR3, И21" are codes as well.
const CODE_EXPLANATION = /^(?:(?:Зона|\p{Lu}{1,5})?[\s-]*\p{Lu}?\d+\p{Lu}?[\s,]*)+$/u;
const EMPTY_EXPLANATION = /^(?:Да се уведоми|Security zone|активна от)/i;

// What a code most likely stands for. These zones are not flagged as unexplained; the UI presents the meaning as a guess.
const CODE_HINTS = {
  AEC: "атомна електроцентрала (АЕЦ)",
  EMKO: "обект на фирма „ЕМКО“",
  HAIL: "площадка за борба с градушките",
  ICGB: "газовата връзка с Гърция",
  LUK: "обект на „Лукойл“",
  MIL: "военен обект",
  NEK: "обект на НЕК",
  RAO: "обект за радиоактивни отпадъци",
  TOPLO: "топлофикация",
  VMZ: "обект на ВМЗ (Вазовски машиностроителни заводи)",
};

export const codeFamily = (zone) => zone.name.replace(/[\s_-]*\d.*$/u, "") || zone.name;
export const codeHint = (zone) => CODE_HINTS[codeFamily(zone)] ?? null;
export const hasCodeName = (zone) => CODE_NAMES.some((pattern) => pattern.test(zone.name));
export const isExplained = (zone) =>
  zone.explanation !== "" && !CODE_EXPLANATION.test(zone.explanation) && !EMPTY_EXPLANATION.test(zone.explanation);

// The file mixes Latin and Cyrillic look-alikes ("A1 BULGARIA" / "А1 BULGARIA") and "СВ." / "СВ..".
const LOOKALIKES = Object.fromEntries([..."АВЕКМНОРСТХ"].map((letter, i) => [letter, "ABEKMHOPCTX"[i]]));
const authorityKey = (name) =>
  name.trim().replace(/\.+$/, "").toUpperCase().replace(/[АВЕКМНОРСТХ]/g, (letter) => LOOKALIKES[letter]);

// Army, air force, navy, logistics, special forces, the military university, the Guards Unit and the ministry.
const MILITARY = new Set(["СВ", "ВВС", "ВМС", "ВА", "КЛП", "НВУ", "СКС", "СКСО", "МО", "Национална гвардейска част"].map(authorityKey));
const isMilitary = (authority) => MILITARY.has(authorityKey(authority.name));

export const AUTHORITY_CHECKS = [
  { id: "outside", label: "Орган извън ГД ГВА и армията", test: (a) => a.name !== STANDARD_AUTHORITY && !isMilitary(a) },
  { id: "military", label: "Военен орган", test: isMilitary },
  ...Object.entries(CONTACT_NOTES).map(([id, { label }]) => ({ id, label, test: (a) => a.contactNotes.includes(id) })),
  { id: "short", label: "Срок под 5 дни", test: (a) => leadDays(a) !== null && leadDays(a) < 5 },
  { id: "nolead", label: "Празно поле за срок", test: (a) => leadDays(a) === null },
  { id: "nomessage", label: "Празно съобщение", test: (a, zone) => zone.message === "" },
];

export function zonesByAuthority(zones) {
  const groups = new Map();
  for (const zone of zones) {
    for (const { name } of zone.authorities) {
      const key = authorityKey(name);
      if (!groups.has(key)) groups.set(key, { label: name.trim(), zones: [] });
      groups.get(key).zones.push(zone);
    }
  }
  return [...groups.values()].sort((a, b) => a.zones.length - b.zones.length);
}

export function zonesByCode(zones) {
  return Object.entries(Object.groupBy(zones, codeFamily))
    .map(([label, members]) => ({ label, zones: members }))
    .sort((a, b) => a.zones.length - b.zones.length);
}

function messageDays(message) {
  if (/1 месец/.test(message)) return 30;
  const match = message.match(/(\d+)\s*(?:работни|раб\.)?\s*дни/);
  return match ? Number(match[1]) : null;
}

export function dataIssues(zone) {
  const issues = [];
  const [lat, lng] = zone.centroid;
  if (lat < 41.2 || lat > 44.22 || lng < 22.3 || lng > 31) issues.push("Координатите са извън България");
  if (zone.upper <= zone.lower) issues.push(`Нулева височина: ${zone.lower}–${zone.upper} m`);
  if (zone.restriction !== "PROHIBITED" && /^Забраняват се/.test(zone.message)) {
    issues.push("Съобщението казва „забраняват се“, но зоната не е PROHIBITED");
  }
  const stated = messageDays(zone.message);
  for (const authority of zone.authorities) {
    const lead = leadDays(authority);
    if (stated !== null && lead !== null && stated !== lead) issues.push(`Срок ${stated} дни в съобщението, ${lead} в intervalBefore`);
    if (lead > 60) issues.push(`Необичайно дълъг срок: ${lead} дни`);
  }
  return issues;
}

// Airfields, heliports and hospital pads are all tagged AIR_TRAFFIC.
export const isMicro = (zone, limit = 500) =>
  !zone.reasons.includes("AIR_TRAFFIC") && Math.round(zone.radius) < limit;

export const isStrict = (zone) => zone.restriction === "PROHIBITED" && zone.exemption === "NO";
export const isOpaque = (zone) => hasCodeName(zone) && !isExplained(zone) && !codeHint(zone);

const authorityFlag = (id) => {
  const { test } = AUTHORITY_CHECKS.find((check) => check.id === id);
  return (zone) => zone.authorities.some((authority) => test(authority, zone));
};
const usesOutsideAuthority = authorityFlag("outside");
const usesFreeMail = authorityFlag("freemail");
const hasMalformedPhone = authorityFlag("malformed");
const hasShortLead = authorityFlag("short");

// One plain sentence per signal; the ranking is just their count. Only things that are odd for that kind of zone
// belong here: a small, prohibited barracks with a military contact is normal and gets none.
export function signals(zone) {
  const opaque = isOpaque(zone);
  return [
    opaque && `Името „${zone.name}“ е само код и файлът не казва какъв е обектът`,
    opaque && isMicro(zone) && `Малка зона с неясна цел: радиус около ${Math.round(zone.radius)} m`,
    usesOutsideAuthority(zone) && `Органът не е ГД ГВА или армията: ${zone.authorities[0].name.trim()}`,
    usesFreeMail(zone) && CONTACT_NOTES.freemail.label,
    hasMalformedPhone(zone) && CONTACT_NOTES.malformed.label,
    hasShortLead(zone) && "Срок под 5 дни",
    ...dataIssues(zone),
  ].filter(Boolean);
}
