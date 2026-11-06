// Build release Windows portable : un seul .exe dans release/, avec son empreinte SHA-256.
import { execSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const cargo = readFileSync("src-tauri/Cargo.toml", "utf8").match(/^version = "(.*)"$/m)[1];
if (cargo !== version) throw new Error(`Versions désalignées : package.json ${version}, Cargo.toml ${cargo} (lancer npm version)`);

execSync("npx tauri build --no-bundle", { stdio: "inherit" });

const target = process.env.CARGO_TARGET_DIR ?? "src-tauri/target";
const out = join("release", `DanCS-${version}-portable.exe`);
mkdirSync("release", { recursive: true });
copyFileSync(join(target, "release", "cs-viewer.exe"), out);
const sha = createHash("sha256").update(readFileSync(out)).digest("hex");
writeFileSync(`${out}.sha256`, `${sha}  DanCS-${version}-portable.exe\n`);
// Maillages des maps (vue 3D et vision), lus à côté du .exe.
if (!existsSync("geometry")) throw new Error("geometry/ manquant : lancer scripts/download_geometry.py");
cpSync("geometry", join("release", "geometry"), { recursive: true });
console.log(`\n${out}\nSHA-256 ${sha}`);
