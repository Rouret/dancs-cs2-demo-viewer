# DanCS: CS2 demo viewer and analyzer

DanCS is a Counter-Strike 2 demo viewer and analysis app for Windows. Open a `.dem` file (or a `.zip` containing one) and replay the match in 2D or 3D, with what each player could see and hear. Everything runs on your machine: no account, no upload.

[Website](https://dancs.app)

[Try it in your browser](https://rouret.github.io/dancs-cs2-demo-viewer/): a reduced version with the 2D replay and the match view. It is about 10 times slower than the app.

![DanCS replaying a Counter-Strike 2 round on the 2D map](landing-page/assets/viewer-2d.png)

## Features

- **Round replay** in 2D and 3D, with zoom, player follow and playback from slow motion to fast forward.
- **Player vision**, clipped by walls and smokes, including smokes opened by an HE grenade.
- **Sound ranges** for footsteps, jumps and shots.
- **Match view** with player stats, duels, highlights and utility mistakes.
- **Demo library** with filters by team and map.
- **Scouting** of a team across several demos: utility, bomb plants and first duels, by map, side, buy type and moment of the round.
- Interface in English, French and Russian.

The [browser version](app/README.md#browser-version) only has the 2D replay, sound ranges and the match view.

The repository also contains [Python scripts](scripts/README.md) for offline analysis and image rendering. Strategy classification is [experimental](docs/strat-labelling.md) and covers Mirage only.

## Run from source

You need Windows 10 or 11 (x64), [Rust](https://rustup.rs), Node.js 22.18 or later, the Microsoft C++ Build Tools, and an installation of Counter-Strike 2.

```powershell
cd app
npm install
npm run tauri dev
```

The radar images, icons and map geometry belong to Valve and are not stored in this repository. The app imports the images from your CS2 installation and downloads the geometry itself.

[Browser development](app/README.md#develop-in-a-browser) and the command-line tools need their own copies. Get them with Python 3.13, from the repository root:

```powershell
py -V:3.13 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python scripts/extract_radars.py
python scripts/extract_icons.py
python scripts/download_geometry.py
```

If CS2 is not in the default Steam folder, see [Counter-Strike 2 content](THIRD_PARTY_NOTICES.md#counter-strike-2-content).

To reuse the demo data in your own project, either [use the engine from Rust](app/README.md#use-the-engine-in-another-rust-project) or [export demos to JSON and binary files](docs/demo-export.md) that any language can read.

See [app/README.md](app/README.md) for shortcuts, architecture and browser-only development, and [app/RELEASE.md](app/RELEASE.md) to build the portable executable.

## Repository layout

| Path | Contents |
| --- | --- |
| `app/` | Desktop app: Rust and Tauri backend, React and TypeScript interface |
| `app/vendor/demoparser/` | Vendored CS2 demo parser |
| `scripts/` | Python data extraction, analysis and image rendering |
| `templates/` | HTML templates used by the rendering scripts |
| `data/` | Map zones, strategy taxonomy and human labels |
| `landing-page/` | Website |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

DanCS is available under the [MIT license](LICENSE). It does not cover game content or third-party components.

## Credits

- Demo parsing uses [demoparser](https://github.com/LaihoE/demoparser) by LaihoE.
- Map geometry comes from [awpy-data](https://github.com/pnxenopoulos/awpy-data).

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for every third-party component, its license, and how to get the Valve files.

DanCS is an independent project. It is not affiliated with or endorsed by Valve Corporation. Counter-Strike is a trademark of Valve Corporation.
