import { itemIcon } from "../lib/icons";
import { loadout } from "../lib/items";
import { Icon } from "./Icon";
import { useViewer } from "../lib/store";
import { FLAG, PlayerState, Round, Side } from "../lib/types";
import { locale } from "../lib/i18n";
import { m } from "../i18n/viewer";

/** Les deux équipes, CT en haut et T en bas, avec l'état de chaque joueur. */
export function TeamPanels() {
  const info = useViewer((s) => s.info)!;
  const frames = useViewer((s) => s.frames);
  const round = useViewer((s) => s.round);
  // ~8 rafraîchissements par seconde : largement assez pour lire, sans surcharger React.
  useViewer((s) => Math.floor(s.tick / 8));
  const tick = useViewer.getState().tick;
  const selected = useViewer((s) => s.selected);
  const select = useViewer((s) => s.select);
  if (!frames) return null;
  const r = info.rounds[round];

  const states = info.players.map((_, i) => frames.state(i, tick));
  const sideOf = (side: Side) =>
    states
      .map((st, i) => ({ st, i }))
      .filter(({ st }) => st.side === side)
      .sort((a, b) => info.players[a.i].name.localeCompare(info.players[b.i].name));

  return (
    <div className="teams">
      {(["CT", "T"] as Side[]).map((side) => {
        const list = sideOf(side);
        const alive = list.filter((p) => p.st.alive).length;
        const money = list.reduce((m, p) => m + p.st.money, 0);
        return (
          <section key={side} className={`team team-${side.toLowerCase()}`}>
            <header className="team-head">
              <div className="team-id">
                <span className="team-name">{side === "CT" ? r.ctTeam : r.tTeam}</span>
                <span className="team-meta">
                  <span className={`tag ${side.toLowerCase()}`}>{side}</span>
                  <span>{m("alive", { alive, total: list.length })}</span>
                  <span className={moneyClass(money / list.length)}>${money.toLocaleString(locale())}</span>
                </span>
              </div>
              <span className="team-score">{side === "CT" ? scoreBefore(info.rounds, round, "ct") : scoreBefore(info.rounds, round, "t")}</span>
            </header>
            {list.map(({ st, i }) => (
              <PlayerRow
                key={i}
                name={info.players[i].name}
                st={st}
                selected={selected === i}
                onClick={() => select(i)}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** Échelle de l'argent : vert quand on peut acheter, gris quand on est à sec (jamais rouge). */
const moneyClass = (money: number) => (money >= 5000 ? "money-high" : money >= 2000 ? "money-mid" : "money-low");

/** Score de chaque équipe AVANT le round affiché. */
function scoreBefore(rounds: Round[], round: number, side: "ct" | "t") {
  const r = rounds[round];
  const team = side === "ct" ? r.ctTeam : r.tTeam;
  let wins = 0;
  for (let i = 0; i < round; i++) {
    const p = rounds[i];
    if ((p.winner === "CT" ? p.ctTeam : p.tTeam) === team) wins++;
  }
  return wins;
}

function PlayerRow({
  name,
  st,
  selected,
  onClick,
}: {
  name: string;
  st: PlayerState;
  selected: boolean;
  onClick: () => void;
}) {
  const lo = loadout(st.inventory);
  const dead = !st.alive;
  const hpClass = st.hp > 60 ? "hp-high" : st.hp > 25 ? "hp-mid" : "hp-low";
  const holding = st.weapon;
  return (
    <button className={`player${dead ? " dead" : ""}${selected ? " selected" : ""}`} onClick={onClick}>
      <div className="player-top">
        <span className={`hp-num ${dead ? "" : hpClass}`}>{dead ? "0" : st.hp}</span>
        <span className="player-name">{name}</span>
        <span className={`player-money ${moneyClass(st.money)}`}>${st.money.toLocaleString(locale())}</span>
      </div>
      <div className="hp-bar">
        <div className={`hp-fill ${hpClass}`} style={{ width: `${dead ? 0 : st.hp}%` }} />
      </div>
      {!dead && (
        <div className="player-gear">
          <GearIcon item={lo.primary} held={holding} size={17} />
          <GearIcon item={lo.secondary} held={holding} size={14} />
          {holding === lo.knife && <GearIcon item={lo.knife} held={holding} size={12} />}
          {lo.zeus && <GearIcon item="Zeus x27" held={holding} size={13} />}
          <span className="gear-icons">
            {lo.grenades.map((g, k) => (
              <GearIcon key={k} item={g.name} held={holding} size={15} />
            ))}
            {st.armor > 0 && (
              <Icon
                name={st.flags & FLAG.HELMET ? "armor_helmet" : "armor"}
                size={14}
                className="gear-static"
                title={st.flags & FLAG.HELMET ? m("kevlarHelmet", { armor: st.armor }) : m("kevlar", { armor: st.armor })}
              />
            )}
            {st.flags & FLAG.DEFUSER ? (
              <Icon name="defuser" size={14} className="gear-kit" title={m("defuseKit")} />
            ) : null}
            {lo.bomb && <Icon name="c4" size={15} className="gear-c4" title={m("carriesBomb")} />}
          </span>
        </div>
      )}
    </button>
  );
}


/** Icône d'un objet de l'inventaire, mise en avant s'il est en main. */
function GearIcon({ item, held, size }: { item: string | null; held: string; size: number }) {
  if (!item) return null;
  return <Icon name={itemIcon(item)} size={size} title={item} className={item === held ? "gear held" : "gear"} />;
}
