import { useEffect, useRef, useState } from "react";
import { roundClock } from "../lib/clock";
import { startPlaybackLoop, SPEEDS, useViewer } from "../lib/store";
import { KillFeed } from "./KillFeed";
import { RoundStats } from "./RoundStats";
import { MapCanvas } from "./MapCanvas";
import { Glyph } from "./Icon";
import { MatchView } from "./MatchView";
import { TeamPanels } from "./TeamPanel";
import { Timeline } from "./Timeline";

export function Viewer() {
  const info = useViewer((s) => s.info)!;
  const [view, setView] = useState<"round" | "match">("round");
  const [matchSeen, setMatchSeen] = useState(false);
  useEffect(() => {
    if (view === "match") setMatchSeen(true);
  }, [view]);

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
      {/* la vue Match reste montée une fois ouverte : son analyse n'est calculée qu'une fois par démo */}
      {matchSeen && (
        <div style={{ display: view === "match" ? "contents" : "none" }}>
          <MatchView onOpenRound={() => setView("round")} />
        </div>
      )}
      {view === "round" && (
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
      <div className="panel-head">
        <div className="seg fill" role="tablist">
          <button role="tab" aria-selected={tab === "kills"} className={tab === "kills" ? "on" : ""} onClick={() => setTab("kills")}>
            Kills
          </button>
          <button role="tab" aria-selected={tab === "stats"} className={tab === "stats" ? "on" : ""} onClick={() => setTab("stats")}>
            Stats joueurs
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
  const before = (team: string) =>
    info.rounds.slice(0, round).filter((p) => (p.winner === "CT" ? p.ctTeam : p.tTeam) === team).length;
  const last = info.rounds[info.rounds.length - 1];

  return (
    <header className="topbar">
      <div className="topbar-start">
        <button className="btn btn-sm" onClick={askQuit} title="Ouvrir une autre démo">
          <Glyph name="left" size={14} />
          Démos
        </button>
        {/* modale native : Échap annule, le focus va sur « Quitter », Entrée le valide ;
            stopPropagation garde les raccourcis de lecture (Espace, flèches) hors de la modale */}
        <dialog
          ref={confirm}
          className="confirm-dialog"
          aria-labelledby="confirm-quit-title"
          onKeyDown={(e) => e.stopPropagation()}
        >
          <h2 id="confirm-quit-title">Êtes-vous sûr de quitter cette démo ?</h2>
          <p>Vous reviendrez à l'accueil pour ouvrir une autre démo.</p>
          <div className="confirm-actions">
            <button className="btn btn-line" onClick={() => confirm.current?.close()}>
              Annuler
            </button>
            <button ref={quit} className="btn btn-solid" onClick={close}>
              Quitter la démo
            </button>
          </div>
        </dialog>
        <span className="topbar-sep" />
        <div className="match-title">
          <strong>{info.map.replace("de_", "")}</strong>
          <span>
            {last.ctTeam} {last.scoreCt} – {last.scoreT} {last.tTeam}
          </span>
        </div>
      </div>
      {/* en vue Match, le score du round n'a pas de sens : la colonne reste vide */}
      <div className="scoreboard" hidden={view === "match"}>
        <span className="sb-team ct">{r.ctTeam}</span>
        <span className="sb-score ct">{before(r.ctTeam)}</span>
        <div className={`sb-clock ${clock.phase}`}>
          <span className="sb-round">Round {r.num}</span>
          <span className="sb-time" title={clock.phase === "bomb" ? "Bombe posée" : undefined}>
            {clock.phase === "freeze" ? `Freeze ${clock.label}` : clock.label}
          </span>
        </div>
        <span className="sb-score t">{before(r.tTeam)}</span>
        <span className="sb-team t">{r.tTeam}</span>
      </div>
      <div className="topbar-end seg" role="tablist" aria-label="Vue">
        <button role="tab" aria-selected={view === "round"} className={view === "round" ? "on" : ""} onClick={() => setView("round")}>
          Round
        </button>
        <button role="tab" aria-selected={view === "match"} className={view === "match" ? "on" : ""} onClick={() => setView("match")}>
          Match
        </button>
      </div>
    </header>
  );
}
