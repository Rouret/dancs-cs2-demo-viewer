import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { RoundFrames } from "./frames";
import { MatchInfo } from "./types";

export interface ParseProgress {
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

  openDemo: (path: string) => Promise<void>;
  closeDemo: () => void;
  setRound: (round: number, at?: "start" | "freeze" | number) => Promise<void>;
  seek: (tick: number) => void;
  togglePlay: () => void;
  setPlaying: (p: boolean) => void;
  setSpeed: (s: number) => void;
  select: (slot: number | null) => void;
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

export { IN_TAURI };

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

  openDemo: async (path) => {
    set({ status: "loading", error: null, playing: false, progress: null });
    cache.clear();
    try {
      const info = IN_TAURI
        ? await invoke<MatchInfo>("open_demo", { path })
        : ((await (await fetch("/dev-demo/info.json")).json()) as MatchInfo);
      if (info.rounds.length === 0) throw new Error("Aucun round trouvé dans cette démo.");
      // round et images remis à zéro : ceux de la démo précédente peuvent ne pas exister dans celle-ci
      set({ info, status: "ready", selected: null, round: 0, frames: null });
      await get().setRound(0, "freeze");
    } catch (e) {
      set({ status: "error", error: String(e), info: null });
    }
  },

  closeDemo: () => {
    cache.clear();
    set({ status: "idle", info: null, frames: null, playing: false, error: null });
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
