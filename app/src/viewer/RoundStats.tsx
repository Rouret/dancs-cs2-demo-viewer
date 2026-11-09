import { useMemo, useState } from "react";
import { useViewer } from "../lib/store";
import { FLAG, MatchInfo } from "../lib/types";
import { share } from "./table";
import { m } from "../i18n/match";

export const UTILITY = new Set(["hegrenade", "inferno", "molotov", "incgrenade", "flashbang", "smokegrenade", "decoy"]);

export interface Line {
  slot: number;
  side: "ct" | "t" | "";
  kills: number;
  deaths: number;
  assists: number;
  hs: number;
  dmg: number;
  utilDmg: number;
}

/**
 * Stats de chaque joueur jusqu'à l'instant affiché : sur le round en cours ou sur le match
 * jusqu'à ce round (les événements à venir ne sont pas comptés, comme dans le kill feed).
 */
export function RoundStats() {
  const info = useViewer((s) => s.info)!;
  const round = useViewer((s) => s.round);
  const frames = useViewer((s) => s.frames);
  const select = useViewer((s) => s.select);
  const selected = useViewer((s) => s.selected);
  const [scope, setScope] = useState<"round" | "match">("round");
  // recalcul quand un kill ou un dégât passe (au plus ~4 fois par seconde)
  const step = useViewer((s) => Math.floor(s.tick / 16));
  const tick = useViewer.getState().tick;

  const lines = useMemo(
    () => computeStats(info, round, tick, scope),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [info, round, step, scope],
  );

  const sideOf = (slot: number): Line["side"] => {
    if (!frames) return "";
    const fl = frames.state(slot, frames.firstTick + 1).flags;
    return fl & FLAG.CT ? "ct" : fl & FLAG.T ? "t" : "";
  };
  for (const l of lines) l.side = sideOf(l.slot);
  const sorted = [...lines].sort(
    (a, b) => (a.side === b.side ? b.dmg - a.dmg : a.side === "ct" ? -1 : 1),
  );
  const rounds = scope === "round" ? 1 : round + 1;
  const per = (v: number) => (scope === "round" ? v : Math.round(v / rounds));
  const top = (f: (l: Line) => number) => Math.max(0, ...lines.map(f));
  const best = { k: top((l) => l.kills), dmg: top((l) => l.dmg), util: top((l) => l.utilDmg) };
  const num = (v: number, max: number) => (v === 0 ? "zero" : v === max ? "best" : "");
  const r = info.rounds[round];

  return (
    <div className="stats">
      <div className="seg fill">
        <button className={scope === "round" ? "on" : ""} onClick={() => setScope("round")}>
          {m("roundN", { n: info.rounds[round].num })}
        </button>
        <button className={scope === "match" ? "on" : ""} onClick={() => setScope("match")}>
          {m("matchUpTo", { n: info.rounds[round].num })}
        </button>
      </div>
      <table className="table compact">
        <thead>
          <tr>
            <th className="name">{m("player")}</th>
            <th title={m("kills")}>K</th>
            <th title={m("deaths")}>D</th>
            <th title={m("assists")}>A</th>
            <th title={m("hsTitle")}>%HS</th>
            <th title={scope === "round" ? m("dmgDealt") : m("adrLong")}>
              {scope === "round" ? m("damage") : "ADR"}
            </th>
            <th title={m("utilTitle")}>{m("util")}</th>
          </tr>
        </thead>
        <tbody>
          {(["ct", "t"] as const).map((side) => [
            <tr key={side} className="group">
              <td className={`name ${side}`} colSpan={7}>{side === "ct" ? r.ctTeam : r.tTeam}</td>
            </tr>,
            ...sorted
              .filter((l) => l.side === side)
              .map((l) => (
                <tr
                  key={l.slot}
                  className={`row-link ${l.side}${selected === l.slot ? " selected" : ""}`}
                  onClick={() => select(l.slot)}
                >
                  <td className="name">{info.players[l.slot].name}</td>
                  <td className={num(l.kills, best.k)}>{l.kills}</td>
                  <td className={l.deaths ? "" : "zero"}>{l.deaths}</td>
                  <td className={l.assists ? "" : "zero"}>{l.assists}</td>
                  <td className={l.kills ? "" : "zero"}>{l.kills ? `${Math.round((l.hs / l.kills) * 100)}%` : "–"}</td>
                  <td className={`bar ${num(l.dmg, best.dmg)}`} style={share(l.dmg, best.dmg)}>{per(l.dmg)}</td>
                  <td className={num(l.utilDmg, best.util)}>{per(l.utilDmg)}</td>
                </tr>
              )),
          ])}
        </tbody>
      </table>
      <p className="note">
        {m("countedUntilNow")} {scope === "match" && m("perRoundNote")}
      </p>
    </div>
  );
}

export function computeStats(info: MatchInfo, round: number, tick: number, scope: "round" | "match"): Line[] {
  const from = scope === "round" ? info.rounds[round].startTick : info.rounds[0].startTick;
  const lines: Line[] = info.players.map((_, slot) => ({
    slot, side: "", kills: 0, deaths: 0, assists: 0, hs: 0, dmg: 0, utilDmg: 0,
  }));
  const inRange = (t: number) => t >= from && t <= tick;
  for (const k of info.kills) {
    if (!inRange(k.tick)) continue;
    if (k.victim !== null) lines[k.victim].deaths++;
    if (k.attacker !== null && k.attacker !== k.victim) {
      lines[k.attacker].kills++;
      if (k.headshot) lines[k.attacker].hs++;
    }
    if (k.assister !== null) lines[k.assister].assists++;
  }
  for (const d of info.damages) {
    if (!inRange(d.tick) || d.attacker === null || d.attacker === d.victim || d.team) continue;
    lines[d.attacker].dmg += d.dmg;
    if (UTILITY.has(d.weapon)) lines[d.attacker].utilDmg += d.dmg;
  }
  return lines;
}
