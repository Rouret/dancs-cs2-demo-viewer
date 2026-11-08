import { useEffect } from "react";
import { useViewer } from "../lib/store";
import { Zone, useZones } from "./zones";

/** Éditeur de zones (F3) : afficher, dessiner, renommer, marquer site, ordonner, supprimer, enregistrer. */
export function ZonePanel() {
  const map = useViewer((s) => s.info?.map);
  const st = useZones();

  useEffect(() => {
    // shortcut: changer de map perd les modifications non enregistrées, à garder en tête tant que l'outil sert à une personne
    if (map && useZones.getState().map !== map) void useZones.getState().load(map);
  }, [map]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const z = useZones.getState();
      if (e.key === "F2" || e.key === "F3") {
        e.preventDefault();
        if (e.key === "F2") return useZones.setState({ visible: !z.visible });
        return useZones.setState({ editing: !z.editing, drawing: null });
      }
      if (!z.drawing) return;
      if (e.key === "Enter") useZones.getState().finishDrawing();
      else if (e.key === "Escape") useZones.setState({ drawing: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const update = (i: number, patch: Partial<Zone>) => st.set(st.zones.map((z, k) => (k === i ? { ...z, ...patch } : z)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= st.zones.length) return;
    const zs = [...st.zones];
    [zs[i], zs[j]] = [zs[j], zs[i]];
    st.set(zs, j);
  };
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
  const sel = st.selected !== null ? st.zones[st.selected] : null;

  if (!st.editing) return null;
  return (
    <div className="dt-zones">
      <div className="dt-row">
        <button className={st.visible ? "on" : ""} onClick={() => useZones.setState({ visible: !st.visible })}>
          Zones
        </button>
        <button
          className={st.editing ? "on" : ""}
          onClick={() => useZones.setState({ editing: !st.editing, drawing: null })}
        >
          Éditer
        </button>
        {st.editing && (
          <button disabled={!st.dirty} onClick={() => void st.save()}>
            Enregistrer{st.dirty ? " •" : ""}
          </button>
        )}
      </div>

      {st.editing && (
        <>
          <ol className="dt-list">
            {st.zones.map((z, i) => (
              <li key={i} className={st.selected === i ? "on" : ""} onClick={() => useZones.setState({ selected: i })}>
                {z.name}
                {z.site && <span className="dt-site">site {z.site}</span>}
                {z.zMin != null || z.zMax != null ? <span className="dt-muted"> z</span> : null}
              </li>
            ))}
          </ol>

          {sel && st.selected !== null && (
            <div className="dt-edit">
              <input value={sel.name} onChange={(e) => update(st.selected!, { name: e.target.value })} />
              <select
                value={sel.site ?? ""}
                onChange={(e) => update(st.selected!, { site: (e.target.value || null) as Zone["site"] })}
              >
                <option value="">pas un site</option>
                <option value="A">site A</option>
                <option value="B">site B</option>
              </select>
              <div className="dt-row">
                <input
                  placeholder="z min"
                  value={sel.zMin ?? ""}
                  onChange={(e) => update(st.selected!, { zMin: num(e.target.value) })}
                />
                <input
                  placeholder="z max"
                  value={sel.zMax ?? ""}
                  onChange={(e) => update(st.selected!, { zMax: num(e.target.value) })}
                />
              </div>
              <div className="dt-row">
                <button title="Priorité plus haute (gagne en cas de chevauchement)" onClick={() => move(st.selected!, -1)}>
                  ↑
                </button>
                <button title="Priorité plus basse" onClick={() => move(st.selected!, 1)}>
                  ↓
                </button>
                <button
                  onClick={() => st.set(st.zones.filter((_, k) => k !== st.selected), null)}
                  className="dt-danger"
                >
                  Supprimer
                </button>
              </div>
              <p className="dt-muted">Glisser un sommet – Alt+clic le supprime – glisser un point bleu pâle en ajoute un</p>
            </div>
          )}

          {st.drawing ? (
            <div className="dt-row">
              <span className="dt-muted">{st.drawing.length} pts – Entrée ou clic sur le 1er point</span>
              <button onClick={st.finishDrawing}>Terminer</button>
              <button onClick={() => useZones.setState({ drawing: null })}>Annuler</button>
            </div>
          ) : (
            <button onClick={() => useZones.setState({ drawing: [], selected: null })}>+ Nouvelle zone</button>
          )}
        </>
      )}
      {st.status && <p className="dt-muted">{st.status}</p>}
    </div>
  );
}
