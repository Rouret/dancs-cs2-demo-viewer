// Build release Windows portable : un seul .exe (maillages des maps embarqués) rangé dans
// release/<version>/ à la racine du dépôt, avec son SHA-256 et les licences tierces. Une version publiée n'est jamais écrasée.
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const cargo = readFileSync("src-tauri/Cargo.toml", "utf8").match(/^version = "(.*)"$/m)[1];
if (cargo !== version) throw new Error(`Versions désalignées : package.json ${version}, Cargo.toml ${cargo} (lancer npm version)`);

const dir = join("..", "release", version);
if (existsSync(dir)) throw new Error(`${dir} existe déjà : passer à une nouvelle version (npm version patch|minor|major)`);
if (!existsSync("geometry")) throw new Error("geometry/ manquant (embarqué dans le .exe) : lancer scripts/download_geometry.py");

execSync("cargo about --version"); // avant le build : outil des licences, voir RELEASE.md

execSync("npx tauri build --no-bundle", { stdio: "inherit" });

const name = `DanCS-${version}-portable.exe`;
const target = process.env.CARGO_TARGET_DIR ?? "src-tauri/target";
const built = join(target, "release", "cs-viewer.exe");
const exe = readFileSync(built);
// Tauri garde en clair le chemin de chaque fichier embarqué.
if (exe.includes("/dev-demo/")) throw new Error("La démo de développement (public/dev-demo) est dans le .exe : voir vite.config.ts");
const licenses = join(target, "release", "THIRD_PARTY_LICENSES.txt");
execSync(`node scripts/licenses.mjs "${licenses}"`, { stdio: "inherit" });
const sysroot = execSync("rustc --print sysroot", { encoding: "utf8" }).trim();
const rustLicenses = readFileSync(join(sysroot, "share", "doc", "rust", "COPYRIGHT-library.html"));

mkdirSync(dir, { recursive: true });
copyFileSync(licenses, join(dir, "THIRD_PARTY_LICENSES.txt"));
writeFileSync(join(dir, "RUST_STANDARD_LIBRARY_LICENSES.html"), rustLicenses);
copyFileSync(built, join(dir, name));
const sha = createHash("sha256").update(exe).digest("hex");
writeFileSync(join(dir, `${name}.sha256`), `${sha}  ${name}\n`);
console.log(`\n${join(dir, name)}\nSHA-256 ${sha}`);
