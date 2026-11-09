import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { RoundFrames } from "./frames";
import { FLAG, MatchInfo } from "./types";
import { BACKEND_ERRORS, backendErrors, STAGES, stages } from "../i18n/lib";

export interface ParseProgress {
  /** Clé d'étape envoyée par Rust (voir stageText). */
  stage: string;
  done: number;
  next: number;
  sizeMb: number;
  /** Moment de réception (performance.now), pour l'avance douce entre deux étapes. */
  at: number;
}

export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

interface ViewerState {
  status: "idle" | "loading" | "ready" | "error";
  /** Erreur brute (clé de Rust ou texte) : afficher errorText(error). */
  error: string | null;
  info: MatchInfo | null;
  round: number;
  frames: RoundFrames | null;
  /** Tick courant (flottant, pour une lecture fluide). */
  tick: number;
  playing: boolean;
  speed: number;
  selected: number | null;
  /** La caméra suit le joueur sélectionné. */
  follow: boolean;
  /** Avancement du parsing (événements « parse-progress » de Rust). */
  progress: ParseProgress | null;
  /** Démos récemment ouvertes (chemins), la plus récente en premier. */
  recents: string[];
  /** Équipe (clan) de chaque joueur, calculée une fois à l'ouverture de la démo ; "" si inconnue. */
  clans: string[];
  /** Blocs de l'interface affichés (panneau Paramètres) ; tout est affiché par défaut. */
  shown: Record<Block, boolean>;

  openDemo: (path: string) => Promise<void>;
  closeDemo: () => void;
  setRound: (round: number, at?: "start" | "freeze" | number) => Promise<void>;
  seek: (tick: number) => void;
  togglePlay: () => void;
  setPlaying: (p: boolean) => void;
  setSpeed: (s: number) => void;
  select: (slot: number | null) => void;
  forgetRecent: (path: string) => void;
  toggleShown: (b: Block) => void;
}

/** Blocs masquables depuis les Paramètres : vue Round puis vue Match. */
export const ROUND_BLOCKS = ["teams", "kills", "stats", "timeline"] as const;
export const MATCH_BLOCKS = ["players", "utility", "utilErrors", "errors", "highlights"] as const;
export type Block = (typeof ROUND_BLOCKS)[number] | (typeof MATCH_BLOCKS)[number];
const SHOWN_KEY = "dancs.shown";

function loadShown(): Record<Block, boolean> {
  const all = Object.fromEntries([...ROUND_BLOCKS, ...MATCH_BLOCKS].map((b) => [b, true])) as Record<Block, boolean>;
  try {
    const v = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "{}");
    for (const b in all) if (typeof v?.[b] === "boolean") all[b as Block] = v[b];
  } catch {
    // stockage illisible : tout reste affiché
  }
  return all;
}

const RECENTS_KEY = "dancs.recents";
const RECENTS_MAX = 10;

function loadRecents(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((p): p is string => typeof p === "string").slice(0, RECENTS_MAX) : [];
  } catch {
    return [];
  }
}

function saveRecents(recents: string[]) {
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(recents));
  } catch {
    // stockage indisponible : la liste reste en mémoire pour la session
  }
}

const cache = new Map<number, RoundFrames>();

/** Hors de Tauri (navigateur, pour le développement) : démo pré-exportée dans /dev-demo. */
const IN_TAURI = "__TAURI_INTERNALS__" in window;

async function loadRound(info: MatchInfo, round: number): Promise<RoundFrames> {
  const hit = cache.get(round);
  if (hit) return hit;
  const buf = IN_TAURI
    ? await invoke<ArrayBuffer>("round_frames", { round })
    : await (await fetch(`/dev-demo/round_${round}.bin`)).arrayBuffer();
  const rf = new RoundFrames(buf, info);
  cache.set(round, rf);
  return rf;
}

/** Clan de chaque joueur, lu au début des rounds (le clan ne change pas d'un round à l'autre). */
async function computeClans(info: MatchInfo): Promise<string[]> {
  const clans = info.players.map(() => "");
  // shortcut: s'arrête aux 5 premiers rounds, un joueur arrivé plus tard reste sans équipe
  for (let round = 0; round < Math.min(5, info.rounds.length) && clans.includes(""); round++) {
    const f = await loadRound(info, round);
    const r = info.rounds[round];
    clans.forEach((c, slot) => {
      if (c) return;
      const fl = f.state(slot, f.firstTick + 1).flags;
      clans[slot] = fl & FLAG.CT ? r.ctTeam : fl & FLAG.T ? r.tTeam : "";
    });
  }
  return clans;
}

export { IN_TAURI };

/** Libellé d'une étape d'analyse envoyée par Rust ; repli sur le texte brut si la clé est inconnue. */
export function stageText(stage: string): string {
  return stage in STAGES.en ? stages(stage as keyof typeof STAGES.en) : stage;
}

/**
 * Message d'une erreur renvoyée par Rust (« clé » ou « clé: détail »), dans la langue courante.
 * Repli sur le texte brut si la clé est inconnue (erreurs système, JS).
 */
export function errorText(e: unknown): string {
  const s = e instanceof Error ? e.message : String(e);
  const [, key, detail = ""] = /^(\w+)(?::\s*([\s\S]*))?$/.exec(s) ?? [];
  return key && key in BACKEND_ERRORS.en ? backendErrors(key as keyof typeof BACKEND_ERRORS.en, { detail }) : s;
}

export const useViewer = create<ViewerState>((set, get) => ({
  status: "idle",
  error: null,
  info: null,
  round: 0,
  frames: null,
  tick: 0,
  playing: false,
  speed: 1,
  selected: null,
  follow: false,
  progress: null,
  recents: loadRecents(),
  clans: [],
  shown: loadShown(),

  openDemo: async (path) => {
    set({ status: "loading", error: null, playing: false, progress: null });
    cache.clear();
    try {
      const info = IN_TAURI
        ? await invoke<MatchInfo>("open_demo", { path })
        : ((await (await fetch("/dev-demo/info.json")).json()) as MatchInfo);
      if (info.rounds.length === 0) throw new Error("noRounds"); // clé traduite par errorText
      // Morts parasites du redémarrage serveur (restart admin) : rien de réel ne meurt dans la 1re seconde du round.
      info.kills = info.kills.filter((k) => {
        const r = info.rounds[k.round];
        return !r || k.tick >= r.startTick + info.tickrate;
      });
      // round et images remis à zéro : ceux de la démo précédente peuvent ne pas exister dans celle-ci
      const recents = [path, ...get().recents.filter((p) => p !== path)].slice(0, RECENTS_MAX);
      saveRecents(recents);
      const clans = await computeClans(info);
      set({ info, status: "ready", selected: null, round: 0, frames: null, recents, clans });
      await get().setRound(0, "freeze");
    } catch (e) {
      set({ status: "error", error: e instanceof Error ? e.message : String(e), info: null }); // traduit au rendu (errorText)
    }
  },

  closeDemo: () => {
    cache.clear();
    set({ status: "idle", info: null, frames: null, playing: false, error: null, clans: [] });
  },

  setRound: async (round, at = "freeze") => {
    const info = get().info;
    if (!info) return;
    round = Math.max(0, Math.min(info.rounds.length - 1, round));
    const frames = await loadRound(info, round);
    const r = info.rounds[round];
    const tick =
      at === "start" ? r.startTick : at === "freeze" ? Math.max(r.startTick, r.freezeEndTick - 5 * 64) : at;
    set({ round, frames, tick: clampTick(tick, frames) });
    // Précharge le round suivant pour un enchaînement sans attente.
    if (round + 1 < info.rounds.length) void loadRound(info, round + 1);
  },

  seek: (tick) => {
    const f = get().frames;
    if (f) set({ tick: clampTick(tick, f) });
  },
  togglePlay: () => set((s) => ({ playing: !s.playing })),
  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),
  select: (selected) => set((s) => ({ selected: s.selected === selected ? null : selected })),
  forgetRecent: (path) => {
    const recents = get().recents.filter((p) => p !== path);
    saveRecents(recents);
    set({ recents });
  },
  toggleShown: (b) => {
    const shown = { ...get().shown, [b]: !get().shown[b] };
    try {
      localStorage.setItem(SHOWN_KEY, JSON.stringify(shown));
    } catch {
      // stockage indisponible : le choix vaut pour la session
    }
    set({ shown });
  },
}));

function clampTick(tick: number, f: RoundFrames): number {
  return Math.max(f.firstTick, Math.min(f.lastTick, tick));
}

/** Boucle de lecture : avance le tick au rythme réel × vitesse, enchaîne les rounds. */
export function startPlaybackLoop(): () => void {
  let last = performance.now();
  let raf = 0;
  let advancing = false;
  const step = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const s = useViewer.getState();
    if (s.playing && s.frames && s.info && !advancing) {
      const next = s.tick + dt * s.info.tickrate * s.speed;
      if (next >= s.frames.lastTick) {
        if (s.round + 1 < s.info.rounds.length) {
          advancing = true;
          void s.setRound(s.round + 1, "start").finally(() => (advancing = false));
        } else {
          useViewer.setState({ tick: s.frames.lastTick, playing: false });
        }
      } else {
        useViewer.setState({ tick: next });
      }
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}

// Accès au store depuis la console en développement (tests, débogage).
if (import.meta.env.DEV) (window as unknown as { viewer: typeof useViewer }).viewer = useViewer;

// Self-check de errorText (lancé en dev) : clé connue traduite, détail gardé, texte inconnu rendu tel quel.
if (import.meta.env.DEV) {
  console.assert(errorText("zipNoDem") !== "zipNoDem", "clé seule");
  console.assert(errorText("zipUnreadable: bad header").includes("bad header"), "clé + détail");
  console.assert(errorText("os error 2: x") === "os error 2: x", "texte brut");
  console.assert(errorText(new Error("noRounds")) !== "noRounds", "Error JS");
}
