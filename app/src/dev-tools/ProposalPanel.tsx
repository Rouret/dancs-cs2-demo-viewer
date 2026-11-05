import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useViewer } from "../lib/store";

interface AutoLabels {
  taxonomy: string;
  /** [freeze_end_tick, dimension, valeur JSON, confiance] */
  labels: [number, string, string, number][];
}

type Round = Record<string, { value: unknown; conf: number }>;

function show(v: unknown): string {
  if (v === null || v === undefined) return "–";
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "–";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("utilityHeavy" in o) return `${o.site}${o.utilityHeavy ? " (utilitaire lourd)" : ""}`;
    if ("t" in o) return o.t === null ? "aucun" : `${o.t} s – ${o.site}`;
  }
  return String(v);
}

const dot = (c: number) => (c >= 0.85 ? "var(--green)" : c >= 0.6 ? "#f2a93b" : "var(--red)");

/** Propositions des règles automatiques (data/labels.db) pour le round courant, en lecture seule (E2). */
export function ProposalPanel() {
  const info = useViewer((s) => s.info);
  const round = useViewer((s) => s.round);
  const [data, setData] = useState<{ judged: string[]; computed: string[]; rounds: Map<number, Round> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!info) return;
    let live = true;
    setData(null);
    setError(null);
    invoke<AutoLabels>("auto_labels", { path: info.id })
      .then((r) => {
        if (!live) return;
        const tax = JSON.parse(r.taxonomy);
        const rounds = new Map<number, Round>();
        for (const [tick, dim, value, conf] of r.labels) {
          if (!rounds.has(tick)) rounds.set(tick, {});
          rounds.get(tick)![dim] = { value: JSON.parse(value), conf };
        }
        setData({ judged: Object.keys(tax.judged), computed: Object.keys(tax.computed), rounds });
      })
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [info]);

  const r = info && data?.rounds.get(info.rounds[round]?.freezeEndTick);
  const row = (dim: string, muted: boolean) =>
    r?.[dim] && (
      <div key={dim} className={`dt-prop${muted ? " muted" : ""}`}>
        <span>{dim}</span>
        <span>
          {show(r[dim].value)}
          {!muted && <i style={{ background: dot(r[dim].conf) }} title={`confiance ${r[dim].conf}`} />}
        </span>
      </div>
    );

  return (
    <div className="dt-props">
      <button className={open ? "on" : ""} onClick={() => setOpen(!open)}>
        Propositions{r?.engagement ? ` – engagement ${show(r.engagement.value)}` : ""}
      </button>
      {open && (
        <>
          {error && <p className="dt-muted">{error}</p>}
          {data && !r && <p className="dt-muted">Pas de proposition pour ce round (démo pas encore passée dans autolabel.py ?)</p>}
          {r && (
            <>
              {data!.judged.map((d) => row(d, false))}
              <p className="dt-muted">Calculées (lecture seule)</p>
              {data!.computed.map((d) => row(d, true))}
            </>
          )}
        </>
      )}
    </div>
  );
}
