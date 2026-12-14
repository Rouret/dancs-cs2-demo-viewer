# Releasing

DanCS is distributed as a portable executable for Windows 10 and 11 (x64). It needs the WebView2 runtime, which is included in Windows 11 and up-to-date Windows 10.

## Version

`package.json` holds the version, and Tauri reads it from there. `npm version patch|minor|major` also copies it to `Cargo.toml`. Because `package.json` is not at the repository root, npm may not create the commit and tag: check `git status` and create them yourself if needed.

- `major`: breaks something for users, such as a data format or a removed feature.
- `minor`: adds a feature.
- `patch`: fixes a bug.

## Steps

1. Add the user-visible changes to `src/changelog.ts` in all three languages.
2. Run `npm version <x.y.z>`.
3. Install the license tool once: `cargo install cargo-about --version 0.9.3 --locked --features cli`.
4. Run `npm run release`.
5. Start the executable on a clean Windows machine with CS2. Import the images, open a demo, download the map geometry and play a round in 2D and 3D.
6. Publish the content of `release/<version>/` with `LICENSE` and `THIRD_PARTY_NOTICES.md`.

The build is written to `release/<version>/` at the repository root, which Git ignores. The script stops if `package.json` and `Cargo.toml` disagree or if that version has already been built. It also stops if the [browser development demo](README.md#develop-in-a-browser) or [CS2 files](../THIRD_PARTY_NOTICES.md#counter-strike-2-content) end up in the executable.

Compilation paths contain your Windows user name. The script replaces your home folder with `~` in them and stops if it is still in the executable. A direct `npx tauri build` does not do this.

## Third-party licenses

`npm run release` writes two files next to the executable:

- `THIRD_PARTY_LICENSES.txt`: the license texts of the Rust crates, npm packages, Barlow font, vendored demoparser and WebView2 loader. It also gives the source code address of the MPL-2.0 crates and lists the components published without a license text.
- `RUST_STANDARD_LIBRARY_LICENSES.html`: the notices shipped with the Rust toolchain.

Read the list of components without a text, which the script also prints. If a new crate appears there and its repository contains a license file, add a `clarify` entry to `src-tauri/about.toml`. cargo-about needs network access to read those files.

To generate the text file alone, run `npm run build`, then `node scripts/licenses.mjs <file>`.

## Code signing

Builds are not signed. Windows SmartScreen therefore warns users that the publisher is unknown.

## Security settings to preserve

- The content security policy in `tauri.conf.json` allows only the app's own files and the images that Rust serves from the user's data folder (`cs2:`).
- `capabilities/default.json` limits the Tauri plugin permissions available to the interface.
- Release builds leave out the `dev-tools` Cargo feature.
