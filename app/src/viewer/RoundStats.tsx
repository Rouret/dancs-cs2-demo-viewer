import { useMemo, useState } from "react";
import { useViewer } from "../lib/store";
import { FLAG, MatchInfo } from "../lib/types";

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

  return (
    <div className="stats">
      <div className="stats-scope">
        <button className={scope === "round" ? "on" : ""} onClick={() => setScope("round")}>
          Round {info.rounds[round].num}
        </button>
        <button className={scope === "match" ? "on" : ""} onClick={() => setScope("match")}>
          Match (rounds 1–{info.rounds[round].num})
        </button>
      </div>
      <table className="stats-table">
        <thead>
          <tr>
            <th className="name">Joueur</th>
            <th title="Kills">K</th>
            <th title="Morts">D</th>
            <th title="Assists">A</th>
            <th title="Part de kills en headshot">%HS</th>
            <th title={scope === "round" ? "Dégâts infligés" : "Dégâts moyens par round (ADR)"}>
              {scope === "round" ? "Dégâts" : "ADR"}
            </th>
            <th title="Dégâts infligés avec les grenades (HE, molotov)">Util.</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((l) => (
            <tr
              key={l.slot}
              className={`${l.side}${selected === l.slot ? " selected" : ""}`}
              onClick={() => select(l.slot)}
            >
              <td className={`name ${l.side}`}>{info.players[l.slot].name}</td>
              <td>{l.kills}</td>
              <td>{l.deaths}</td>
              <td>{l.assists}</td>
              <td>{l.kills ? `${Math.round((l.hs / l.kills) * 100)}%` : "–"}</td>
              <td className="strong">{scope === "round" ? l.dmg : Math.round(l.dmg / rounds)}</td>
              <td>{scope === "round" ? l.utilDmg : Math.round(l.utilDmg / rounds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small stats-note">
        Compté jusqu'à l'instant affiché. {scope === "match" && "ADR et Util. : moyenne par round."}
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
