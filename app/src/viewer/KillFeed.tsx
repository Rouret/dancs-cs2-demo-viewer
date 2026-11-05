import { useEffect, useRef } from "react";
import { REASONS, sinceFreeze } from "../lib/clock";
import { killWeapon } from "../lib/items";
import { useViewer } from "../lib/store";
import { FLAG } from "../lib/types";

/** Kill feed du round : les kills apparaissent au fil de la lecture, un clic y saute. */
export function KillFeed() {
  const info = useViewer((s) => s.info)!;
  const round = useViewer((s) => s.round);
  const frames = useViewer((s) => s.frames);
  const seek = useViewer((s) => s.seek);
  const setPlaying = useViewer((s) => s.setPlaying);
  const r = info.rounds[round];
  const kills = info.kills.filter((k) => k.round === round);
  // ne re-rend que quand un nouveau kill passe
  const shown = useViewer((s) => kills.filter((k) => k.tick <= s.tick).length);
  const endShown = useViewer((s) => s.tick >= r.endTick);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [shown]);

  const sideOf = (slot: number | null, tick: number) => {
    if (slot === null || !frames) return "";
    const fl = frames.state(slot, tick).flags;
    return fl & FLAG.CT ? "ct" : fl & FLAG.T ? "t" : "";
  };
  const name = (slot: number | null) => (slot === null ? "Monde" : info.players[slot].name);

  return (
    <div className="killfeed">
      <h3>
        Kills <span className="muted">round {r.num}</span>
      </h3>
      <div className="kf-list" ref={listRef}>
        {kills.slice(0, shown).map((k, i) => {
          const suicide = k.attacker === null || k.attacker === k.victim;
          return (
            <button
              key={i}
              className="kf-row"
              title="Revoir ce kill"
              onClick={() => {
                seek(k.tick - 3 * info.tickrate);
                setPlaying(true);
              }}
            >
              <span className="kf-time">{sinceFreeze(info, r, k.tick)}</span>
              <span className="kf-main">
                {!suicide && <span className={`kf-name ${sideOf(k.attacker, k.tick)}`}>{name(k.attacker)}</span>}
                {k.assister !== null && (
                  <span className={`kf-assist ${sideOf(k.assister, k.tick)}`}>
                    {k.flashAssist ? "+ flash " : "+ "}
                    {name(k.assister)}
                  </span>
                )}
                <span className="kf-weapon">
                  {killWeapon(k.weapon)}
                  {k.headshot && <i className="tag hs">HS</i>}
                  {k.wallbang && <i className="tag">WB</i>}
                  {k.throughSmoke && <i className="tag">SMOKE</i>}
                  {k.noscope && <i className="tag">NS</i>}
                  {k.attackerBlind && <i className="tag">AVEUGLÉ</i>}
                </span>
                <span className={`kf-name ${sideOf(k.victim, k.tick - 2)}`}>{name(k.victim)}</span>
              </span>
            </button>
          );
        })}
        {shown === 0 && <div className="kf-empty">Aucun kill pour l'instant.</div>}
        {endShown && (
          <div className={`kf-end ${r.winner === "CT" ? "ct" : "t"}`}>
            {r.winner === "CT" ? r.ctTeam : r.tTeam} gagne le round
            <span className="muted"> {REASONS[r.reason] ?? r.reason}</span>
          </div>
        )}
      </div>
    </div>
  );
}
