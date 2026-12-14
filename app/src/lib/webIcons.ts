// Icônes de la version navigateur, qui ne peut ni lire ni héberger celles de CS2 : dessinées pour DanCS,
// une par catégorie d'objet, en blanc comme celles du jeu. [largeur, dessin], hauteur 16.
const CAN = "M3 0h5l2 5H8.2L7.300 2H6.500v2H8v11q0 1-1 1H2q-1 0-1-1V4h2z";
const PERSON = "M8 0a3.500 3.500 0 1 1 0 7a3.500 3.500 0 1 1 0-7zM1 16q0-8 7-8t7 8z";
const VEST = "M3 0h2.500Q7 3 8.500 0H11l1 4 2 2v9q-7 2-14 0V6l2-2z";
const HE = "M4 0h6l2 5h-2L9 2H8v2.300a6 6 0 1 1-4 0z";
const path = (d: string) => `<path fill-rule="evenodd" d="${d}"/>`;
const line = (d: string) => `<path fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;

const ICONS = {
  rifle: [44, path("M0 5h8l2-1h14v1h6V3h2v2h12v2H30v2h-5l1.500 6H22l-1.500-5H17l-1.500 4.500h-3.500l1-4.500H9l-6 3H0z")],
  sniper: [54, path("M0 6h8l3-1h12V4h-4V1h14v3h-4v1h8v1h17v1.800H33V10H21l-1.500 4.500H16l1-4.500h-5l-7 3H0z")],
  smg: [30, path("M0 4h7V3h15v2h8v2h-8v2h-3v7h-4V9h-3l-1.500 5H7l1.500-5H2v2H0z")],
  shotgun: [46, path("M0 6h8l3-2h35v2H32v1h7v2.500H25V8h-8l-1.500 5h-3l1-4-9 3.500H0z")],
  mg: [50, path("M0 4h9V3h17v1h24v2H33v1l3.500 8h-2L31 8.500 27.500 15h-2L28 8h-3v6H15V9h-3l-1.500 4H7l1-4H0z")],
  pistol: [20, path("M0 2h19v4h-7v3H8L6.500 15H1.500l2-8.500H0z")],
  knife: [30, path("M0 7h9.500V5H11v2h19q-4 5.500-13 5h-6v2H9.500v-2H0z")],
  taser: [22, path("M0 2h13v5H9l-2 8H2l2-8.500H0zM17 0h4l-1.500 3.500H22L16 10l1.500-4.500H15z")],
  can: [10, path(`${CAN}M1 8h7v2H1z`)],
  flash: [10, path(`${CAN}M2.200 6h1.200v7H2.200zM5.600 6h1.200v7H5.600z`)],
  decoy: [10, path(`${CAN}M4.500 7l2.500 3-2.500 3L2 10z`)],
  he: [12, path(HE)],
  molotov: [10, path("M3.500 6h3v2L9 10v5q0 1-1 1H2q-1 0-1-1v-5l2.500-2zM5 0q3.500 2.500 1.500 5h-3Q1.500 2.500 5 0z")],
  fire: [12, path("M6 0c1 3 6 5 6 10a6 6 0 0 1-12 0c0-2 1-3 2-4 0 2 1 2.500 2 2.500C4 5 5 3 6 0z")],
  bomb: [20, path("M0 3h20v11H0zM2 5v7h3V5zM15 5v7h3V5zM6.500 5v3h7V5zM6.500 9.500V12h2V9.500zM11.500 9.500V12h2V9.500z")],
  armor: [14, path(VEST)],
  armorHelmet: [30, `${path(VEST)}<g transform="translate(15 0)">${path("M0 10a7.500 8 0 0 1 15 0v3h-4l-1-3H2v1.500H0z")}</g>`],
  kit: [16, path("M3 0l5 5.500L13 0l1.500 3-4 5 4.500 6-2 2-5-5.500L3 16l-2-2 4.500-6-4-5z")],
  player: [16, path(PERSON)],
  pack: [23, `${path(HE)}<g transform="translate(13 0)">${path(CAN)}</g>`],
  sound: [20, path("M0 5.500h4L9 1v14l-5-4.500H0z") + line("M12 5q2.500 3 0 6M15 2.500q5 5.500 0 11")],
  skull: [16, path("M8 0a7.500 7 0 0 1 7.500 7q0 3-2.500 4.500V15h-2.500v-2H9v2H7v-2H5.500v2H3v-3.500Q.5 10 .5 7A7.500 7 0 0 1 8 0zM5 5a2 2 0 1 0 .01 0zM11 5a2 2 0 1 0 .01 0z")],
  headshot: [20, path("M13 0a7 7 0 0 1 4 12.500V16H9v-3.500A7 7 0 0 1 6.500 9H11V5H6.500A7 7 0 0 1 13 0z") + line("M1 7h7")],
  blind: [18, path("M0 8q9-12 18 0-9 12-18 0zM9 5a3 3 0 1 0 .01 0z") + line("M3 15L15 1")],
  noscope: [16, line("M8 2a6 6 0 1 0 .01 0zM8 0v5M8 11v5M0 8h5M11 8h5M2 14L14 2")],
  smokeKill: [20, path("M5 14a4.500 4.500 0 0 1-.5-9A6 6 0 0 1 15.500 5.500 4.300 4.300 0 0 1 15 14z")],
  wallbang: [20, path("M8 0h4v5H8zM8 11h4v5H8z") + line("M1 8h17M14.500 4.500L18 8l-3.500 3.500")],
} as const;

/** Nom d'icône de CS2 -> catégorie dessinée. */
const CATEGORY: Record<string, keyof typeof ICONS> = {
  awp: "sniper", ssg08: "sniper", g3sg1: "sniper", scar20: "sniper",
  ak47: "rifle", m4a1: "rifle", m4a1_silencer: "rifle", galilar: "rifle", famas: "rifle", aug: "rifle", sg556: "rifle",
  mac10: "smg", mp9: "smg", mp7: "smg", mp5sd: "smg", ump45: "smg", p90: "smg", bizon: "smg",
  nova: "shotgun", xm1014: "shotgun", mag7: "shotgun", sawedoff: "shotgun", m249: "mg", negev: "mg",
  glock: "pistol", usp_silencer: "pistol", hkp2000: "pistol", p2000: "pistol", p250: "pistol", fiveseven: "pistol",
  tec9: "pistol", cz75a: "pistol", deagle: "pistol", elite: "pistol", revolver: "pistol", taser: "taser",
  smokegrenade: "can", flashbang: "flash", flashbang_assist: "flash", hegrenade: "he", decoy: "decoy",
  molotov: "molotov", incgrenade: "molotov", inferno: "fire", c4: "bomb", planted_c4: "bomb",
  armor: "armor", armor_helmet: "armorHelmet", defuser: "kit", customplayer: "player", grenadepack: "pack",
  stomp_damage: "sound", world: "skull", icon_suicide: "skull", icon_headshot: "headshot", blind_kill: "blind",
  noscope: "noscope", smoke_kill: "smokeKill", penetrate: "wallbang",
};

/** Image de l'icône, en URL de données. Les couteaux, aux noms variables, partagent le même dessin. */
export function webIcon(name: string): string {
  const [w, body] = ICONS[CATEGORY[name] ?? "knife"];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2}" height="32" viewBox="0 0 ${w} 16" fill="#fff">${body}</svg>`;
  // les parenthèses fermeraient le url() d'un masque CSS
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}
