// Moteur Rust en WebAssembly pour la version navigateur : src/lib/engine.wasm, hors git.
import { execSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const TARGET = "wasm32-unknown-unknown";
// Remplace les rustflags de src-tauri/.cargo/config.toml : le réglage de getrandom est repris ici.
// Les chemins de compilation contiennent le nom d'utilisateur : on les remplace, comme release.mjs.
const CARGO_ENCODED_RUSTFLAGS = ['--cfg=getrandom_backend="custom"', `--remap-path-prefix=${homedir()}=~`].join("\x1f");
execSync(`cargo rustc --locked --lib --crate-type cdylib --release --no-default-features --target ${TARGET}`, {
  cwd: "src-tauri",
  stdio: "inherit",
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS },
});
const target = process.env.CARGO_TARGET_DIR ?? "src-tauri/target";
copyFileSync(join(target, TARGET, "release", "cs_viewer_lib.wasm"), "src/lib/engine.wasm");
