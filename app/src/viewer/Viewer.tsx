import { useEffect, useState } from "react";
import { REASONS, roundClock } from "../lib/clock";
import { startPlaybackLoop, SPEEDS, useViewer } from "../lib/store";
import { KillFeed } from "./KillFeed";
import { RoundStats } from "./RoundStats";
import { MapCanvas } from "./MapCanvas";
import { MatchView } from "./MatchView";
import { TeamPanels } from "./TeamPanel";
import { Timeline } from "./Timeline";

export function Viewer() {
  const info = useViewer((s) => s.info)!;
  const [view, setView] = useState<"round" | "match">("round");

  useEffect(() => startPlaybackLoop(), []);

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
    <div className="viewer">
      <TopBar view={view} setView={setView} />
      {view === "match" ? (
        <MatchView onOpenRound={() => setView("round")} />
      ) : (
        <>
          <aside className="left">
            <TeamPanels />
          </aside>
          <main className="center">
            <MapCanvas />
          </main>
          <aside className="right">
            <RightPanel />
          </aside>
          <footer className="bottom">
            <Timeline />
          </footer>
        </>
      )}
    </div>
  );
}

/** Colonne de droite : kill feed et stats des joueurs, en onglets. */
function RightPanel() {
  const [tab, setTab] = useState<"kills" | "stats">("kills");
  return (
    <>
      <div className="tabs">
        <button className={tab === "kills" ? "on" : ""} onClick={() => setTab("kills")}>
          Kills
        </button>
        <button className={tab === "stats" ? "on" : ""} onClick={() => setTab("stats")}>
          Stats joueurs
        </button>
      </div>
      {tab === "kills" ? <KillFeed /> : <RoundStats />}
    </>
  );
}

function TopBar({ view, setView }: { view: "round" | "match"; setView: (v: "round" | "match") => void }) {
  const info = useViewer((s) => s.info)!;
  const round = useViewer((s) => s.round);
  const close = useViewer((s) => s.closeDemo);
  useViewer((s) => Math.floor(s.tick / 16)); // horloge rafraîchie 4 fois par seconde
  const tick = useViewer.getState().tick;
  const r = info.rounds[round];
  const clock = roundClock(info, r, tick);
  const before = (team: string) =>
    info.rounds.slice(0, round).filter((p) => (p.winner === "CT" ? p.ctTeam : p.tTeam) === team).length;
  const last = info.rounds[info.rounds.length - 1];

  return (
    <header className="topbar">
      <button className="back" onClick={close} title="Ouvrir une autre démo">
        ← Démos
      </button>
      <div className="stats-scope view-tabs">
        <button className={view === "round" ? "on" : ""} onClick={() => setView("round")}>
          Round
        </button>
        <button className={view === "match" ? "on" : ""} onClick={() => setView("match")}>
          Match
        </button>
      </div>
      <div className="match-title">
        <strong>{info.map.replace("de_", "")}</strong>
        <span className="muted">
          {last.ctTeam} {last.scoreCt} – {last.scoreT} {last.tTeam}
        </span>
      </div>
      <div className="scoreboard">
        <span className="sb-team ct">{r.ctTeam}</span>
        <span className="sb-score ct">{before(r.ctTeam)}</span>
        <div className={`sb-clock ${clock.phase}`}>
          <span className="sb-round">Round {r.num}</span>
          <span className="sb-time">
            {clock.phase === "bomb" ? "💣 " : ""}
            {clock.phase === "freeze" ? `Freeze ${clock.label}` : clock.label}
          </span>
        </div>
        <span className="sb-score t">{before(r.tTeam)}</span>
        <span className="sb-team t">{r.tTeam}</span>
      </div>
      <div className="round-result muted">
        {clock.phase === "over" ? `${r.winner === "CT" ? r.ctTeam : r.tTeam} : ${REASONS[r.reason] ?? r.reason}` : ""}
      </div>
    </header>
  );
}
