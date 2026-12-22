const FIELDS = {
  name: "Име",
  restriction: "Ограничение",
  reason: "Причина",
  otherReasonInfo: "Обяснение",
  message: "Съобщение",
  regulationExemption: "regulationExemption",
  applicability: "Валидност",
  zoneAuthority: "Орган и контакт",
  geometry: "Геометрия и височина",
};

function changedFields(before, after) {
  return Object.keys(FIELDS)
    .filter((key) => JSON.stringify(before.raw[key]) !== JSON.stringify(after.raw[key]))
    .map((key) => ({ label: FIELDS[key], before: before.raw[key], after: after.raw[key] }));
}

// Zones match by identifier, then by full name in case an export issued new identifiers.
export function diffZones(oldZones, newZones) {
  const oldById = new Map(oldZones.map((zone) => [zone.id, zone]));
  const newIds = new Set(newZones.map((zone) => zone.id));
  const oldByName = new Map(oldZones.filter((zone) => !newIds.has(zone.id)).map((zone) => [zone.fullName, zone]));

  const matched = new Set();
  const added = [];
  const modified = [];
  for (const zone of newZones) {
    const before = oldById.get(zone.id) ?? oldByName.get(zone.fullName);
    if (!before || matched.has(before)) {
      added.push(zone);
      continue;
    }
    matched.add(before);
    const changes = changedFields(before, zone);
    if (changes.length) modified.push({ zone, before, changes });
  }
  return { added, modified, removed: oldZones.filter((zone) => !matched.has(zone)) };
}
