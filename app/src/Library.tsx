// Bibliothèque de démos : toutes les démos du cache, filtrables par équipe et par map.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { IN_TAURI } from "./lib/store";
import { Glyph } from "./viewer/Icon";
import { m } from "./i18n/app";
import { m as ms } from "./i18n/scouting";

/** Démo de la bibliothèque, telle que renvoyée par la commande Rust `library`. */
interface LibraryDemo {
  path: string;
  fileName: string;
  map: string;
  teamA: string;
  scoreA: number;
  teamB: string;
  scoreB: number;
  cachedAt: number;
}

interface LibraryProgress {
  done: number;
  total: number;
  failed: number;
}

/** « de_mirage » devient « Mirage ». */
export const mapName = (map: string) => {
  const s = map.replace(/^[a-z]+_/, "");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function Library({ onOpen, onScout }: { onOpen: (path: string) => void; onScout: (team: string, paths: string[]) => void }) {
  const [demos, setDemos] = useState<LibraryDemo[]>([]);
  const [team, setTeam] = useState("");
  const [map, setMap] = useState("");
  const [batch, setBatch] = useState<LibraryProgress | null>(null);

  const refresh = () => {
    if (IN_TAURI) void invoke<LibraryDemo[]>("library").then(setDemos);
    // hors Tauri : bibliothèque exportée par `cargo run --bin scout_export` (mode navigateur, dev)
    else void fetch("/dev-demo/library.json").then((r) => (r.ok ? r.json() : [])).then(setDemos, () => {});
  };
  useEffect(refresh, []);

  useEffect(() => {
    if (!IN_TAURI) return;
    const un = listen<LibraryProgress>("library-progress", (e) => setBatch(e.payload));
    return () => {
      void un.then((f) => f());
    };
  }, []);

  const addFolder = async () => {
    const folder = await open({ directory: true, multiple: false, title: m("addFolder") });
    if (typeof folder !== "string") return;
    const res = await invoke<LibraryProgress>("library_add_folder", { folder });
    setBatch(res.failed > 0 ? res : null); // ne reste affiché que s'il y a des démos illisibles
    refresh();
  };

  const running = batch !== null && batch.done < batch.total;
  const maps = [...new Set(demos.map((d) => d.map))].sort();
  // Équipes de la bibliothèque, la plus présente d'abord, avec leur nombre de démos.
  const count = new Map<string, number>();
  for (const d of demos) for (const t of new Set([d.teamA, d.teamB])) if (t) count.set(t, (count.get(t) ?? 0) + 1);
  const teams = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shown = demos.filter((d) => (!map || d.map === map) && (!team || d.teamA === team || d.teamB === team));

  return (
    <section className="library" aria-label={m("libraryAria")}>
      <header className="library-head">
        <h2>{m("libraryTitle")}</h2>
        <span className="muted small">{demos.length}</span>
        <button className="btn btn-icon" onClick={addFolder} disabled={!IN_TAURI || running} title={m("addFolder")} aria-label={m("addFolder")}>
          <Glyph name="plus" />
        </button>
      </header>
      {demos.length > 0 && (
        <div className="library-filters">
          <select className="field" value={team} onChange={(e) => setTeam(e.target.value)} aria-label={m("teamFilter")}>
            <option value="">{m("allTeams")}</option>
            {teams.map(([t, n]) => (
              <option key={t} value={t}>
                {t}&nbsp;&nbsp;{n}
              </option>
            ))}
          </select>
          <select className="field" value={map} onChange={(e) => setMap(e.target.value)} aria-label={m("allMaps")}>
            <option value="">{m("allMaps")}</option>
            {maps.map((k) => (
              <option key={k} value={k}>
                {mapName(k)}
              </option>
            ))}
          </select>
        </div>
      )}
      {team && shown.length > 0 && (
        <button className="btn btn-sm btn-line library-scout" onClick={() => onScout(team, shown.map((d) => d.path))}>
          {ms("scoutTeam", { team })}
        </button>
      )}
      {demos.length === 0 ? (
        <p className="library-empty muted small">{m("libraryEmpty")}</p>
      ) : shown.length === 0 ? (
        <p className="library-empty muted small">{m("libraryNoMatch")}</p>
      ) : (
        <ul>
          {shown.map((d) => (
            <li key={d.path}>
              <button className="btn library-demo" onClick={() => onOpen(d.path)} title={d.path}>
                {d.teamA || d.teamB ? (
                  <span className="library-score">
                    <span>{d.teamA}</span>
                    <span className={d.scoreA >= d.scoreB ? "win" : "muted"}>{d.scoreA}</span>
                    <span className={d.scoreB >= d.scoreA ? "win" : "muted"}>{d.scoreB}</span>
                    <span>{d.teamB}</span>
                  </span>
                ) : (
                  <span className="library-score">{d.fileName}</span>
                )}
                <span className="library-meta small">
                  <span>{mapName(d.map)}</span>
                  <span className="muted">{d.fileName}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {batch && (
        <p className="library-batch muted small" role="status">
          {running ? m("batchProgress", { done: batch.done + 1, total: batch.total }) : m("batchFailed", { n: batch.failed })}
        </p>
      )}
    </section>
  );
}
