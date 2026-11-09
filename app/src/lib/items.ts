// Classement des objets d'inventaire (noms tels que renvoyés par la démo).
import { m } from "../i18n/lib";

const GRENADES: Record<string, { short: string; kind: string }> = {
  "Smoke Grenade": { short: "S", kind: "smoke" },
  Flashbang: { short: "F", kind: "flash" },
  "High Explosive Grenade": { short: "H", kind: "he" },
  Molotov: { short: "M", kind: "molotov" },
  "Incendiary Grenade": { short: "I", kind: "molotov" },
  "Decoy Grenade": { short: "D", kind: "decoy" },
};

const PISTOLS = new Set([
  "Glock-18", "USP-S", "P2000", "P250", "Five-SeveN", "Tec-9", "CZ75-Auto", "Desert Eagle",
  "Dual Berettas", "R8 Revolver",
]);

export function isKnife(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes("knife") || n.includes("bayonet") || n.includes("karambit") || n.includes("daggers");
}

export function grenadeInfo(name: string) {
  return GRENADES[name];
}

export interface Loadout {
  primary: string | null;
  secondary: string | null;
  grenades: { short: string; kind: string; name: string }[];
  bomb: boolean;
  zeus: boolean;
  knife: string | null;
}

export function loadout(inventory: string[]): Loadout {
  const out: Loadout = { primary: null, secondary: null, grenades: [], bomb: false, zeus: false, knife: null };
  for (const it of inventory) {
    const g = GRENADES[it];
    if (g) out.grenades.push({ ...g, name: it });
    else if (it === "C4 Explosive") out.bomb = true;
    else if (it.startsWith("Zeus")) out.zeus = true;
    else if (isKnife(it)) out.knife = it;
    else if (PISTOLS.has(it)) out.secondary = it;
    else out.primary = it;
  }
  const order = "SFHMID";
  out.grenades.sort((a, b) => order.indexOf(a.short) - order.indexOf(b.short));
  return out;
}

/** Noms d'armes des événements de kill (ex. « ak47 », « usp_silencer ») -> nom lisible. */
const KILL_WEAPONS: Record<string, string> = {
  ak47: "AK-47", m4a1: "M4A4", m4a1_silencer: "M4A1-S", awp: "AWP", ssg08: "Scout",
  galilar: "Galil", famas: "FAMAS", aug: "AUG", sg556: "SG 553", mac10: "MAC-10", mp9: "MP9",
  mp7: "MP7", mp5sd: "MP5-SD", ump45: "UMP-45", p90: "P90", bizon: "PP-Bizon", nova: "Nova",
  xm1014: "XM1014", mag7: "MAG-7", sawedoff: "Sawed-Off", m249: "M249", negev: "Negev",
  glock: "Glock", usp_silencer: "USP-S", hkp2000: "P2000", p250: "P250", fiveseven: "Five-SeveN",
  tec9: "Tec-9", cz75a: "CZ75", deagle: "Deagle", elite: "Dualies", revolver: "R8",
  hegrenade: "HE", inferno: "Molotov", molotov: "Molotov", get incgrenade() { return m("incendiary"); },
  flashbang: "Flash", smokegrenade: "Smoke", decoy: "Decoy", taser: "Zeus", get world() { return m("world"); },
  planted_c4: "C4", g3sg1: "G3SG1", scar20: "SCAR-20",
};

export function killWeapon(w: string): string {
  if (w.startsWith("knife") || w.includes("bayonet")) return m("knife");
  return KILL_WEAPONS[w] ?? w;
}

export function shortWeapon(name: string): string {
  return name
    .replace("Desert Eagle", "Deagle")
    .replace("Dual Berettas", "Dualies")
    .replace("Five-SeveN", "Five-7")
    .replace("High Explosive Grenade", "HE");
}
