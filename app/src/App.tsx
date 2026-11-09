import { Fragment, useEffect, useState } from "react";
import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { errorText, IN_TAURI, ParseProgress, stageText, useViewer } from "./lib/store";
import { Viewer } from "./viewer/Viewer";
import { Library } from "./Library";
import { Scouting } from "./Scouting";
import { MapAnalysis } from "./MapAnalysis";
import type { ScoutDemo } from "./lib/scouting";
import { m as ms } from "./i18n/scouting";
import { Glyph } from "./viewer/Icon";
import { CHANGELOG } from "./changelog";
import { LANGS, Lang, locale, useLang } from "./lib/i18n";
import { m } from "./i18n/app";
import "./App.css";

export default function App() {
  const status = useViewer((s) => s.status);
  const openDemo = useViewer((s) => s.openDemo);
  const [dragging, setDragging] = useState(false);

  // Avancement du parsing envoyé par Rust
  useEffect(() => {
    if (!IN_TAURI) return;
    const un = listen<Omit<ParseProgress, "at">>("parse-progress", (e) =>
      useViewer.setState({ progress: { ...e.payload, at: performance.now() } }),
    );
    return () => {
      void un.then((f) => f());
    };
  }, []);

  // Glisser-déposer d'un .dem (ou .zip) n'importe où dans la fenêtre
  useEffect(() => {
    if (!IN_TAURI) return;
    const un = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "over" || e.payload.type === "enter") setDragging(true);
      else if (e.payload.type === "leave") setDragging(false);
      else if (e.payload.type === "drop") {
        setDragging(false);
        const dem = e.payload.paths.find((p) => /\.(dem|zip)$/i.test(p));
        if (dem) void openDemo(dem);
      }
    });
    return () => {
      void un.then((f) => f());
    };
  }, [openDemo]);

  // Les textes sont lus au rendu : changer de langue remonte l'interface (le choix se fait sur l'accueil).
  const lang = useLang((s) => s.lang);

  return (
    <Fragment key={lang}>
      {status === "ready" ? <Viewer /> : <Home />}
      {dragging && <div className="drop-overlay">{m("dropToOpen")}</div>}
    </Fragment>
  );
}

/**
 * Où on en est sur l'accueil : rapport de scouting et viewer de map ouverts. Gardé hors de Home,
 * qui disparaît le temps de revoir un round, pour retrouver le même écran au retour.
 */
const useNav = create<{
  scout: { team: string; paths: string[] } | null;
  analyse: { map: string; team: string; demos: ScoutDemo[] } | null;
}>(() => ({ scout: null, analyse: null }));
const setScout = (scout: { team: string; paths: string[] } | null) => useNav.setState({ scout });
const setAnalyse = (analyse: { map: string; team: string; demos: ScoutDemo[] } | null) => useNav.setState({ analyse });

function Home() {
  const status = useViewer((s) => s.status);
  const error = useViewer((s) => s.error);
  const openDemo = useViewer((s) => s.openDemo);
  const lang = useLang((s) => s.lang);
  const [lost, setLost] = useState<string | null>(null);
  const scout = useNav((s) => s.scout);
  const analyse = useNav((s) => s.analyse);

  // Viewer de map en plein écran ; le retour revient au rapport de la même équipe.
  if (analyse) return <MapAnalysis map={analyse.map} team={analyse.team} demos={analyse.demos} onBack={() => setAnalyse(null)} />;

  const pick = async () => {
    if (!IN_TAURI) return void openDemo("dev-demo");
    const path = await open({ multiple: false, filters: [{ name: m("dialogFilter"), extensions: ["dem", "zip"] }] });
    if (typeof path === "string") void openDemo(path);
  };

  const reopen = async (path: string) => {
    setLost(null);
    await openDemo(path);
    if (useViewer.getState().status === "error") setLost(fileName(path));
  };

  return (
    <div className="home">
      <aside className="home-side">
        {status !== "loading" && <Library onOpen={(p) => void reopen(p)} onScout={(team, paths) => setScout({ team, paths })} />}
        <button className="btn btn-icon home-changelog-btn" popoverTarget="home-changelog" title={m("whatsNew")} aria-label={m("whatsNew")}>
          <Glyph name="sparkle" />
        </button>
        <div id="home-changelog" className="home-changelog" popover="auto">
          <h2>{m("whatsNew")}</h2>
          {CHANGELOG.map((e) => (
            <section key={e.version}>
              <h3>
                {e.version} <span className="muted small">{e.date}</span>
              </h3>
              <ul>
                {e.items[lang].map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </aside>
      {scout && status !== "loading" ? (
        <main className="home-main home-scouting">
          <Scouting
            key={scout.team + scout.paths.join()}
            team={scout.team}
            paths={scout.paths}
            onClose={() => setScout(null)}
            onAnalyse={(map, team, paths, demos) => {
              setScout({ team, paths });
              setAnalyse({ map, team, demos });
            }}
          />
        </main>
      ) : (
      <>
      <LangSelect />
      <main className="home-main">
      <div className="home-card">
        <img src="/logo.svg" alt="" width="72" height="72" />
        <h1>DanCS</h1>
        <p className="home-lead">{m("lead")}</p>
        {status === "loading" ? (
          <LoadingBar />
        ) : (
          <>
            <button className="btn btn-solid btn-lg" onClick={pick}>
              {m("openDemo")}
            </button>
            <p className="home-hint">{m("dropHint")}</p>
            <button className="btn btn-line home-scout" onClick={() => setScout({ team: "", paths: [] })}>
              {ms("pickTitle")}
            </button>
          </>
        )}
        {lost ? (
          <p className="error">{m("reopenFailed", { file: lost })}</p>
        ) : (
          error && <p className="error">{errorText(error)}</p>
        )}
      </div>
      </main>
      </>
      )}
    </div>
  );
}

function LangSelect() {
  const lang = useLang((s) => s.lang);
  const setLang = useLang((s) => s.setLang);
  return (
    <select className="home-lang" value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label="Language">
      {LANGS.map((l) => (
        <option key={l.key} value={l.key}>
          {l.label}
        </option>
      ))}
    </select>
  );
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * Barre d'avancement de l'analyse. Rust envoie les étapes réelles ; entre deux étapes,
 * la barre avance en douceur vers la suivante (estimation d'après la taille du fichier),
 * sans jamais l'atteindre avant que l'étape soit vraiment finie.
 */
function LoadingBar() {
  const progress = useViewer((s) => s.progress);
  const [, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow(performance.now()), 50);
    return () => clearInterval(id);
  }, []);
  let pct = 0.01;
  if (progress) {
    const tau = Math.max(0.4, progress.sizeMb / 120); // secondes
    const t = (performance.now() - progress.at) / 1000;
    const gap = Math.max(0, progress.next - progress.done);
    pct = progress.done + gap * 0.95 * (1 - Math.exp(-t / tau));
  }
  return (
    <div className="loading">
      <div className="progress">
        <div className="progress-fill" style={{ width: `${Math.round(pct * 1000) / 10}%` }} />
      </div>
      <div className="progress-text">
        <span>{progress ? stageText(progress.stage) : m("opening")}</span>
        <span className="muted">{Math.floor(pct * 100)} %</span>
      </div>
      {progress && <span className="muted small mono">{m("mb", { n: Math.round(progress.sizeMb).toLocaleString(locale()) })}</span>}
    </div>
  );
}
