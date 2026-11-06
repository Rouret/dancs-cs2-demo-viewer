import { useEffect } from "react";
import { useViewer } from "../lib/store";
import { current, Draft, JUDGED, syncDraft, useLabels } from "./labeling";
import { show } from "./ProposalPanel";

const TEMPOS = ["rush", "fast", "default", "slow"];
const dot = (c: number) => (c >= 0.85 ? "var(--green)" : c >= 0.6 ? "#f2a93b" : "var(--red)");
// touches clavier, affichées en petit à côté du nom de la dimension
const KEYS: Record<string, string> = {
  tempo: "touches 1–4",
  executeType: "touche E",
  split: "touche S",
  fake: "touches A, B, H",
  lurk: "touche L",
  rotate: "touche R",
};

/** Valeurs possibles de chaque dimension, en infobulle (repères du guide, docs/strat-labelling.md §2). */
const TIPS: Record<string, string> = {
  tempo: [
    "Instant de l'engagement T :",
    "1 rush : avant 25 s, au moins 4 T groupés dès la sortie du spawn",
    "2 fast : 25 à 45 s",
    "3 default : 45 à 80 s, les T se dispersent pour contrôler avant d'engager",
    "4 slow : après 80 s",
    "Pas d'engagement : la phase où le round a basculé",
  ].join("\n"),
  executeType: [
    "E fait défiler :",
    "fullExec : exec préparée, smokes posées avant d'entrer pour couper le site, flashes (peut suivre du contrôle de map, peut être un split)",
    "contact : entrée face à une défense en place, sans smokes posées avant ; flashes, molly ou HE lancées en arrivant",
    "mapTake : site gagné par le contrôle de map, il reste au plus 1 CT à l'entrée ; un kill ou un utilitaire léger possible, pas une exec",
    "none : pas d'engagement",
  ].join("\n"),
  split: [
    "oui / non (S)",
    "oui : au moins 2 accès différents, au moins 2 T chacun, entrées à moins de 8 s d'écart",
    "Indépendant de executeType : un fullExec ou un contact peut être un split",
  ].join("\n"),
  fake: [
    "– : pas de fake",
    "A / B : dans les 30 s avant l'engagement sur l'autre site, au moins 2 utilitaires T ou 2 T au contact sur ce site",
    "H : utilitaire lourd (au moins 3 utilitaires sur le site du fake)",
    "Au-delà de 30 s, ce n'est pas un fake mais du contrôle de map",
  ].join("\n"),
  lurk: "oui / non (L)\noui : un T seul, loin du site final (pas sur son accès), pendant au moins 15 s avant l'engagement",
  rotate: "oui / non (R)\noui : après 40 s, au moins 3 T passent des abords d'un site aux abords de l'autre",
  engagement: "Instant (s depuis la fin du freeze) et site du premier engagement : au moins 2 T et la majorité des T vivants autour d'un site, dont 1 sur le site, ou le plant",
  finalSite: "A / B / – : site du plant, sinon site de l'engagement, sinon rien",
  mapControl: "Zones de mid (Mid, Top-Mid, Under, Window) où au moins 1 T est resté 5 s cumulées avant engagement − 5 s",
  buy: "Achat T : pistol / eco / force / full (valeur d'équipement 4 à 6 s après le freeze)",
  roundAltered: [
    "– : rien",
    "earlyPickT : un T tue un CT avant 20 s",
    "earlyPickCT : un CT tue un T avant 20 s",
    "ctPush : kill impliquant un CT avancé (T, Top-Mid, Ramp, Palace, B-Apps) avant l'engagement",
    "manAdvantage : écart d'au moins 2 joueurs avant l'engagement",
    "Plusieurs causes : la première dans le temps",
  ].join("\n"),
};

/** Mode label (F2) : file du lot, brouillon pré-rempli par les règles, raccourcis du §3. */
export function LabelPanel() {
  const info = useViewer((s) => s.info);
  const round = useViewer((s) => s.round);
  const st = useLabels();

  useEffect(() => {
    if (st.active && !st.batchId) void st.loadQueue();
  }, [st.active]);
  useEffect(syncDraft, [info, round, st.auto, st.queue]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      const s = useLabels.getState();
      if (e.key === "F2") {
        e.preventDefault();
        return useLabels.setState({ active: !s.active });
      }
      if (!s.active || !s.draft) return;
      const d = s.draft;
      const digit = /^(Digit|Numpad)([1-4])$/.exec(e.code);
      const k = e.key.toLowerCase();
      const flip = (patch: Partial<Draft>) => {
        e.preventDefault();
        s.edit(patch);
      };
      if (digit) flip({ tempo: TEMPOS[Number(digit[2]) - 1] });
      else if (e.key === "Enter") {
        e.preventDefault();
        void s.validate();
      } else if (e.key === "Backspace") {
        e.preventDefault();
        void s.go(Math.max(0, s.cursor - 1));
      } else if (k === "a" || k === "b") {
        const site = k.toUpperCase() as "A" | "B";
        flip({ fake: d.fake?.site === site ? null : { site, utilityHeavy: false } });
      } else if (k === "h" && d.fake) flip({ fake: { ...d.fake, utilityHeavy: !d.fake.utilityHeavy } });
      else if (k === "e" && s.auto) {
        const v = s.auto.executeTypes;
        flip({ executeType: v[(v.indexOf(d.executeType ?? "") + 1) % v.length] });
      } else if (k === "s") flip({ split: !d.split });
      else if (k === "l") flip({ lurk: !d.lurk });
      else if (k === "r") flip({ rotate: !d.rotate });
      else if (k === "u") flip({ unsure: !d.unsure });
      else if (k === "k") flip({ skip: !d.skip });
      else if (e.key === "!") flip({ ruleFlag: d.ruleFlag ? null : [] });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!st.active) return null;
  const c = current();
  const d = st.draft;
  const blind = c?.item?.blind ?? false;
  const done = st.queue.filter((q) => q.done).length;
  // focus visuel : la proposition jugée la moins sûre
  const focus = !blind && c ? [...JUDGED].sort((a, b) => (c.auto[a]?.conf ?? 1) - (c.auto[b]?.conf ?? 1))[0] : null;
  // Modification à la souris, en plus des raccourcis. Le menu perd le focus après le choix pour
  // que les raccourcis clavier remarchent tout de suite.
  const pick = (patch: Partial<Draft>) => (e: React.SyntheticEvent<HTMLElement>) => {
    st.edit(patch);
    e.currentTarget.blur();
  };
  const select = (value: string, options: string[], onPick: (v: string) => Partial<Draft>) => (
    <select className="dt-pick" value={value} onChange={(e) => pick(onPick(e.target.value))(e)}>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
  const FAKES = ["–", "A", "B", "A lourd", "B lourd"];
  const editor = (dim: (typeof JUDGED)[number]) => {
    if (!d) return null;
    if (dim === "tempo") return select(d.tempo ?? "", ["", ...TEMPOS], (v) => ({ tempo: v || null }));
    if (dim === "executeType")
      return select(d.executeType ?? "", ["", ...(st.auto?.executeTypes ?? [])], (v) => ({ executeType: v || null }));
    if (dim === "fake") {
      const cur = d.fake ? `${d.fake.site}${d.fake.utilityHeavy ? " lourd" : ""}` : "–";
      return select(cur, FAKES, (v) =>
        v === "–" ? { fake: null } : { fake: { site: v[0] as "A" | "B", utilityHeavy: v.endsWith("lourd") } },
      );
    }
    return (
      <button className="dt-pick" onClick={pick({ [dim]: !d[dim] })}>
        {show(d[dim])}
      </button>
    );
  };
  const toggleFlag = (dim: string) => {
    const f = d?.ruleFlag ?? [];
    st.edit({ ruleFlag: f.includes(dim) ? f.filter((x) => x !== dim) : [...f, dim] });
  };

  return (
    <div className="dt-props dt-label">
      <div className="dt-row">
        <button onClick={() => void st.go(Math.max(0, st.cursor - 1))} title="Round précédent du lot (Retour arrière)">
          ◀
        </button>
        <span className="dt-grow">
          Lot {st.batchId ?? "–"} : {done}/{st.queue.length}
          {c?.item ? ` – round ${c.round.num}` : c ? " – hors lot" : ""}
          {blind && <b className="dt-blind"> aveugle</b>}
        </span>
        <button onClick={() => void st.go(Math.min(st.queue.length - 1, st.cursor + 1))} title="Round suivant du lot">
          ▶
        </button>
      </div>
      <div className="dt-row">
        <button className={st.smart ? "on" : ""} onClick={() => useLabels.setState({ smart: !st.smart })}>
          Lecture auto
        </button>
        <button className={st.summary ? "on" : ""} onClick={() => useLabels.setState({ summary: !st.summary })}>
          Résumé
        </button>
        <button onClick={() => void st.go(Math.max(0, st.queue.findIndex((q) => !q.done)))}>À faire</button>
      </div>

      {!c && <p className="dt-muted">{st.autoError ?? "Ouvre un round du lot (▶) pour commencer."}</p>}
      {c && d && (
        <>
          {d.skip ? (
            <p className="dt-blind">Round ignoré (K pour annuler)</p>
          ) : (
            JUDGED.map((dim) => (
              <div key={dim} className={`dt-prop${focus === dim ? " focus" : ""}`} title={TIPS[dim]}>
                <span>
                  {dim} <small className="dt-muted">{KEYS[dim]}</small>
                </span>
                <span>
                  {editor(dim)}
                  {!blind && c.auto[dim] && (
                    <i style={{ background: dot(c.auto[dim].conf) }} title={`proposé : ${show(c.auto[dim].value)} (${c.auto[dim].conf})`} />
                  )}
                </span>
              </div>
            ))
          )}
          <p className="dt-muted">
            {d.unsure ? "⚠ pas sûr (U)" : "sûr (U)"} – ignorer (K) – règle fausse (!)
            {c.human ? " – déjà labellisé" : ""}
          </p>
          {st.auto!.computed.map((dim) => (
            <div
              key={dim}
              className={`dt-prop muted${d.ruleFlag?.includes(dim) ? " flagged" : ""}`}
              onClick={() => toggleFlag(dim)}
              title={`${TIPS[dim] ?? dim}

Clic : signaler cette règle comme fausse sur ce round`}
            >
              <span>{dim}</span>
              <span>{blind && dim === "engagement" ? "masqué" : show(c.auto[dim]?.value)}</span>
            </div>
          ))}
          {d.ruleFlag && <p className="dt-blind">⚑ règle fausse : {d.ruleFlag.join(", ") || "clique la dimension"}</p>}
          <button onClick={() => void st.validate()}>Valider (Entrée)</button>
        </>
      )}
      {st.status && <p className="dt-muted">{st.status}</p>}
    </div>
  );
}
