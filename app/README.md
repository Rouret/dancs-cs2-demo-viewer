# DanCS desktop app

The app uses Tauri: a Rust backend parses demos and computes vision, and a React interface displays them. For prerequisites and first launch, see [Run from source](../README.md#run-from-source). After that, `dev.cmd` starts the app with hot reload.

## Viewer shortcuts

| Key | Action |
| --- | --- |
| Space | Play or pause |
| ← / → | Back or forward 5 s (1 s with Shift) |
| , / . | Previous or next frame |
| ↑ / ↓ | Playback speed |
| [ / ] or Page Up / Page Down | Previous or next round |
| Mouse wheel, + / - | Zoom |
| Drag | Pan |
| 0 or double-click | Fit the map |
| Click a player | Select the player; F follows them |
| 3 | 3D view |
| N | Player names |
| W | Weapon in hand |
| I | Inventory |
| S | Sound ranges |
| V | Player vision |
| F2 | Show map zones |
| F3 | Edit map zones |
| F4 | Strategy routes |

The zone editor writes to `data/zones/` in the source checkout, so it only works on the machine that built the app.

## Architecture

- `src-tauri/src/`: the Rust backend. Everything except `app.rs`, `assets.rs`, `zones.rs` and `main.rs` works without Tauri.
  - `demo.rs` runs the parsing passes and builds the match.
  - `model.rs` defines the data sent to the interface. Match metadata is JSON; player positions are sent one round at a time as binary `Float32` values, at 32 frames per second.
  - `vision.rs` computes the area each player can see.
  - `assets.rs` extracts the radars and icons from the user's CS2 installation and downloads the map geometry.
  - `cache.rs` stores parsed demos and serves the library and scouting data.
  - `app.rs` exposes the Tauri commands.
  - `web.rs` is the WebAssembly entry point of the [browser version](#browser-version).
- `src/`: the React and TypeScript interface.
  - `lib/` holds the state, types and match analysis.
    - `backend.ts` is the only file that calls Tauri. Replace it to feed the interface from another source.
    - `web.ts` and `web.worker.ts` feed it in the browser version.
    - `stats.ts`, `utility.ts`, `feed.ts`, `errors.ts`, `highlights.ts` and `scouting.ts` compute everything the interface shows from the match data. They contain no React component and never call Tauri.
  - `viewer/` holds the replay. `render.ts` draws the map outside React's render cycle.
  - `i18n/` holds the translations.
  - `dev-tools/` holds the zone editor and strategy routes.
- `vendor/demoparser/`: the [vendored demo parser](vendor/demoparser/README.md).

## Use the engine in another Rust project

Demo parsing and player vision are available as a Rust library, without Tauri or the interface. Turn off the default features:

```toml
[dependencies]
cs-viewer = { git = "https://github.com/Rouret/dancs-cs2-demo-viewer", default-features = false }
```

```rust
use cs_viewer_lib::{demo, vision};
use std::path::Path;

fn main() -> Result<(), String> {
    let parsed = demo::parse(Path::new("match.dem"))?;
    println!("{}: {} rounds", parsed.info.map, parsed.info.rounds.len());

    // Optional: player vision needs the collision mesh of the map.
    let bytes = std::fs::read("de_mirage.mesh").map_err(|e| e.to_string())?;
    let mesh = vision::parse_mesh(&bytes)?;
    let first_round = vision::round_vision(&parsed, &mesh, 0);
    println!("vision: {} bytes", first_round.map_or(0, |v| v.len()));
    Ok(())
}
```

`demo::parse` takes a `.dem` file; `archive::extract_dem` extracts one from a `.zip`. The [demo export format](../docs/demo-export.md) describes the match data and the binary layouts returned by `ParsedMatch::round_frames` and `vision::round_vision`. To get a mesh, see [Counter-Strike 2 content](../THIRD_PARTY_NOTICES.md#counter-strike-2-content).

The library is not published on crates.io and its API may change between commits, so pin a `rev`. Parsing is slow without optimizations: use a release build.

## Browser version

The same interface also runs as a web page, with the engine compiled to WebAssembly. The visitor's demo is parsed in a Web Worker and never leaves their computer. It needs the WebAssembly target once:

```powershell
rustup target add wasm32-unknown-unknown
```

Then, from `app/`:

```powershell
npm run build:web
npm run preview:web
```

Open http://localhost:1460/dancs-cs2-demo-viewer/. The build is in `dist-web/`. After a change to the interface only, `npx vite build --mode web` skips the engine.

It differs from the app:

- It opens `.dem` files only, up to 2 GB, with no library, scouting, 3D or vision. `WEB` in `backend.ts` hides them.
- The engine runs on a single thread and uses 2 to 3 GB of memory for a usual demo. The memory is released when parsing ends.
- It cannot read the radars and icons of CS2, and the site does not host them. `floor.ts` draws the floor where the players of the demo walked, and `webIcons.ts` contains simple icons drawn for DanCS, one per weapon category.

The *Browser version* GitHub Actions workflow publishes it on GitHub Pages with each release, or when started by hand. Pages must be set to deploy from GitHub Actions in the repository settings.

## Develop in a browser

The interface can run without the Tauri window, using an exported demo. From `app/`:

```powershell
cd src-tauri
cargo run --release --bin probe -- <demo.dem> --export ../public/dev-demo
cd ..
npm run dev
```

Then open http://localhost:1420. The files are described in [Demo export format](../docs/demo-export.md). Production builds leave `public/dev-demo` out. To use the library and scouting screens as well, export their data from `app/src-tauri/`:

```powershell
cargo run --release --bin scout_export -- ../public/dev-demo <a.dem> <b.dem>
```
