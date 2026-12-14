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
3. Make sure the [CS2 files](../THIRD_PARTY_NOTICES.md#counter-strike-2-content) are present. They are embedded in the executable.
4. Run `npm run release`.
5. Start the executable on a clean Windows machine, open a demo and play a round.
6. Publish the executable with its `.sha256` file, `LICENSE` and `THIRD_PARTY_NOTICES.md`.

The build is written to `release/<version>/` at the repository root, which Git ignores. The script stops if `package.json` and `Cargo.toml` disagree or if that version has already been built. It also stops if the [browser development demo](README.md#develop-in-a-browser) ends up in the executable.

## Code signing

Builds are not signed. Windows SmartScreen therefore warns users that the publisher is unknown.

## Security settings to preserve

- The content security policy in `tauri.conf.json` allows only the app's own files.
- `capabilities/default.json` limits the Tauri plugin permissions available to the interface.
- Release builds leave out the `dev-tools` Cargo feature.
