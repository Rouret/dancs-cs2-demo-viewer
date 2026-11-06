import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { useViewer } from "../lib/store";

/** Auteur des labels humains. shortcut: un seul annotateur, à rendre configurable pour le second annotateur (§6). */
export const AUTHOR = "lucas";

export interface Proposal {
  value: unknown;
  conf: number;
  model: string;
}

interface AutoLabelsRaw {
  demo_id: string;
  taxonomy_version: number;
  taxonomy: string;
  labels: [number, string, string, number, string][];
  human: [number, string, string][];
}

export interface QueueItem {
  demo_id: string;
  freeze_end_tick: number;
  round_num: number;
  blind: boolean;
  path: string;
  done: boolean;
}

export interface Fake {
  site: "A" | "B";
  utilityHeavy: boolean;
}

export interface Draft {
  tempo: string | null;
  executeType: string | null;
  split: boolean;
  fake: Fake | null;
  lurk: boolean;
  rotate: boolean;
  unsure: boolean;
  skip: boolean;
  /** Dimensions calculées signalées « règle fausse » (null = rien de signalé). */
  ruleFlag: string[] | null;
}

export const JUDGED = ["tempo", "executeType", "split", "fake", "lurk", "rotate"] as const;

interface Auto {
  path: string;
  demoId: string;
  taxVersion: number;
  judged: string[];
  computed: string[];
  executeTypes: string[];
  rounds: Map<number, Record<string, Proposal>>;
  human: Map<number, Record<string, unknown>>;
}

interface LabelState {
  auto: Auto | null;
  autoError: string | null;
  active: boolean;
  /** Lecture intelligente et image résumé (§3). */
  smart: boolean;
  summary: boolean;
  batchId: number | null;
  queue: QueueItem[];
  cursor: number;
  /** Round pour lequel le brouillon a été préparé : `${demoId}:${freeze_end_tick}`. */
  draftKey: string | null;
  draft: Draft | null;
  status: string | null;

  loadAuto: (path: string) => Promise<void>;
  loadQueue: () => Promise<void>;
  go: (i: number) => Promise<void>;
  edit: (patch: Partial<Draft>) => void;
  validate: () => Promise<void>;
}

/** Round courant du viewer et son entrée dans le lot (s'il en fait partie). */
export function current() {
  const v = useViewer.getState();
  const s = useLabels.getState();
  const r = v.info?.rounds[v.round];
  if (!r || !s.auto || s.auto.path !== v.info!.id) return null;
  const fet = r.freezeEndTick;
  const item = s.queue.find((q) => q.demo_id === s.auto!.demoId && q.freeze_end_tick === fet) ?? null;
  return { fet, round: r, item, auto: s.auto.rounds.get(fet) ?? {}, human: s.auto.human.get(fet) };
}

function draftFor(c: NonNullable<ReturnType<typeof current>>): Draft {
  const h = c.human ?? {};
  const blind = c.item?.blind ?? false;
  // label humain d'abord (y compris migré), sinon proposition (masquée en aveugle) : un label migré
  // incomplet (executeType à refaire après une migration) garde ses autres dimensions
  const p = (k: string) => (k in h ? h[k] : blind ? undefined : c.auto[k]?.value);
  return {
    tempo: (p("tempo") as string) ?? null,
    executeType: (p("executeType") as string) ?? null,
    split: Boolean(p("split")),
    fake: (p("fake") as Fake) ?? null,
    lurk: Boolean(p("lurk")),
    rotate: Boolean(p("rotate")),
    unsure: false,
    skip: Boolean(h.skip),
    ruleFlag: (h.ruleFlag as string[]) ?? null,
  };
}

export const useLabels = create<LabelState>((set, get) => ({
  auto: null,
  autoError: null,
  active: false,
  smart: true,
  summary: true,
  batchId: null,
  queue: [],
  cursor: 0,
  draftKey: null,
  draft: null,
  status: null,

  loadAuto: async (path) => {
    set({ autoError: null });
    try {
      const r = await invoke<AutoLabelsRaw>("auto_labels", { path });
      const tax = JSON.parse(r.taxonomy);
      const rounds = new Map<number, Record<string, Proposal>>();
      for (const [tick, dim, value, conf, model] of r.labels) {
        if (!rounds.has(tick)) rounds.set(tick, {});
        rounds.get(tick)![dim] = { value: JSON.parse(value), conf, model };
      }
      const human = new Map<number, Record<string, unknown>>();
      for (const [tick, dim, value] of r.human) {
        if (!human.has(tick)) human.set(tick, {});
        human.get(tick)![dim] = JSON.parse(value);
      }
      if (useViewer.getState().info?.id !== path) return; // une autre démo a été ouverte entre-temps
      set({
        auto: {
          path,
          demoId: r.demo_id,
          taxVersion: r.taxonomy_version,
          judged: Object.keys(tax.judged),
          computed: Object.keys(tax.computed),
          executeTypes: tax.judged.executeType.values,
          rounds,
          human,
        },
        draftKey: null,
      });
    } catch (e) {
      set({ autoError: String(e), auto: null });
    }
  },

  loadQueue: async () => {
    try {
      const q = await invoke<{ batch_id: number; items: QueueItem[] }>("batch_queue");
      const first = q.items.findIndex((i) => !i.done);
      set({ batchId: q.batch_id, queue: q.items, cursor: first < 0 ? 0 : first, status: null });
    } catch (e) {
      set({ status: String(e) });
    }
  },

  go: async (i) => {
    const { queue } = get();
    const item = queue[i];
    if (!item) return;
    set({ cursor: i, status: null });
    const v = useViewer.getState();
    if (v.info?.id !== item.path) {
      await v.openDemo(item.path);
      if (useViewer.getState().status !== "ready") return set({ status: useViewer.getState().error });
    }
    const info = useViewer.getState().info!;
    const idx = info.rounds.findIndex((r) => r.freezeEndTick === item.freeze_end_tick);
    if (idx < 0) return set({ status: `Round introuvable dans la démo (freeze_end_tick ${item.freeze_end_tick})` });
    await useViewer.getState().setRound(idx, get().smart ? info.rounds[idx].freezeEndTick : "freeze");
    if (get().smart) useViewer.getState().setPlaying(true);
  },

  edit: (patch) => set((s) => ({ draft: s.draft ? { ...s.draft, ...patch } : s.draft })),

  validate: async () => {
    const s = get();
    const c = current();
    const d = s.draft;
    if (!c || !d || !s.auto) return;
    if (!d.skip && (!d.tempo || !d.executeType)) return set({ status: "tempo et executeType sont obligatoires" });
    const values: [string, unknown][] = d.skip
      ? [["skip", true]]
      : [
          ["tempo", d.tempo],
          ["executeType", d.executeType],
          ["split", d.split],
          ["fake", d.fake],
          ["lurk", d.lurk],
          ["rotate", d.rotate],
        ];
    if (d.ruleFlag) values.push(["ruleFlag", d.ruleFlag]);
    const inBatch = c.item !== null;
    const rows = values.map(([dim, value]) => {
      const p = c.auto[dim];
      return {
        demo_id: s.auto!.demoId,
        freeze_end_tick: c.fet,
        dimension: dim,
        value_json: JSON.stringify(value),
        taxonomy_version: s.auto!.taxVersion,
        author: AUTHOR,
        model_version: p?.model ?? null,
        auto_confidence: p?.conf ?? null,
        proposed_json: p ? JSON.stringify(p.value) : null,
        human_confidence: d.unsure ? "unsure" : "sure",
        batch_id: inBatch ? s.batchId : null,
      };
    });
    try {
      await invoke("labels_save", { rows });
    } catch (e) {
      return set({ status: `Échec de l'enregistrement : ${e}` });
    }
    s.auto.human.set(c.fet, Object.fromEntries(values));
    const queue = s.queue.map((q) => (q === c.item ? { ...q, done: true } : q));
    set({ queue, status: `Enregistré (round ${c.round.num})` });
    const next = queue.findIndex((q, i) => i > s.cursor && !q.done);
    const any = next >= 0 ? next : queue.findIndex((q) => !q.done);
    if (inBatch && any >= 0) await get().go(any);
    else if (inBatch) set({ status: "Lot terminé" });
  },
}));

/** Prépare le brouillon quand le round courant change (appelé à chaque rendu du panneau). */
export function syncDraft() {
  const c = current();
  const s = useLabels.getState();
  const key = c ? `${s.auto!.demoId}:${c.fet}` : null;
  if (key !== s.draftKey) useLabels.setState({ draftKey: key, draft: c ? draftFor(c) : null });
}

/** Instant (tick) d'engagement proposé pour le round courant, ou null. */
export function engagementTick(): number | null {
  const c = current();
  const e = c?.auto.engagement?.value as { t: number | null } | undefined;
  return e?.t != null ? c!.fet + e.t * useViewer.getState().info!.tickrate : null;
}
