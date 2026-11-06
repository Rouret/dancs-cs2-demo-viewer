// Lancé par `npm version <x.y.z>` : recopie la version de package.json (la source unique) dans Cargo.toml.
import { readFileSync, writeFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const path = "src-tauri/Cargo.toml";
const toml = readFileSync(path, "utf8");
const next = toml.replace(/^version = ".*"$/m, `version = "${version}"`);
if (!next.includes(`version = "${version}"`)) throw new Error(`Version introuvable dans ${path}`);
writeFileSync(path, next);
console.log(`Cargo.toml -> ${version}`);
