import { useViewer } from "../lib/store";
import { current, engagementTick, useLabels } from "./labeling";

/** Marqueur d'engagement proposé et fenêtre de lecture lente (engagement − 10 s à + 5 s), en mode label. */
export function TimelineMarks({ pct }: { pct: (tick: number) => string }) {
  const info = useViewer((s) => s.info);
  useViewer((s) => s.round);
  const { active } = useLabels();
  useLabels((s) => s.auto);
  const eng = engagementTick();
  if (!active || !info || eng === null || current()?.item?.blind) return null;
  const tr = info.tickrate;
  const band = { position: "absolute", top: 0, bottom: 0, pointerEvents: "none" } as const;
  return (
    <>
      <div style={{ ...band, left: pct(eng - 10 * tr), width: `calc(${pct(eng + 5 * tr)} - ${pct(eng - 10 * tr)})`, background: "rgba(77,210,255,0.12)" }} />
      <div style={{ ...band, left: pct(eng), width: 2, background: "#4dd2ff" }} title="Engagement proposé" />
    </>
  );
}
