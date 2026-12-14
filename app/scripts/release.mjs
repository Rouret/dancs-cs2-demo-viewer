// Build release Windows portable : un seul .exe, sans aucun fichier de CS2, rangé dans
// release/<version>/ à la racine du dépôt, avec son SHA-256 et les licences tierces. Une version publiée n'est jamais écrasée.
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const cargo = readFileSync("src-tauri/Cargo.toml", "utf8").match(/^version = "(.*)"$/m)[1];
if (cargo !== version) throw new Error(`Versions désalignées : package.json ${version}, Cargo.toml ${cargo} (lancer npm version)`);

const dir = join("..", "release", version);
if (existsSync(dir)) throw new Error(`${dir} existe déjà : passer à une nouvelle version (npm version patch|minor|major)`);

execSync("cargo about --version"); // avant le build : outil des licences, voir RELEASE.md

// Les chemins de compilation contiennent le nom d'utilisateur Windows : on les remplace.
const CARGO_ENCODED_RUSTFLAGS = `--remap-path-prefix=${homedir()}=~`;
execSync("npx tauri build --no-bundle", { stdio: "inherit", env: { ...process.env, CARGO_ENCODED_RUSTFLAGS } });

const name = `DanCS-${version}-portable.exe`;
const target = process.env.CARGO_TARGET_DIR ?? "src-tauri/target";
const built = join(target, "release", "cs-viewer.exe");
const exe = readFileSync(built);
// Tauri garde en clair le chemin de chaque fichier embarqué.
for (const path of ["/dev-demo/", "/radars/de_mirage.png", "/icons/equipment/ak47.svg"])
  if (exe.includes(path)) throw new Error(`${path} est dans le .exe : voir vite.config.ts`);
if (exe.includes(homedir())) throw new Error(`${homedir()} est dans le .exe : chemin de compilation à retirer`);
// Un maillage compilé dans le .exe (include_bytes) n'a pas de chemin : on cherche son contenu.
const mesh = join("geometry", "de_mirage.mesh");
if (existsSync(mesh) && exe.includes(readFileSync(mesh).subarray(0, 4096))) throw new Error("Un maillage de CS2 est dans le .exe");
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
