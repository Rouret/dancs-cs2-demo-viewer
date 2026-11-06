import { useEffect, useState } from "react";
import { useViewer } from "../lib/store";
import { current, useLabels } from "./labeling";

export function show(v: unknown): string {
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
  useViewer((s) => s.round);
  const { auto, autoError, active, loadAuto } = useLabels();
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (info && auto?.path !== info.id) void loadAuto(info.id);
  }, [info, auto?.path]);

  if (active) return null; // le mode label affiche déjà tout
  const r = current()?.auto;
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
        Propositions{r?.engagement ? ` – engagement ${show(r.engagement.value)}` : ""} – F2 : labelliser
      </button>
      {open && (
        <>
          {autoError && <p className="dt-muted">{autoError}</p>}
          {auto && !r && <p className="dt-muted">Pas de proposition pour ce round (démo pas encore passée dans autolabel.py ?)</p>}
          {r && auto && (
            <>
              {auto.judged.map((d) => row(d, false))}
              <p className="dt-muted">Calculées (lecture seule)</p>
              {auto.computed.map((d) => row(d, true))}
            </>
          )}
        </>
      )}
    </div>
  );
}
