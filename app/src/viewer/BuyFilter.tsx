// Filtre par type d'achat : vue Match, rapport de scouting, viewer de map.
import { BUY_TYPES, BuyType } from "../lib/buy";
import { m } from "../i18n/match";

export function BuyFilter({ value, onChange, fill = false }: { value: "all" | BuyType; onChange: (b: "all" | BuyType) => void; fill?: boolean }) {
  return (
    <div className={`seg${fill ? " fill" : ""}`}>
      {(["all", ...BUY_TYPES] as const).map((b) => (
        <button key={b} className={value === b ? "on" : ""} onClick={() => onChange(b)} title={b === "all" ? undefined : m(`${b}Title`)}>
          {b === "all" ? m("allBuys") : m(b)}
        </button>
      ))}
    </div>
  );
}
