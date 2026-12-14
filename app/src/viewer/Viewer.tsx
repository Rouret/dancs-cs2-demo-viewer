import { useEffect, useRef, useState } from "react";
import { roundClock } from "../lib/clock";
import { clearCache, importCs2, IN_TAURI, pickFolder } from "../lib/backend";
import { errorText, MATCH_BLOCKS, ROUND_BLOCKS, startPlaybackLoop, SPEEDS, useViewer } from "../lib/store";
import { scoreBefore } from "../lib/stats";
import { KillFeed } from "./KillFeed";
import { RoundStats } from "./RoundStats";
import { MapCanvas } from "./MapCanvas";
import { Glyph } from "./Icon";
import { MatchView } from "./MatchView";
import { TeamPanels } from "./TeamPanel";
import { Timeline } from "./Timeline";
import { m } from "../i18n/viewer";
import { m as ma } from "../i18n/app";
import { m as mm } from "../i18n/match";

export function Viewer() {
  const info = useViewer((s) => s.info)!;
  const [view, setView] = useState<"round" | "match">("round");
  const [matchSeen, setMatchSeen] = useState(false);
  useEffect(() => {
    if (view === "match") setMatchSeen(true);
  }, [view]);

  useEffect(() => startPlaybackLoop(), []);
  const shown = useViewer((s) => s.shown);
  const right = shown.kills || shown.stats;

  // Raccourcis de lecture
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      const s = useViewer.getState();
      const tr = info.tickrate;
      const stepS = e.shiftKey ? 1 : 5;
      switch (e.key) {
        case " ":
          e.preventDefault();
          s.togglePlay();
          break;
        case "ArrowLeft":
          e.preventDefault();
          s.seek(s.tick - stepS * tr);
          break;
        case "ArrowRight":
          e.preventDefault();
          s.seek(s.tick + stepS * tr);
          break;
        case ",":
          s.setPlaying(false);
          s.seek(s.tick - info.frameStep);
          break;
        case ".":
          s.setPlaying(false);
          s.seek(s.tick + info.frameStep);
          break;
        case "[":
        case "PageUp":
          void s.setRound(s.round - 1);
          break;
        case "]":
        case "PageDown":
          void s.setRound(s.round + 1);
          break;
        case "ArrowUp": {
          e.preventDefault();
          const i = SPEEDS.indexOf(s.speed);
          s.setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, i + 1)]);
          break;
        }
        case "ArrowDown": {
          e.preventDefault();
          const i = SPEEDS.indexOf(s.speed);
          s.setSpeed(SPEEDS[Math.max(0, i - 1)]);
          break;
        }
        case "Escape":
          useViewer.setState({ selected: null });
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [info]);

  return (
    <div className="viewer" style={view === "round" ? gridOf(shown.teams, right, shown.timeline) : undefined}>
      <TopBar view={view} setView={setView} />
      {/* la vue Match reste montée une fois ouverte : son analyse n'est calculée qu'une fois par démo */}
      {matchSeen && (
        <div style={{ display: view === "match" ? "contents" : "none" }}>
          <MatchView onOpenRound={() => setView("round")} />
        </div>
      )}
      {view === "round" && (
        <>
          {shown.teams && (
            <aside className="left">
              <TeamPanels />
            </aside>
          )}
          <main className="center">
            <MapCanvas />
          </main>
          {right && (
            <aside className="right">
              <RightPanel />
            </aside>
          )}
          {shown.timeline && (
            <footer className="bottom">
              <Timeline />
            </footer>
          )}
        </>
      )}
    </div>
  );
}

/** Grille du viewer de round sans les colonnes et la ligne masquées dans les Paramètres. */
function gridOf(left: boolean, right: boolean, bottom: boolean) {
  const cols = [left && "left", "center", right && "right"].filter(Boolean) as string[];
  const size = { left: "var(--side-left)", center: "minmax(0, 1fr)", right: "var(--side-right)" };
  const row = (a: string) => `"${cols.map((c) => (a === "mid" ? c : a)).join(" ")}"`;
  return {
    gridTemplateColumns: cols.map((c) => size[c as keyof typeof size]).join(" "),
    gridTemplateRows: `var(--topbar-h) minmax(0, 1fr)${bottom ? " auto" : ""}`,
    gridTemplateAreas: [row("top"), row("mid"), bottom && row("bottom")].filter(Boolean).join(" "),
  };
}

/** Colonne de droite : kill feed et stats des joueurs, en onglets (un seul si l'autre est masqué). */
function RightPanel() {
  const shown = useViewer((s) => s.shown);
  const [picked, setTab] = useState<"kills" | "stats">("kills");
  const tab = shown[picked] ? picked : picked === "kills" ? "stats" : "kills";
  if (!shown.kills || !shown.stats) return <div className="right-body">{tab === "kills" ? <KillFeed /> : <RoundStats />}</div>;
  return (
    <>
      <div className="panel-head">
        <div className="seg fill" role="tablist">
          <button role="tab" aria-selected={tab === "kills"} className={tab === "kills" ? "on" : ""} onClick={() => setTab("kills")}>
            {m("tabKills")}
          </button>
          <button role="tab" aria-selected={tab === "stats"} className={tab === "stats" ? "on" : ""} onClick={() => setTab("stats")}>
            {m("tabPlayerStats")}
          </button>
        </div>
      </div>
      <div className="right-body">{tab === "kills" ? <KillFeed /> : <RoundStats />}</div>
    </>
  );
}

function TopBar({ view, setView }: { view: "round" | "match"; setView: (v: "round" | "match") => void }) {
  const info = useViewer((s) => s.info)!;
  const round = useViewer((s) => s.round);
  const close = useViewer((s) => s.closeDemo);
  const confirm = useRef<HTMLDialogElement>(null);
  const quit = useRef<HTMLButtonElement>(null);
  const askQuit = () => {
    confirm.current?.showModal();
    quit.current?.focus();
  };
  useViewer((s) => Math.floor(s.tick / 16)); // horloge rafraîchie 4 fois par seconde
  const tick = useViewer.getState().tick;
  const r = info.rounds[round];
  const clock = roundClock(info, r, tick);
  const last = info.rounds[info.rounds.length - 1];

  return (
    <header className="topbar">
      <div className="topbar-start">
        <button className="btn btn-sm" onClick={askQuit} title={m("openAnotherDemo")}>
          <Glyph name="left" size={14} />
          {m("demos")}
        </button>
        {/* modale native : Échap annule, le focus va sur « Quitter », Entrée le valide ;
            stopPropagation garde les raccourcis de lecture (Espace, flèches) hors de la modale */}
        <dialog
          ref={confirm}
          className="confirm-dialog"
          aria-labelledby="confirm-quit-title"
          onKeyDown={(e) => e.stopPropagation()}
        >
          <h2 id="confirm-quit-title">{m("quitTitle")}</h2>
          <p>{m("quitBody")}</p>
          <div className="confirm-actions">
            <button className="btn btn-line" onClick={() => confirm.current?.close()}>
              {m("cancel")}
            </button>
            <button ref={quit} className="btn btn-solid" onClick={close}>
              {m("quitDemo")}
            </button>
          </div>
        </dialog>
        <span className="topbar-sep" />
        <div className="match-title">
          <strong>{info.map.replace("de_", "")}</strong>
          <span>
            {last.ctTeam} {last.scoreCt} : {last.scoreT} {last.tTeam}
          </span>
        </div>
      </div>
      {/* en vue Match, le score du round n'a pas de sens : la colonne reste vide */}
      <div className="scoreboard" hidden={view === "match"}>
        <span className="sb-team ct">{r.ctTeam}</span>
        <span className="sb-score ct">{scoreBefore(info.rounds, round, r.ctTeam)}</span>
        <div className={`sb-clock ${clock.phase}`}>
          <span className="sb-round">{m("roundN", { n: r.num })}</span>
          <span className="sb-time" title={clock.phase === "bomb" ? m("bombPlanted") : undefined}>
            {clock.phase === "freeze" ? m("freeze", { t: clock.label }) : clock.label}
          </span>
        </div>
        <span className="sb-score t">{scoreBefore(info.rounds, round, r.tTeam)}</span>
        <span className="sb-team t">{r.tTeam}</span>
      </div>
      <div className="topbar-end">
        <div className="seg" role="tablist" aria-label={m("view")}>
          <button role="tab" aria-selected={view === "round"} className={view === "round" ? "on" : ""} onClick={() => setView("round")}>
            {m("viewRound")}
          </button>
          <button role="tab" aria-selected={view === "match"} className={view === "match" ? "on" : ""} onClick={() => setView("match")}>
            {m("viewMatch")}
          </button>
        </div>
        <Settings />
      </div>
    </header>
  );
}

/** Paramètres : cocher ou décocher les blocs affichés, mémorisé d'une session à l'autre. */
function Settings() {
  const shown = useViewer((s) => s.shown);
  const toggle = useViewer((s) => s.toggleShown);
  const dlg = useRef<HTMLDialogElement>(null);
  const [cleared, setCleared] = useState<string | null>(null);
  const clear = () =>
    clearCache().then(() => setCleared(m("cacheCleared")), (e) => setCleared(String(e)));
  const [imported, setImported] = useState<string | null>(null);
  const reimport = async () => {
    try {
      await importCs2().catch(async (e) => {
        // CS2 hors des bibliothèques Steam : le dossier est redemandé
        const folder = String(e) === "cs2NotFound" && (await pickFolder(ma("cs2Folder")));
        if (!folder) throw e;
        await importCs2(folder);
      });
      setImported(m("imagesDone"));
    } catch (e) {
      setImported(errorText(e));
    }
  };
  const label = {
    teams: m("teams"), kills: m("tabKills"), stats: m("tabPlayerStats"), timeline: m("timeline"),
    players: mm("players"), utility: mm("utility"), utilErrors: mm("utilErrors"), errors: mm("errors"), highlights: mm("highlights"),
  };
  const group = (title: string, blocks: readonly (keyof typeof label)[]) => (
    <fieldset className="settings-group">
      <legend>{title}</legend>
      {blocks.map((b) => (
        <label key={b} className="settings-row">
          <input type="checkbox" checked={shown[b]} onChange={() => toggle(b)} />
          {label[b]}
        </label>
      ))}
    </fieldset>
  );
  return (
    <>
      <button className="btn btn-icon" title={m("settings")} aria-label={m("settings")} onClick={() => dlg.current?.showModal()}>
        <Glyph name="settings" />
      </button>
      {/* même modale native que « Quitter » : Échap ferme */}
      <dialog ref={dlg} className="confirm-dialog" aria-labelledby="settings-title" onKeyDown={(e) => e.stopPropagation()}>
        <h2 id="settings-title">{m("settings")}</h2>
        {group(m("roundView"), ROUND_BLOCKS)}
        {group(m("matchView"), MATCH_BLOCKS)}
        {IN_TAURI && (
          <fieldset className="settings-group">
            <legend>{m("storage")}</legend>
            <p className="settings-hint">{m("cacheHint")}</p>
            <button className="btn btn-line btn-sm" disabled={cleared !== null} onClick={clear}>
              {cleared ?? m("clearCache")}
            </button>
            <p className="settings-hint">{m("imagesHint")}</p>
            <button className="btn btn-line btn-sm" disabled={imported !== null} onClick={reimport}>
              {imported ?? m("imagesImport")}
            </button>
          </fieldset>
        )}
        <div className="confirm-actions">
          <button className="btn btn-solid" onClick={() => dlg.current?.close()}>
            {m("close")}
          </button>
        </div>
      </dialog>
    </>
  );
}
