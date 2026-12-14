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

- `src-tauri/src/`: the Rust backend.
  - `demo.rs` runs the parsing passes and builds the match.
  - `model.rs` defines the data sent to the interface. Match metadata is JSON; player positions are sent one round at a time as binary `Float32` values, at 32 frames per second.
  - `vision.rs` computes the area each player can see.
  - `cache.rs` stores parsed demos and serves the library and scouting data.
  - `lib.rs` exposes the Tauri commands.
- `src/`: the React and TypeScript interface.
  - `lib/` holds the state, types and match analysis.
  - `viewer/` holds the replay. `render.ts` draws the map outside React's render cycle.
  - `i18n/` holds the translations.
  - `dev-tools/` holds the zone editor and strategy routes.
- `vendor/demoparser/`: the [vendored demo parser](vendor/demoparser/README.md).

## Develop in a browser

The interface can run without the Tauri window, using an exported demo. From `app/`:

```powershell
cd src-tauri
cargo run --release --bin probe -- <demo.dem> --export ../public/dev-demo
cd ..
npm run dev
```

Then open http://localhost:1420. To use the library and scouting screens as well, export their data from `app/src-tauri/`:

```powershell
cargo run --release --bin scout_export -- ../public/dev-demo <a.dem> <b.dem>
```
