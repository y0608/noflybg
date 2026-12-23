# NoFlyBG

A static map and anomaly explorer for the drone geographical zones published by Bulgaria's DG CAA (ГД ГВА). No backend, no build step, no API keys. The UI is in Bulgarian.

## Run

```sh
python3 -m http.server   # then open http://localhost:8000
node --test              # parser, anomaly, diff and export tests (Node 22+)
```

Opening `index.html` directly from disk does not work: browsers block modules and `fetch` on `file://`.

## Deploy and data updates

A push to `main` runs the tests and deploys to GitHub Pages (`.github/workflows/site.yml`).

To update the zones, run `scripts/update-and-publish.sh`. It downloads the current file from the DG CAA portal, commits it if any zone changed, and pushes, which deploys. It has to run on a personal computer: the portal answers 403 to GitHub's servers.

`data/latest.json` names the file the site loads and the date of the last check, which the site shows. Older files stay in `data/` for the compare tab. If a download fails or the format changes, the script stops and the live site stays as it was.

The site is served at https://noflybg.yivanov.com (a CNAME to `y0608.github.io`, set in the repository's Pages settings). All paths are relative, so it also works under a subpath.

## Code

| File | What it does |
| --- | --- |
| `js/ed269.js` | Parses ED-269, computes area and centroid, finds zones and altitude bands at a point |
| `js/contacts.js` | Replaces personal contacts with notes such as "mobile phone" |
| `js/anomalies.js` | All detection rules and their thresholds |
| `js/diff.js` | Compares two files by identifier, then by full name |
| `js/export.js` | GeoJSON and CSV. Circles become 64-sided polygons and keep `radius_m` |
| `js/map.js` | Leaflet layers. Elevated zones are drawn dashed, under the ground-level ones |
| `js/app.js` | UI state, sidebar, detail drawer, address and landmark lookup |

## Things to know about the data

- **No personal contacts.** The official file lists names, emails and phones of individual people. `js/contacts.js` removes them before a file is saved to `data/` and again when any file is loaded in the browser. Don't commit an original file; `original/` is gitignored for local copies.
- **Signals mark what is odd for that kind of zone,** not every deviation. Add a code to `CODE_HINTS` once its meaning is clear, and those zones stop counting as unexplained.
- `regulationExemption` is `NO` for 889 of the 890 zones in the 22-12-2026 file, so it does not single out strict zones.
- Most "code" names are families: `HAIL` (262), `MIL` (236), `NEK` (51). What a code stands for is a guess (`CODE_HINTS`), and the UI says so.
- KAIS (the cadastre portal) has no coordinate URL. The button copies the coordinates instead.
- External services: OpenStreetMap tiles, Esri World Imagery, Google Fonts, unpkg (Leaflet), Nominatim (address) and Photon (landmarks). The last two are only called when the user asks.

## License

Copyright 2026 Yoan Ivanov (https://yivanov.com). The code is open source under the [GNU AGPL 3.0](LICENSE): you can use, change and share it, and if you distribute a changed version or let others use one over a network, you must share its source under the same license.

The zone data in `data/` comes from the DG CAA and is not covered by this license.
