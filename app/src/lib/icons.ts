// Icônes officielles CS2, extraites du jeu de l'utilisateur (voir assets.rs).
import { CS2_IMAGES, WEB } from "./backend";
import { webIcon } from "./webIcons";

/** Nom d'objet de l'inventaire (« AK-47 », « Smoke Grenade »...) -> fichier d'icône. */
const ITEM_ICONS: Record<string, string> = {
  "AK-47": "ak47", "M4A4": "m4a1", "M4A1-S": "m4a1_silencer", AWP: "awp", "SSG 08": "ssg08",
  "Galil AR": "galilar", FAMAS: "famas", AUG: "aug", "SG 553": "sg556", "G3SG1": "g3sg1",
  "SCAR-20": "scar20", "MAC-10": "mac10", MP9: "mp9", MP7: "mp7", "MP5-SD": "mp5sd",
  "UMP-45": "ump45", P90: "p90", "PP-Bizon": "bizon", Nova: "nova", XM1014: "xm1014",
  "MAG-7": "mag7", "Sawed-Off": "sawedoff", M249: "m249", Negev: "negev",
  "Glock-18": "glock", "USP-S": "usp_silencer", P2000: "hkp2000", P250: "p250",
  "Five-SeveN": "fiveseven", "Tec-9": "tec9", "CZ75-Auto": "cz75a", "Desert Eagle": "deagle",
  "Dual Berettas": "elite", "R8 Revolver": "revolver", "Zeus x27": "taser",
  "Smoke Grenade": "smokegrenade", Flashbang: "flashbang", "High Explosive Grenade": "hegrenade",
  Molotov: "molotov", "Incendiary Grenade": "incgrenade", "Decoy Grenade": "decoy",
  "C4 Explosive": "c4",
};

const KNIFE_WORDS: [string, string][] = [
  ["karambit", "knife_karambit"], ["m9", "knife_m9_bayonet"], ["bayonet", "bayonet"],
  ["butterfly", "knife_butterfly"], ["skeleton", "knife_skeleton"], ["nomad", "knife_outdoor"],
  ["talon", "knife_widowmaker"], ["stiletto", "knife_stiletto"], ["ursus", "knife_ursus"],
  ["navaja", "knife_gypsy_jackknife"], ["flip", "knife_flip"], ["gut", "knife_gut"],
  ["huntsman", "knife_tactical"], ["falchion", "knife_falchion"], ["bowie", "knife_survival_bowie"],
  ["shadow", "knife_push"], ["paracord", "knife_cord"], ["survival", "knife_canis"],
  ["classic", "knife_css"], ["kukri", "knife_kukri"], ["knife_t", "knife_t"],
];

export function itemIcon(name: string): string | null {
  if (!name) return null;
  const direct = ITEM_ICONS[name];
  if (direct) return direct;
  const n = name.toLowerCase();
  if (n.includes("knife") || n.includes("bayonet") || n.includes("karambit") || n.includes("daggers")) {
    for (const [w, icon] of KNIFE_WORDS) if (n.includes(w)) return icon;
    return "knife";
  }
  return null;
}

/** Arme d'un événement de kill (« ak47 », « usp_silencer », « inferno »...) -> icône. */
export function killIcon(weapon: string): string {
  const w = weapon.replace(/^weapon_/, "");
  if (w === "incgrenade") return "incgrenade";
  if (w.startsWith("knife") || w.includes("bayonet")) return KNIFE_SET.has(w) ? w : "knife";
  return EQUIPMENT.has(w) ? w : "world";
}

const KNIFE_SET = new Set(KNIFE_WORDS.map(([, v]) => v).concat(["knife"]));
const EQUIPMENT = new Set([
  "ak47", "aug", "awp", "bizon", "c4", "cz75a", "deagle", "decoy", "elite", "famas", "fiveseven",
  "flashbang", "g3sg1", "galilar", "glock", "hegrenade", "hkp2000", "incgrenade", "inferno", "m249",
  "m4a1", "m4a1_silencer", "mac10", "mag7", "molotov", "mp5sd", "mp7", "mp9", "negev", "nova",
  "p2000", "p250", "p90", "planted_c4", "revolver", "sawedoff", "scar20", "sg556", "smokegrenade",
  "ssg08", "taser", "tec9", "ump45", "usp_silencer", "world", "xm1014",
]);

/** Icône par type de grenade (trajectoires, timeline). */
export const NADE_ICONS = {
  smoke: "smokegrenade",
  flash: "flashbang",
  he: "hegrenade",
  molotov: "molotov",
  decoy: "decoy",
} as const;

export function iconUrl(icon: string, folder: "equipment" | "deathnotice" = "equipment"): string {
  return WEB ? webIcon(icon) : `${CS2_IMAGES}icons/${folder}/${icon}.svg`;
}

// ---------- pour le Canvas : icônes teintées, mises en cache ----------

const images = new Map<string, HTMLImageElement>();
const tinted = new Map<string, HTMLCanvasElement>();

function image(url: string): HTMLImageElement | null {
  let img = images.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    images.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

/**
 * Icône prête à dessiner : teinte unie, hauteur en pixels physiques.
 * Renvoie null tant que l'image n'est pas chargée (le rendu suivant la dessinera).
 */
export function canvasIcon(
  icon: string,
  color: string,
  height: number,
  folder: "equipment" | "deathnotice" = "equipment",
): HTMLCanvasElement | null {
  const h = Math.max(4, Math.round(height));
  const key = `${folder}/${icon}|${color}|${h}`;
  const hit = tinted.get(key);
  if (hit) return hit;
  const img = image(iconUrl(icon, folder));
  if (!img) return null;
  const w = Math.max(1, Math.round((img.naturalWidth / img.naturalHeight) * h));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0, w, h);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  tinted.set(key, c);
  return c;
}

/** Précharge les icônes utiles à la carte pour éviter un « pop » au premier affichage. */
export function preloadIcons(names: string[]) {
  for (const n of names) image(iconUrl(n));
}
