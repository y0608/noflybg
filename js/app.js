import { RESTRICTIONS, altitudeBands, distance, isElevated, leadDays, parseDataset, zonesAt } from "./ed269.js";
import {
  AUTHORITY_CHECKS, codeHint, dataIssues, isExplained, isMicro, isOpaque, isStrict,
  signals, zonesByAuthority, zonesByCode,
} from "./anomalies.js";
import { CONTACT_NOTES } from "./contacts.js";
import { diffZones } from "./diff.js";
import { toCSV, toGeoJSON } from "./export.js";
import { COLORS, createMap } from "./map.js";

const LIST_LIMIT = 200;

const RESTRICTION_LABELS = { PROHIBITED: "Забранена", REQ_AUTHORISATION: "С разрешение", CONDITIONAL: "При условия" };
const REASON_LABELS = {
  SENSITIVE: "Чувствителен обект",
  PRIVACY: "Поверителност",
  AIR_TRAFFIC: "Въздушен трафик",
  NATURE: "Природа",
  FOREIGN_TERRITORY: "Чужда територия",
  SECURITY: "Сигурност",
};
const PURPOSE_LABELS = { AUTHORIZATION: "разрешение", NOTIFICATION: "уведомяване", INFORMATION: "информация" };
const CHANGE_LABELS = { added: "Нова", modified: "Променена", removed: "Премахната" };

const $ = (id) => document.getElementById(id);

// Every value goes in as text, so a dropped file cannot inject markup.
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && key !== "list") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== false));
  return node;
}

const external = (href, label) => h("a", { href, target: "_blank", rel: "noopener", className: "button" }, label);
const number = (value, digits = 0) => value.toLocaleString("bg-BG", { maximumFractionDigits: digits });
const formatArea = (m2) =>
  m2 < 10_000 ? `${number(m2)} m²` : `${number(m2 / 10_000, m2 < 1_000_000 ? 2 : 0)} ha (${number(m2)} m²)`;
const formatDistance = (m) => (m < 1000 ? `${number(m)} m` : `${number(m / 1000, 1)} km`);
const formatPoint = ([lat, lng]) => `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
const zoneCount = (n) => `${number(n)} ${n === 1 ? "зона" : "зони"}`;

const state = {
  dataset: null,
  view: "map",
  filters: { restrictions: new Set(RESTRICTIONS), ground: true, elevated: true, reasons: new Set(), query: "" },
  category: "top",
  microLimit: 500,
  authorityCheck: "outside",
  strictOnly: false,
  previous: null,
  diff: null,
};

const map = createMap($("map"), (point, nearby) => showPoint(point, nearby));

// ---------- What is currently shown ----------

function filteredZones() {
  const { restrictions, ground, elevated, reasons, query } = state.filters;
  const needle = query.trim().toLowerCase();
  return state.dataset.zones.filter(
    (zone) =>
      restrictions.has(zone.restriction) &&
      (isElevated(zone) ? elevated : ground) &&
      (reasons.size === 0 || zone.reasons.some((reason) => reasons.has(reason))) &&
      (!needle ||
        [zone.id, zone.fullName, zone.explanation, zone.message, ...zone.authorities.map((a) => a.name)]
          .join(" ").toLowerCase().includes(needle)),
  );
}

const byArea = (zones) => zones.toSorted((a, b) => a.area - b.area);
const passesCheck = (zone, id) => {
  const { test } = AUTHORITY_CHECKS.find((check) => check.id === id);
  return zone.authorities.some((authority) => test(authority, zone));
};

const CATEGORIES = [
  {
    id: "top",
    label: "Най-много сигнали",
    about: "Зони с поне два сигнала. Очакваното за вида обект не се брои: малка забранена зона около казарма е нормална.",
    find: (zones) => zones.filter((zone) => signals(zone).length >= 2).toSorted((a, b) => signals(b).length - signals(a).length),
    note: (zone) => signals(zone).join(". "),
  },
  {
    id: "opaque",
    label: "Име, което е само код",
    about: "Името е само код, например LBR5, и нито файлът, нито кодът подсказват какъв е обектът. Познатите кодове (MIL, HAIL, NEK и др.) не са тук. Подредени от най-редките кодове към най-честите.",
    find: (zones) => zones.filter(isOpaque),
    groups: zonesByCode,
    note: (zone) => zone.explanation || "Без обяснение във файла",
  },
  {
    id: "micro",
    label: "Микро зони",
    about: "Най-малките зони, без летищата и болничните площадки. За полигоните се смята радиусът на кръг със същата площ.",
    controls: microControls,
    find: (zones) => byArea(zones.filter((zone) => isMicro(zone, state.microLimit))),
    note: (zone) => `Радиус ${number(zone.radius)} m, площ ${formatArea(zone.area)}`,
  },
  {
    id: "authority",
    label: "Нестандартни контакти",
    about: "Стандартният контакт е ГД ГВА, uas@caa.bg и 02 937 1096. Самите контакти не се показват тук, а са в официалния файл на ГД ГВА.",
    controls: authorityControls,
    find: (zones) => zones.filter((zone) => passesCheck(zone, state.authorityCheck)),
    groups: zonesByAuthority,
    note: (zone) => {
      const [authority] = zone.authorities;
      const lead = leadDays(authority);
      return [...contactNotes(authority), lead === null ? "Без срок" : `Срок ${lead} дни`].join(". ");
    },
  },
  {
    id: "strict",
    label: "Пълна забрана",
    about: "PROHIBITED с regulationExemption „NO“.",
    controls: strictControls,
    find: (zones) =>
      byArea(zones.filter((zone) => isStrict(zone) && !(state.strictOnly && zone.authorities.some((a) => a.purpose === "AUTHORIZATION")))),
    note: (zone) => `Контактът е за ${purposes(zone)}`,
  },
  {
    id: "data",
    label: "Противоречия в данните",
    about: "Записи, които си противоречат или изглеждат сгрешени.",
    find: (zones) => zones.filter((zone) => dataIssues(zone).length).toSorted((a, b) => dataIssues(b).length - dataIssues(a).length),
    note: (zone) => dataIssues(zone).join(". "),
  },
];
const contactNotes = (authority) => authority.contactNotes.map((id) => CONTACT_NOTES[id].label);
const currentCategory = () => CATEGORIES.find((category) => category.id === state.category);
const purposes = (zone) => zone.authorities.map((a) => PURPOSE_LABELS[a.purpose] ?? a.purpose).join(", ");

function diffItems() {
  if (!state.diff) return [];
  return [
    ...state.diff.added.map((zone) => ({ zone, change: "added" })),
    ...state.diff.modified.map(({ zone, before, changes }) => ({ zone, before, changes, change: "modified" })),
    ...state.diff.removed.map((zone) => ({ zone, change: "removed" })),
  ];
}

// ---------- Sidebar ----------

function render() {
  for (const tab of document.querySelectorAll("[role=tab]")) tab.setAttribute("aria-selected", tab.dataset.view === state.view);
  $("panel").setAttribute("aria-labelledby", `tab-${state.view}`);
  if (state.dataset) ({ map: renderMapView, anomalies: renderAnomalies, diff: renderDiff })[state.view]();
}

function checkbox(label, count, checked, onchange, color) {
  return h("label", { className: "check" },
    h("input", { type: "checkbox", checked, onchange: (event) => onchange(event.target.checked) }),
    color ? h("span", { className: "swatch", style: `--c:${color}` }) : null,
    h("span", {}, label),
    h("span", { className: "count" }, number(count)));
}

const toggle = (set, value) => (on) => {
  if (on) set.add(value);
  else set.delete(value);
  renderResults();
};

function renderMapView() {
  const { zones } = state.dataset;
  const { filters } = state;
  const count = (test) => zones.filter(test).length;
  const reasons = [...new Set(zones.flatMap((zone) => zone.reasons))];
  $("panel").replaceChildren(
    h("p", { className: "hint" }, "Кликни навсякъде по картата, за да видиш всички зони в тази точка."),
    h("input", {
      type: "search", value: filters.query, placeholder: "Име, код, обяснение или орган", ariaLabel: "Търсене в зоните",
      oninput: (event) => { filters.query = event.target.value; renderResults(); },
    }),
    h("fieldset", {}, h("legend", {}, "Ограничение"),
      RESTRICTIONS.map((r) =>
        checkbox(RESTRICTION_LABELS[r], count((z) => z.restriction === r), filters.restrictions.has(r), toggle(filters.restrictions, r), COLORS[r]))),
    h("fieldset", {}, h("legend", {}, "Височина"),
      checkbox("От земята нагоре", count((z) => !isElevated(z)), filters.ground, (on) => { filters.ground = on; renderResults(); }),
      checkbox("Само над определена височина (пунктир)", count(isElevated), filters.elevated, (on) => { filters.elevated = on; renderResults(); })),
    h("fieldset", {}, h("legend", {}, "Причина (без избор: всички)"),
      reasons.map((r) => checkbox(REASON_LABELS[r] ?? r, count((z) => z.reasons.includes(r)), filters.reasons.has(r), toggle(filters.reasons, r)))),
    h("div", { id: "results" }),
  );
  renderResults();
}

function renderResults() {
  const zones = filteredZones();
  map.show(zones);
  $("results").replaceChildren(exportBar(zones), ...(state.filters.query.trim() ? [zoneList(zones)] : []));
}

function renderAnomalies() {
  const { zones } = state.dataset;
  const category = currentCategory();
  $("panel").replaceChildren(
    h("div", { className: "categories" },
      CATEGORIES.map((item) =>
        h("button", {
          ariaPressed: String(item === category),
          onclick: () => { state.category = item.id; renderAnomalies(); },
        }, h("span", {}, item.label), h("span", { className: "count" }, number(item.find(zones).length))))),
    h("p", { className: "hint" }, category.about),
    ...(category.controls ? [category.controls()] : []),
    h("div", { id: "results" }),
  );
  renderCategoryResults();
}

function renderCategoryResults() {
  const category = currentCategory();
  const zones = category.find(state.dataset.zones);
  map.show(zones);
  document.querySelector(".categories [aria-pressed=true] .count").textContent = number(zones.length);
  $("results").replaceChildren(
    exportBar(zones),
    ...(category.groups
      ? category.groups(zones).map((group) => zoneGroup(group, category.note))
      : [zoneList(zones, category.note)]),
  );
}

function microControls() {
  const output = h("output", {}, `${state.microLimit} m`);
  return h("label", { className: "slider" }, "Радиус под ", output,
    h("input", {
      type: "range", min: 20, max: 1000, step: 10, value: state.microLimit,
      oninput: (event) => {
        state.microLimit = Number(event.target.value);
        output.textContent = `${state.microLimit} m`;
        renderCategoryResults();
      },
    }));
}

function authorityControls() {
  return h("select", {
    ariaLabel: "Вид отклонение",
    onchange: (event) => { state.authorityCheck = event.target.value; renderCategoryResults(); },
  }, AUTHORITY_CHECKS.map(({ id, label }) =>
    h("option", { value: id, selected: id === state.authorityCheck },
      `${label} (${state.dataset.zones.filter((zone) => passesCheck(zone, id)).length})`)));
}

function strictControls() {
  const { zones } = state.dataset;
  const exempt = zones.filter((zone) => zone.exemption === "NO").length;
  return h("div", {},
    h("p", { className: "hint" },
      `Полето е „NO“ при ${exempt} от ${zones.length} зони, така че само по себе си не отличава нищо. По-показателно е дали контактът е за разрешение.`),
    checkbox("Само без контакт за разрешение",
      zones.filter((z) => isStrict(z) && !z.authorities.some((a) => a.purpose === "AUTHORIZATION")).length,
      state.strictOnly, (on) => { state.strictOnly = on; renderCategoryResults(); }));
}

function renderDiff() {
  const { dataset, previous } = state;
  const items = diffItems();
  const changeOf = new Map(items.map((item) => [item.zone, item.change]));
  map.show(items.map((item) => item.zone), (zone) => COLORS[changeOf.get(zone)]);
  $("panel").replaceChildren(
    h("p", { className: "hint" }, "Избери по-стар или по-нов BGRZoneVersion файл и виж какво се е променило между двете версии."),
    h("dl", { className: "versions" },
      h("dt", {}, "По-стар"), h("dd", {}, previous?.title ?? "няма избран файл"),
      h("dt", {}, "По-нов"), h("dd", {}, dataset.title)),
    h("div", { className: "actions" },
      h("label", { className: "button" }, "Избери файл за сравнение",
        h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: (event) => loadFile(event.target.files[0], setPrevious) })),
      previous ? h("button", { className: "button", onclick: swapVersions }, "Размени") : null),
    ...(previous
      ? [
          exportBar(items.map((item) => item.zone), (zone) => ({ change: changeOf.get(zone) })),
          ...["added", "modified", "removed"].map((change) => diffGroup(change, items.filter((item) => item.change === change))),
        ]
      : []),
  );
}

function diffGroup(change, items) {
  return h("details", { className: "group", open: items.length > 0 && items.length <= 50 },
    h("summary", {},
      h("span", { className: "swatch", style: `--c:${COLORS[change]}` }),
      h("span", {}, { added: "Нови", modified: "Променени", removed: "Премахнати" }[change]),
      h("span", { className: "count" }, number(items.length))),
    h("ul", { className: "zones" }, items.map(({ zone, changes }) => zoneRow(zone, changes?.map((c) => c.label).join(", ")))));
}

function zoneRow(zone, note) {
  return h("li", {},
    h("button", { onclick: () => openZone(zone) },
      h("span", { className: "swatch", style: `--c:${COLORS[zone.restriction]}`, title: RESTRICTION_LABELS[zone.restriction] ?? zone.restriction }),
      h("span", { className: "zone-name" }, zone.name),
      h("span", { className: "limits" }, `${zone.lower}–${zone.upper} m`),
      note ? h("span", { className: "note" }, note) : null));
}

function zoneList(zones, note = (zone) => zone.explanation) {
  if (!zones.length) return h("p", { className: "hint" }, "Няма такива зони.");
  const list = h("ul", { className: "zones" }, zones.slice(0, LIST_LIMIT).map((zone) => zoneRow(zone, note(zone))));
  if (zones.length > LIST_LIMIT) {
    const more = h("li", {}, h("button", {
      className: "more",
      onclick: () => more.replaceWith(...zones.slice(LIST_LIMIT).map((zone) => zoneRow(zone, note(zone)))),
    }, `Покажи още ${number(zones.length - LIST_LIMIT)}`));
    list.append(more);
  }
  return list;
}

function zoneGroup({ label, zones }, note) {
  return h("details", { className: "group" },
    h("summary", {}, h("span", {}, label), h("span", { className: "count" }, number(zones.length))),
    zoneList(zones, note));
}

function exportBar(zones, extra) {
  const save = (extension, type, content) => () => {
    const url = URL.createObjectURL(new Blob([content(zones, extra)], { type }));
    h("a", { href: url, download: `noflybg-${state.view === "anomalies" ? state.category : state.view}.${extension}` }).click();
    URL.revokeObjectURL(url);
  };
  return h("div", { className: "export" },
    h("strong", {}, zoneCount(zones.length)),
    h("button", { className: "button", disabled: !zones.length, onclick: save("geojson", "application/geo+json", toGeoJSON) }, "Свали GeoJSON"),
    h("button", { className: "button", disabled: !zones.length, onclick: save("csv", "text/csv", toCSV) }, "Свали CSV"));
}

// ---------- Drawer ----------

function openDrawer(title, back, ...content) {
  $("drawer").replaceChildren(
    h("header", {},
      back ? h("button", { className: "button", onclick: back }, "Назад") : null,
      h("h2", {}, title),
      h("button", { className: "button close", ariaLabel: "Затвори", onclick: closeDrawer }, "✕")),
    h("div", { className: "drawer-body" }, ...content.filter(Boolean)));
  $("drawer").hidden = false;
}

function closeDrawer() {
  $("drawer").hidden = true;
  map.clearMarks();
  history.replaceState(null, "", location.pathname);
}

// The inspector looks at every zone in the file, whatever the filters show.
function showPoint(point, nearby) {
  if (!state.dataset) return;
  history.replaceState(null, "", location.pathname);
  map.markPoint(point);
  const zones = zonesAt(state.dataset.zones, point).toSorted((a, b) => a.lower - b.lower || a.area - b.area);
  const close = nearby.filter((zone) => !zones.includes(zone));
  const removed = state.view === "diff" && state.diff ? zonesAt(state.diff.removed, point) : [];
  const row = (zone) => {
    const item = zoneRow(zone, [RESTRICTION_LABELS[zone.restriction] ?? zone.restriction, zone.explanation !== zone.name && zone.explanation].filter(Boolean).join(". "));
    item.firstChild.addEventListener("click", () => openZone(zone, () => showPoint(point, nearby)));
    return item;
  };
  openDrawer(zones.length ? `${zoneCount(zones.length)} в тази точка` : "Няма зона в тази точка", null,
    h("p", { className: "coords" }, formatPoint(point)),
    altitudeColumn(zones, point),
    zones.length
      ? h("ul", { className: "zones" }, zones.map(row))
      : h("p", { className: "hint" }, "Това не е разрешение за полет: общите правила за дронове важат и извън зоните."),
    close.length ? h("h3", {}, "Малки зони до точката") : null,
    close.length ? h("ul", { className: "zones" }, close.map(row)) : null,
    removed.length ? h("h3", {}, "Премахнати зони в тази точка") : null,
    removed.length ? h("ul", { className: "zones" }, removed.map(row)) : null);
}

function altitudeColumn(zones, point) {
  return h("div", { className: "column", role: "list", ariaLabel: "Ограничения по височина" },
    altitudeBands(zones, point).toReversed().map(({ lower, upper, restriction }) =>
      h("div", {
        role: "listitem",
        className: restriction ? "band" : "band free",
        style: `--c:${COLORS[restriction] ?? "transparent"}`,
      },
      h("span", { className: "band-range" }, `${lower}–${upper} m`),
      h("span", {}, restriction ? RESTRICTION_LABELS[restriction] : "Без зона"))));
}

function openZone(zone, back = null) {
  history.replaceState(null, "", `#${zone.id}`);
  map.select(zone);
  const [lat, lng] = zone.centroid;
  const change = state.view === "diff" ? diffItems().find((item) => item.zone === zone) : null;
  const found = signals(zone);
  const hint = codeHint(zone);
  openDrawer(zone.name, back,
    h("p", { className: "status", style: `--c:${COLORS[zone.restriction]}` },
      h("strong", {}, RESTRICTION_LABELS[zone.restriction] ?? zone.restriction), ` от ${zone.lower} до ${zone.upper} m`),
    change ? changeDetails(change) : null,
    zone.message ? h("p", {}, zone.message) : h("p", { className: "hint" }, "Файлът не съдържа съобщение за тази зона."),
    hint && !isExplained(zone)
      ? h("p", { className: "hint" }, `Вероятно ${hint}. Това е предположение по кода, а не информация от файла.`)
      : null,
    found.length ? h("div", { className: "signals" }, h("h3", {}, "Сигнали"), h("ul", {}, found.map((text) => h("li", {}, text)))) : null,
    h("h3", {}, "Какво има там"),
    h("div", { className: "actions" },
      external(`https://www.google.com/maps/@?api=1&map_action=map&center=${lat},${lng}&zoom=${zoomFor(zone)}&basemap=satellite`, "Google Maps"),
      external(`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=${zoomFor(zone)}/${lat}/${lng}`, "OpenStreetMap"),
      h("a", {
        href: "https://kais.cadastre.bg/bg/Map", target: "_blank", rel: "noopener", className: "button",
        onclick: () => navigator.clipboard.writeText(formatPoint(zone.centroid)),
      }, "Кадастър (КАИС)")),
    h("p", { className: "hint" },
      "КАИС не приема координати в адреса. Бутонът ги копира: в КАИС отвори „Позициониране по координати“, избери „Десетични градуси“ и ги въведи."),
    landmarkLookup(zone),
    h("h3", {}, "Данни за зоната"),
    facts([
      ["Причина", zone.reasons.map((r) => `${REASON_LABELS[r] ?? r} (${r})`).join(", ")],
      ["Обяснение", zone.explanation || "няма"],
      ["Височина", zone.volumes.map((v) => `${v.lower} m ${v.lowerRef} – ${v.upper} m ${v.upperRef}`).join("; ")],
      ["Форма", zone.volumes.map((v) => (v.type === "Circle" ? `Кръг, радиус ${number(v.radius)} m` : `Полигон, ${v.rings[0].length - 1} върха`)).join("; ")],
      ["Площ", formatArea(zone.area)],
      ["Център", formatPoint(zone.centroid)],
      ["Валидност", zone.applicability.map((a) => (a.permanent === "YES" ? "постоянна" : JSON.stringify(a))).join("; ")],
      ["regulationExemption", zone.exemption],
      ["Идентификатор", `${zone.id}, ${zone.fullName}`],
    ]),
    h("h3", {}, "Орган и контакт"),
    ...zone.authorities.map((authority) => facts([
      ["Орган", authority.name],
      ["Контакт за", PURPOSE_LABELS[authority.purpose] ?? authority.purpose],
      ["Срок", leadDays(authority) === null ? "не е посочен" : `${leadDays(authority)} дни (${authority.intervalBefore})`],
      ["Особености", contactNotes(authority).join(". ")],
    ])),
    h("p", { className: "hint" }, "Имената, имейлите и телефоните не се публикуват тук. За тях отвори портала на ГД ГВА, „Изтегляне на JSON“, и потърси ", zone.id, "."),
    h("div", { className: "actions" }, external("https://uas.caa.bg/", "Портал на ГД ГВА")),
    h("details", { className: "raw" }, h("summary", {}, "ED-269 запис, без контактите"), h("pre", {}, JSON.stringify(zone.raw, null, 2))));
}

const facts = (rows) => h("dl", { className: "facts" }, rows.flatMap(([term, value]) => [h("dt", {}, term), h("dd", {}, value || "няма")]));
const zoomFor = (zone) => Math.max(9, Math.min(19, Math.round(17 - Math.log2(Math.max(zone.radius, 1) / 200))));

function changeDetails({ change, changes }) {
  const text = (value) => (typeof value === "string" ? value : JSON.stringify(value, null, 1)) || "няма";
  return h("div", { className: "change", style: `--c:${COLORS[change]}` },
    h("h3", {}, CHANGE_LABELS[change]),
    (changes ?? []).map(({ label, before, after }) =>
      h("details", { open: typeof after === "string" },
        h("summary", {}, label),
        h("p", {}, "Преди: ", h("del", {}, text(before))),
        h("p", {}, "Сега: ", h("ins", {}, text(after))))));
}

// ---------- Address and landmarks ----------

// Kinds of places that tend to explain a zone, searched for across the whole zone.
const SITE_TAGS = [
  "landuse:industrial", "landuse:military", "landuse:quarry", "landuse:port", "military", "power:plant", "power:substation",
  "man_made", "aeroway", "waterway:dam", "amenity:prison", "amenity:hospital", "amenity:police", "amenity:fire_station",
  "office:diplomatic", "office:government",
];
const NOT_LANDMARKS = ["!highway", "!boundary", "!place"];
const lookups = new Map();

async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${new URL(url).host} върна грешка ${response.status}`);
  return response.json();
}

// Photon searches OpenStreetMap by distance; Nominatim's reverse search only returns what is right at the point.
async function placesNear([lat, lng], radius, tags) {
  const query = new URLSearchParams([["lat", lat], ["lon", lng], ["radius", radius], ["limit", 10], ...tags.map((tag) => ["osm_tag", tag])]);
  const { features } = await getJSON(`https://photon.komoot.io/reverse?${query}`);
  return features.map(({ properties, geometry: { coordinates: [lon, latitude] } }) => ({
    name: properties.name,
    kind: `${properties.osm_key}: ${properties.osm_value}`,
    url: `https://www.openstreetmap.org/${{ N: "node", W: "way", R: "relation" }[properties.osm_type]}/${properties.osm_id}`,
    away: distance([lat, lng], [latitude, lon]),
  }));
}

async function findPlaces(zone) {
  const found = await Promise.all([
    placesNear(zone.centroid, siteRange(zone), SITE_TAGS),
    placesNear(zone.centroid, 0.5, NOT_LANDMARKS),
  ]);
  const named = found.flat().filter((place) => place.name).sort((a, b) => a.away - b.away);
  return [...new Map(named.map((place) => [place.url, place])).values()];
}

// Photon is a free service and is sometimes down; then `places` is null and the address still shows.
async function lookup(zone) {
  if (lookups.has(zone.id)) return lookups.get(zone.id);
  const [lat, lng] = zone.centroid;
  const query = new URLSearchParams({ format: "jsonv2", lat, lon: lng, zoom: 18, "accept-language": "bg" });
  const [address, places] = await Promise.all([
    getJSON(`https://nominatim.openstreetmap.org/reverse?${query}`),
    findPlaces(zone).catch(() => null),
  ]);
  const result = { address: address.display_name, places };
  if (places) lookups.set(zone.id, result);
  return result;
}

const siteRange = (zone) => Math.min(5, Math.max(1, Math.ceil(zone.radius / 1000)));

function landmarkLookup(zone) {
  const result = h("div", { role: "status" });
  const button = h("button", {
    className: "button primary",
    onclick: async () => {
      button.disabled = true;
      result.replaceChildren(h("p", { className: "hint" }, "Търсене в OpenStreetMap…"));
      try {
        result.replaceChildren(landmarks(zone, await lookup(zone)));
        button.hidden = lookups.has(zone.id);
        button.disabled = false;
      } catch (error) {
        result.replaceChildren(h("p", { className: "error" }, `Търсенето не успя: ${error.message}. Опитай отново след малко.`));
        button.disabled = false;
      }
    },
  }, "Намери адрес и обекти наблизо");
  return h("div", { className: "lookup" }, button, result);
}

function landmarks(zone, { address, places }) {
  const addressLine = h("p", {}, address ?? "Няма адрес за тази точка.");
  if (!places) {
    return h("div", { className: "found" }, addressLine,
      h("p", { className: "error" }, "Търсенето на обекти наблизо не отговаря. Опитай отново след малко."));
  }
  return h("div", { className: "found" }, addressLine,
    places.length
      ? h("ul", { className: "landmarks" }, places.map((place) =>
          h("li", {},
            h("a", { href: place.url, target: "_blank", rel: "noopener" }, place.name),
            ` (${place.kind}), на ${formatDistance(place.away)} от центъра`)))
      : h("p", {}, `Няма отбелязани обекти до ${siteRange(zone)} km.`),
    places.length ? h("p", { className: "hint" }, "Данни от OpenStreetMap. Не е задължително зоната да е заради тези обекти.") : null);
}

// ---------- Loading files ----------

function setDataset(dataset, checked) {
  state.dataset = dataset;
  $("dataset").textContent = `${dataset.title}, ${zoneCount(dataset.zones.length)}${checked ? `. Проверено на ${checked}` : ""}`;
  closeDrawer();
  updateDiff();
}

function setPrevious(dataset) {
  state.previous = dataset;
  updateDiff();
}

function updateDiff() {
  state.diff = state.previous && diffZones(state.previous.zones, state.dataset.zones);
  render();
}

function swapVersions() {
  const { dataset, previous } = state;
  state.previous = dataset;
  setDataset(previous);
}

async function loadFile(file, apply) {
  try {
    apply(parseDataset(JSON.parse(await file.text())));
  } catch (error) {
    alert(`„${file.name}“ не може да се зареди. ${error.message}`);
  }
}

$("file").addEventListener("change", (event) => {
  loadFile(event.target.files[0], setDataset);
  event.target.value = "";
});

const dropzone = $("dropzone");
addEventListener("dragover", (event) => {
  event.preventDefault();
  dropzone.firstElementChild.textContent = state.view === "diff" ? "Пусни файла, за да го сравниш" : "Пусни файла, за да го заредиш";
  dropzone.hidden = false;
});
dropzone.addEventListener("dragleave", () => { dropzone.hidden = true; });
addEventListener("drop", (event) => {
  event.preventDefault();
  dropzone.hidden = true;
  const [file] = event.dataTransfer.files;
  if (file) loadFile(file, state.view === "diff" && state.dataset ? setPrevious : setDataset);
});

for (const tab of document.querySelectorAll("[role=tab]")) {
  tab.addEventListener("click", () => {
    state.view = tab.dataset.view;
    render();
  });
}
addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("drawer").hidden) closeDrawer();
});

const linkedId = location.hash.slice(1);
try {
  const latest = await (await fetch("./data/latest.json", { cache: "no-cache" })).json();
  const dataset = parseDataset(await getJSON(new URL(`data/${encodeURIComponent(latest.file)}`, document.baseURI)));
  setDataset(dataset, latest.checked.split("-").reverse().join("."));
  const linked = state.dataset.zones.find((zone) => zone.id === linkedId);
  if (linked) openZone(linked);
} catch (error) {
  console.error(error);
  $("dataset").textContent = "Файлът със зоните не се зареди. Пусни BGRZoneVersion файл върху страницата.";
}
