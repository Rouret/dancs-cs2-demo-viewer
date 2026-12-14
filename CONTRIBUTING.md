# Contributing

Bug reports and pull requests are welcome. For a large change, open an issue first so the approach can be discussed. Contributions are accepted under the [MIT license](LICENSE).

When reporting a parsing or replay bug, include the app version, the map, the round and, if you can share it, a link to the demo.

## Set up

Follow [Run from source](README.md#run-from-source).

## Check your change

From the repository root:

```powershell
node --test app/tests/*.test.ts
```

From `app/`:

```powershell
npm run build
```

From `app/src-tauri/`:

```powershell
cargo test
cargo check --no-default-features
cargo check --no-default-features --lib --target wasm32-unknown-unknown
```

The second command checks that the engine still builds without Tauri, and the third that it builds for the [browser version](app/README.md#browser-version).

## Conventions

- Existing code comments are in French. New comments may be in English or French.
- Interface text lives in `app/src/i18n/` and must be provided in English, French and Russian.
- Use the variables in `app/src/styles/tokens.css` for colors, type and spacing. The theme is dark and the font is Barlow.
- Color carries data: CT, T, health and money. Avoid decorative color.
- Show weapons, utility and map layers with their CS2 icons, not their names. The browser version uses the icons of `webIcons.ts` instead.
- Separate pieces of information with spacing, not with dots or dashes.
- Map-specific knowledge belongs in `data/`, not in code. The viewer must work on every supported map.
- Some logic exists in more than one language, such as buy types and opened smokes. When you change it, update every copy named in the code comments.
- Do not commit demos, parsed data or [files from CS2](THIRD_PARTY_NOTICES.md#counter-strike-2-content).
