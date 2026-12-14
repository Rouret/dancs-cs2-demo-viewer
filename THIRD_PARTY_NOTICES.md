# Third-party notices

The [MIT license](LICENSE) covers DanCS's own code. The items below belong to their respective owners and keep their own terms.

## Counter-Strike 2 content

Radar images, equipment and kill feed icons, and map geometry come from Counter-Strike 2 and belong to Valve Corporation. They are not covered by the MIT license and are not stored as separate files in this repository. Screenshots and video of the app on the website show some of them.

The executable does not contain them either. On first launch, the app copies the radars and icons from the user's own installation of CS2. When the user asks for 3D or vision, it downloads the geometry from a fixed awpy-data release. These files stay in `%LOCALAPPDATA%`, in the `cs2` folder of the app.

The [browser version](app/README.md#browser-version) contains no file from Counter-Strike 2 either. Its icons are drawn for DanCS and its map background is drawn from the demo.

For [browser development](app/README.md#develop-in-a-browser) and the command-line tools, get them with the scripts instead. You need your own installation of CS2 to extract the radars and icons. From the repository root, with the [Python environment](README.md#run-from-source) active:

| Content | Command | Destination |
| --- | --- | --- |
| Radar images | `python scripts/extract_radars.py` | `app/public/radars/` |
| Equipment and kill feed icons | `python scripts/extract_icons.py` | `app/public/icons/` |
| Map collision meshes, downloaded from awpy-data | `python scripts/download_geometry.py` | `app/geometry/` |

Run these scripts again after a CS2 update that changes the maps or icons. If CS2 is not in the default Steam folder, set the path to its archive first:

```powershell
$env:CS2_VPK = "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive\game\csgo\pak01_dir.vpk"
```

The website uses a few of these icons and one radar. `landing-page/tools/export_round.py` creates its copies from a demo exported for [browser development](app/README.md#develop-in-a-browser).

Git ignores all of these files. Do not commit them.

DanCS is not affiliated with or endorsed by Valve Corporation. Counter-Strike is a trademark of Valve Corporation.

## Code included in this repository

| Component | License | Location |
| --- | --- | --- |
| [demoparser](https://github.com/LaihoE/demoparser) by LaihoE, modified | MIT | `app/vendor/demoparser/` ([license](app/vendor/demoparser/LICENSE), [changes](app/vendor/demoparser/README.md)) |

## Downloaded data

| Source | License |
| --- | --- |
| [awpy-data](https://github.com/pnxenopoulos/awpy-data) | MIT for the project; the map geometry belongs to Valve |

## App dependencies

These are the direct dependencies. They are downloaded at build time.

| Component | License |
| --- | --- |
| Tauri, its dialog and opener plugins, and their JavaScript packages | MIT or Apache-2.0 |
| React and React DOM | MIT |
| three.js, three-mesh-bvh | MIT |
| Zustand | MIT |
| Barlow font, from Fontsource | OFL-1.1 |
| parry3d | Apache-2.0 |
| serde, serde_json, ahash, memmap2, sha2, getrandom | MIT or Apache-2.0 |
| zip, lz4_flex, winreg | MIT |
| png | MIT or Apache-2.0 |
| Vite, its React plugin, and the TypeScript type packages | MIT |
| TypeScript | Apache-2.0 |

The full dependency trees are in `app/package-lock.json` and `app/src-tauri/Cargo.lock`. They also include components under the MPL-2.0, BSD, ISC, Zlib and Unicode-3.0 licenses, among others.

The executable also contains the Rust standard library (MIT or Apache-2.0) and the loader of the Microsoft WebView2 SDK (BSD-3-Clause, [license](app/src-tauri/licenses/WebView2-SDK.txt)).

Each release comes with `THIRD_PARTY_LICENSES.txt`, which contains the full license texts of everything in the executable, and `RUST_STANDARD_LIBRARY_LICENSES.html`. See [Releasing](app/RELEASE.md#third-party-licenses). The browser version is published with the same files, limited to what it contains.

## Release tools

| Component | Purpose | License |
| --- | --- | --- |
| [cargo-about](https://github.com/EmbarkStudios/cargo-about) | Collects the license texts of the Rust crates. It is not part of the app. | MIT or Apache-2.0 |

## Script dependencies

| Component | License |
| --- | --- |
| demoparser2, vpk | MIT |
| pandas, scikit-learn, notebook, lz4, Jinja2 | BSD |
| pyarrow, playwright, huggingface_hub | Apache-2.0 |
| matplotlib | Matplotlib license, based on the Python Software Foundation license |

## Fonts and icons loaded from the web

| Component | Used by | License |
| --- | --- | --- |
| Google Fonts families named in each page | `landing-page/`, `templates/` | OFL-1.1 |
| [Lucide](https://lucide.dev) | `templates/` | ISC |
