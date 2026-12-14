// Build release Windows portable : un seul .exe (maillages des maps embarqués) rangé dans
// release/<version>/ à la racine du dépôt, avec son SHA-256. Une version publiée n'est jamais écrasée.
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

execSync("npx tauri build --no-bundle", { stdio: "inherit" });

const name = `DanCS-${version}-portable.exe`;
const target = process.env.CARGO_TARGET_DIR ?? "src-tauri/target";
const built = join(target, "release", "cs-viewer.exe");
const exe = readFileSync(built);
// Tauri garde en clair le chemin de chaque fichier embarqué.
if (exe.includes("/dev-demo/")) throw new Error("La démo de développement (public/dev-demo) est dans le .exe : voir vite.config.ts");

mkdirSync(dir, { recursive: true });
copyFileSync(built, join(dir, name));
const sha = createHash("sha256").update(exe).digest("hex");
writeFileSync(join(dir, `${name}.sha256`), `${sha}  ${name}\n`);
console.log(`\n${join(dir, name)}\nSHA-256 ${sha}`);
