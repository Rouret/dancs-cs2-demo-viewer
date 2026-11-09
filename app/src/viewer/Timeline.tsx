import { useEffect, useRef, useState } from "react";
import { fmt } from "../lib/clock";
import { SPEEDS, useViewer } from "../lib/store";
import { FLAG } from "../lib/types";
import { Glyph, TintIcon } from "./Icon";
import { timelinePanels } from "./extensions";
import { m } from "../i18n/viewer";

/** Barre de lecture : contrôles, timeline du round avec ses événements, choix du round. */
export function Timeline() {
  const info = useViewer((s) => s.info)!;
  const round = useViewer((s) => s.round);
  const frames = useViewer((s) => s.frames);
  const playing = useViewer((s) => s.playing);
  const speed = useViewer((s) => s.speed);
  const { togglePlay, setSpeed, setRound, seek } = useViewer.getState();
  const trackRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const [hover, setHover] = useState<{ x: number; tick: number } | null>(null);

  const r = info.rounds[round];
  const t0 = frames?.firstTick ?? r.startTick;
  const t1 = frames?.lastTick ?? r.officialEndTick;
  const span = Math.max(1, t1 - t0);
  const pct = (t: number) => `${((t - t0) / span) * 100}%`;

  // Le curseur bouge à chaque image, sans passer par React.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const { tick } = useViewer.getState();
      const p = `${Math.max(0, Math.min(100, ((tick - t0) / span) * 100))}%`;
      if (cursorRef.current) cursorRef.current.style.left = p;
      if (fillRef.current) fillRef.current.style.width = p;
      if (timeRef.current) timeRef.current.textContent = `${fmt((tick - t0) / info.tickrate)} / ${fmt(span / info.tickrate)}`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [t0, span, info.tickrate]);

  const tickAt = (clientX: number) => {
    const rect = trackRef.current!.getBoundingClientRect();
    return t0 + Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * span;
  };
  const scrubbing = useRef(false);
  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    scrubbing.current = true;
    seek(tickAt(e.clientX));
  };
  const onMove = (e: React.PointerEvent) => {
    const rect = trackRef.current!.getBoundingClientRect();
    setHover({ x: e.clientX - rect.left, tick: tickAt(e.clientX) });
    if (scrubbing.current) seek(tickAt(e.clientX));
  };

  const kills = info.kills.filter((k) => k.round === round);
  const bomb = info.bomb.filter((b) => b.tick >= r.startTick && b.tick <= r.officialEndTick);
  const killerSide = (slot: number | null, tick: number) => {
    if (slot === null || !frames) return "";
    const fl = frames.state(slot, tick).flags;
    return fl & FLAG.CT ? "ct" : fl & FLAG.T ? "t" : "";
  };

  return (
    <div className="timeline">
      <div className="controls">
        <button className="btn btn-icon" title={m("prevRoundTitle")} aria-label={m("prevRound")} onClick={() => setRound(round - 1)} disabled={round === 0}>
          <Glyph name="prev" />
        </button>
        <button className="btn btn-icon" title={m("back5Title")} aria-label={m("back5")} onClick={() => seek(useViewer.getState().tick - 5 * info.tickrate)}>
          <Glyph name="back" />
        </button>
        <button className="btn btn-icon btn-accent play" title={m("playPauseTitle")} aria-label={playing ? m("pause") : m("play")} onClick={togglePlay}>
          <Glyph name={playing ? "pause" : "play"} />
        </button>
        <button className="btn btn-icon" title={m("forward5Title")} aria-label={m("forward5")} onClick={() => seek(useViewer.getState().tick + 5 * info.tickrate)}>
          <Glyph name="forward" />
        </button>
        <button className="btn btn-icon" title={m("nextRoundTitle")} aria-label={m("nextRound")} onClick={() => setRound(round + 1)} disabled={round === info.rounds.length - 1}>
          <Glyph name="next" />
        </button>
        <div className="seg" aria-label={m("speed")}>
          {SPEEDS.map((s) => (
            <button key={s} className={s === speed ? "on" : ""} onClick={() => setSpeed(s)}>
              ×{s}
            </button>
          ))}
        </div>
        <span className="time" ref={timeRef} />
      </div>

      <div
        className="track"
        ref={trackRef}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={() => (scrubbing.current = false)}
        onPointerLeave={() => setHover(null)}
      >
        <div className="track-freeze" style={{ left: 0, width: pct(r.freezeEndTick) }} />
        <div className="track-after" style={{ left: pct(r.endTick), right: 0 }} />
        <div className="track-fill" ref={fillRef} />
        {kills.map((k, i) => {
          const side = killerSide(k.attacker, k.tick);
          return (
            <div
              key={i}
              className={`mk kill ${side}`}
              style={{ left: pct(k.tick) }}
              title={`${k.attacker !== null ? info.players[k.attacker].name : m("world")} → ${k.victim !== null ? info.players[k.victim].name : "?"}${k.headshot ? " (HS)" : ""}`}
            >
              <TintIcon
                name={k.headshot ? "icon_headshot" : "icon_suicide"}
                folder="deathnotice"
                size={12}
                color={side === "ct" ? "var(--ct)" : side === "t" ? "var(--t)" : "#9aa4b1"}
              />
            </div>
          );
        })}
        {bomb
          .filter((b) => b.kind === "plant" || b.kind === "defuse" || b.kind === "explode")
          .map((b, i) => (
            <div
              key={i}
              className={`mk bomb ${b.kind}`}
              style={{ left: pct(b.tick) }}
              title={b.kind === "plant" ? m("bombPlanted") : b.kind === "defuse" ? m("bombDefused") : m("bombExploded")}
            >
              <TintIcon
                name={b.kind === "plant" ? "c4" : b.kind === "defuse" ? "defuser" : "planted_c4"}
                size={14}
                color={b.kind === "defuse" ? "var(--ct)" : "var(--red)"}
              />
            </div>
          ))}
        <div className="mk end" style={{ left: pct(r.endTick) }} title={m("roundEnd")} />
        {timelinePanels.map((Panel, i) => (
          <Panel key={i} pct={pct} />
        ))}
        <div className="cursor" ref={cursorRef} />
        {hover && (
          <div className="track-hover" style={{ left: hover.x }}>
            {fmt((hover.tick - t0) / info.tickrate)}
          </div>
        )}
      </div>

      <RoundStrip />
    </div>
  );
}

function RoundStrip() {
  const info = useViewer((s) => s.info)!;
  const round = useViewer((s) => s.round);
  const setRound = useViewer((s) => s.setRound);
  return (
    <div className="rounds">
      {info.rounds.map((r, i) => {
        const sideSwap = i > 0 && info.rounds[i - 1].ctTeam !== r.ctTeam;
        return (
          <span key={i} className="round-cell">
            {sideSwap && <span className="half" title={m("sideSwap")} />}
            <button
              className={`round ${r.winner === "CT" ? "ct" : "t"}${i === round ? " current" : ""}`}
              title={m("roundTitle", { n: r.num, team: r.winner === "CT" ? r.ctTeam : r.tTeam, ct: r.scoreCt, t: r.scoreT })}
              onClick={() => setRound(i)}
            >
              {r.num}
            </button>
          </span>
        );
      })}
    </div>
  );
}
