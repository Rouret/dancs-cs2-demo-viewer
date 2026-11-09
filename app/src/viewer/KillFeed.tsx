import { useEffect, useMemo, useRef, useState } from "react";
import { REASONS, sinceFreeze } from "../lib/clock";
import { killIcon } from "../lib/icons";
import { killWeapon } from "../lib/items";
import { Glyph, Icon } from "./Icon";
import { useViewer } from "../lib/store";
import { FLAG, flashLevel, flashLevelLabel, Kill } from "../lib/types";
import { m } from "../i18n/viewer";

const UTIL_DMG = new Set(["hegrenade", "inferno", "molotov", "incgrenade"]);
const MERGE_S = 8; // s : les dégâts d'une même molotov / HE sur une victime forment une seule ligne
const DETAIL_KEY = "cs-viewer.killfeed-detail";

/** Ligne du kill feed : un kill, ou en mode détail des dégâts d'utilitaire / un flash. */
type FeedItem =
  | { type: "kill"; tick: number; k: Kill }
  | { type: "util"; tick: number; attacker: number | null; victim: number; weapon: string; dmg: number; team: boolean }
  | { type: "flash"; tick: number; attacker: number; victim: number; dur: number };

/** Kill feed du round : les kills apparaissent au fil de la lecture, un clic y saute. */
export function KillFeed() {
  const info = useViewer((s) => s.info)!;
  const round = useViewer((s) => s.round);
  const frames = useViewer((s) => s.frames);
  const seek = useViewer((s) => s.seek);
  const setPlaying = useViewer((s) => s.setPlaying);
  const [detail, setDetail] = useState(() => {
    try {
      return localStorage.getItem(DETAIL_KEY) === "1";
    } catch {
      return false;
    }
  });
  const r = info.rounds[round];

  // pas de dégâts d'utilitaire ni de flash dans le round : le bouton ne sert à rien
  const hasUtil = useMemo(() => {
    const inRound = (t: number) => t >= r.startTick && t <= r.officialEndTick;
    if (info.damages.some((d) => UTIL_DMG.has(d.weapon) && d.victim !== null && inRound(d.tick))) return true;
    const b = info.blinds ?? [];
    for (let i = 0; i < b.length; i += 4) if (inRound(b[i]) && b[i + 2] >= 0) return true;
    return false;
  }, [info, r]);
  const on = detail && hasUtil;

  const items = useMemo(() => {
    const out: FeedItem[] = info.kills.filter((k) => k.round === round).map((k) => ({ type: "kill", tick: k.tick, k }));
    if (!on) return out;
    const inRound = (t: number) => t >= r.startTick && t <= r.officialEndTick;
    const open = new Map<string, Extract<FeedItem, { type: "util" }>>();
    for (const d of info.damages) {
      if (!UTIL_DMG.has(d.weapon) || d.victim === null || !inRound(d.tick)) continue;
      const key = `${d.attacker}:${d.victim}:${d.weapon === "hegrenade" ? "he" : "fire"}`;
      const cur = open.get(key);
      if (cur && d.tick - cur.tick <= MERGE_S * info.tickrate) {
        cur.dmg += d.dmg;
        continue;
      }
      const it = { type: "util" as const, tick: d.tick, attacker: d.attacker, victim: d.victim, weapon: d.weapon, dmg: d.dmg, team: d.team };
      open.set(key, it);
      out.push(it);
    }
    const b = info.blinds ?? [];
    for (let i = 0; i < b.length; i += 4) {
      if (!inRound(b[i]) || b[i + 2] < 0) continue;
      out.push({ type: "flash", tick: b[i], attacker: b[i + 2], victim: b[i + 1], dur: b[i + 3] });
    }
    return out.sort((x, y) => x.tick - y.tick);
  }, [info, round, r, on]);

  // ne re-rend que quand une nouvelle ligne passe
  const shown = useViewer((s) => items.filter((it) => it.tick <= s.tick).length);
  const endShown = useViewer((s) => s.tick >= r.endTick);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [shown]);

  const toggle = () =>
    setDetail((d) => {
      try {
        localStorage.setItem(DETAIL_KEY, d ? "0" : "1");
      } catch {
        /* stockage indisponible : l'option reste valable pour la session */
      }
      return !d;
    });

  const sideOf = (slot: number | null, tick: number) => {
    if (slot === null || !frames) return "";
    const fl = frames.state(slot, tick).flags;
    return fl & FLAG.CT ? "ct" : fl & FLAG.T ? "t" : "";
  };
  const name = (slot: number | null) => (slot === null ? "Monde" : info.players[slot].name);
  const replay = (tick: number) => {
    seek(tick - 3 * info.tickrate);
    setPlaying(true);
  };

  return (
    <div className="killfeed">
      <div className="kf-head">
        <h3>{m("roundN", { n: r.num })}</h3>
        {hasUtil && (
          <button
            className={`btn btn-sm btn-line kf-toggle${detail ? " on" : ""}`}
            onClick={toggle}
            aria-pressed={detail}
            title={m("utilDetailTitle")}
          >
            <span className="kf-box" aria-hidden="true">{detail && <Glyph name="check" size={10} />}</span>
            {m("utilDetail")}
          </button>
        )}
      </div>
      <div className="kf-list" ref={listRef}>
        {items.slice(0, shown).map((it, i) => {
          if (it.type === "util") {
            const fire = it.weapon !== "hegrenade";
            return (
              <button key={i} className={`kf-row kf-minor${it.team ? " kf-team" : ""}`} title={m("replayMoment")} onClick={() => replay(it.tick)}>
                <span className="kf-time">{sinceFreeze(info, r, it.tick)}</span>
                <span className="kf-main">
                  <span className={`kf-name ${sideOf(it.attacker, it.tick)}`}>{name(it.attacker)}</span>
                  <span className="kf-weapon">
                    <Icon name={fire ? "inferno" : "hegrenade"} size={14} title={fire ? m("molotov") : m("he")} />
                  </span>
                  <span className={`kf-name ${sideOf(it.victim, it.tick)}`}>{name(it.victim)}</span>
                  <span className="kf-dmg">
                    −{it.dmg} HP{it.team ? m("teammate") : it.attacker === it.victim ? m("self") : ""}
                  </span>
                </span>
              </button>
            );
          }
          if (it.type === "flash") {
            const lvl = flashLevel(it.dur);
            const mate = sideOf(it.attacker, it.tick) === sideOf(it.victim, it.tick) && it.attacker !== it.victim;
            return (
              <button key={i} className={`kf-row kf-minor${mate ? " kf-team" : ""}`} title={m("replayMoment")} onClick={() => replay(it.tick)}>
                <span className="kf-time">{sinceFreeze(info, r, it.tick)}</span>
                <span className="kf-main">
                  <span className={`kf-name ${sideOf(it.attacker, it.tick)}`}>{name(it.attacker)}</span>
                  <span className="kf-weapon">
                    <Icon name="flashbang" size={14} title={m("flash")} />
                  </span>
                  <span className={`kf-name ${sideOf(it.victim, it.tick)}`}>{name(it.victim)}</span>
                  <span className={`kf-dmg kf-flash-${lvl}`}>
                    {flashLevelLabel(lvl)} {it.dur.toFixed(1)} s{mate ? m("teammate") : ""}
                  </span>
                </span>
              </button>
            );
          }
          const k = it.k;
          const suicide = k.attacker === null || k.attacker === k.victim;
          return (
            <button key={i} className="kf-row" title={m("replayKill")} onClick={() => replay(k.tick)}>
              <span className="kf-time">{sinceFreeze(info, r, k.tick)}</span>
              <span className="kf-main">
                {!suicide && <span className={`kf-name ${sideOf(k.attacker, k.tick)}`}>{name(k.attacker)}</span>}
                {k.assister !== null && (
                  <span className={`kf-assist ${sideOf(k.assister, k.tick)}`}>
                    +{k.flashAssist && <Icon name="flashbang_assist" size={11} title={m("flashAssist")} />}
                    {name(k.assister)}
                  </span>
                )}
                <span className="kf-weapon" title={killWeapon(k.weapon)}>
                  {k.attackerBlind && <Icon name="blind_kill" folder="deathnotice" size={14} title={m("blindKill")} />}
                  <Icon name={killIcon(k.weapon)} size={15} title={killWeapon(k.weapon)} />
                  {k.noscope && <Icon name="noscope" folder="deathnotice" size={14} title={m("noscope")} />}
                  {k.throughSmoke && <Icon name="smoke_kill" folder="deathnotice" size={14} title={m("throughSmoke")} />}
                  {k.wallbang && <Icon name="penetrate" folder="deathnotice" size={14} title={m("wallbang")} />}
                  {k.headshot && <Icon name="icon_headshot" folder="deathnotice" size={14} title={m("headshot")} />}
                </span>
                <span className={`kf-name ${sideOf(k.victim, k.tick - 2)}`}>{name(k.victim)}</span>
              </span>
            </button>
          );
        })}
        {shown === 0 && <div className="empty">{detail ? m("nothingYet") : m("noKillYet")}</div>}
        {endShown && (
          <div className={`kf-end ${r.winner === "CT" ? "ct" : "t"}`}>
            {m("winsRound", { team: r.winner === "CT" ? r.ctTeam : r.tTeam })}
            <span className="muted"> {REASONS[r.reason] ?? r.reason}</span>
          </div>
        )}
      </div>
    </div>
  );
}
