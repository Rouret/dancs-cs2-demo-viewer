import { Fragment, useEffect, useState } from "react";
import { create } from "zustand";
import { useAssets } from "./lib/assets";
import { importCs2, onFileDrop, onParseProgress, pickDemo, pickFolder, WEB } from "./lib/backend";
import { errorText, stageText, useViewer } from "./lib/store";
import { Viewer } from "./viewer/Viewer";
import { Library } from "./Library";
import { Scouting } from "./Scouting";
import { MapAnalysis } from "./MapAnalysis";
import { WebShell } from "./WebShell";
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
  useEffect(() => onParseProgress((p) => useViewer.setState({ progress: { ...p, at: performance.now() } })), []);

  // Glisser-déposer d'un .dem (ou .zip) n'importe où dans la fenêtre
  useEffect(
    () =>
      onFileDrop(setDragging, (paths) => {
        const dem = paths.find((p) => /\.(dem|zip)$/i.test(p));
        if (dem) void openDemo(dem);
      }),
    [openDemo],
  );

  // Les textes sont lus au rendu : changer de langue remonte l'interface (le choix se fait sur l'accueil).
  const lang = useLang((s) => s.lang);

  const screen = status === "ready" ? <Viewer /> : <Home />;
  return (
    <Fragment key={lang}>
      {WEB ? <WebShell>{screen}</WebShell> : screen}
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
  const images = useAssets((s) => s.images);
  const [lost, setLost] = useState<string | null>(null);
  const scout = useNav((s) => s.scout);
  const analyse = useNav((s) => s.analyse);

  // Viewer de map en plein écran ; le retour revient au rapport de la même équipe.
  if (analyse) return <MapAnalysis map={analyse.map} team={analyse.team} demos={analyse.demos} onBack={() => setAnalyse(null)} />;

  const pick = async () => {
    const path = await pickDemo(m("dialogFilter"));
    if (path) void openDemo(path);
  };

  const reopen = async (path: string) => {
    setLost(null);
    await openDemo(path);
    if (useViewer.getState().status === "error") setLost(fileName(path));
  };

  return (
    <div className={`home${WEB ? " home-web" : ""}`}>
      {!WEB && <aside className="home-side">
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
      </aside>}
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
        <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="" width="72" height="72" />
        <h1>DanCS</h1>
        <p className="home-lead">{m(WEB ? "webLead" : "lead")}</p>
        {status === "loading" ? (
          <>
            <LoadingBar />
            {WEB && <p className="home-hint">{m("webSlow")}</p>}
          </>
        ) : !images ? (
          <ImportCs2 />
        ) : (
          <>
            <button className="btn btn-solid btn-lg" onClick={pick}>
              {m("openDemo")}
            </button>
            <p className="home-hint">{m(WEB ? "webDropHint" : "dropHint")}</p>
            {!WEB && <button className="btn btn-line home-scout" onClick={() => setScout({ team: "", paths: [] })}>
              {ms("pickTitle")}
            </button>}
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

/** Premier lancement : radars et icônes viennent du CS2 de l'utilisateur, l'app ne les contient pas. */
function ImportCs2() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (folder?: string) => {
    setBusy(true);
    setError(null);
    try {
      await importCs2(folder);
      useAssets.setState({ images: true });
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  const choose = async () => {
    const folder = await pickFolder(m("cs2Folder"));
    if (folder) void run(folder);
  };
  return (
    <>
      <button className="btn btn-solid btn-lg" disabled={busy} onClick={() => void run()}>
        {m(busy ? "cs2Importing" : "cs2Import")}
      </button>
      <p className="home-hint">{m("cs2Why")}</p>
      {error && (
        <>
          <p className="error" role="alert">{errorText(error)}</p>
          <button className="btn btn-line home-scout" disabled={busy} onClick={() => void choose()}>
            {m("cs2Folder")}
          </button>
          <button className="btn btn-line home-scout" disabled={busy} onClick={() => useAssets.setState({ images: true })}>
            {m("cs2Skip")}
          </button>
        </>
      )}
    </>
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
    const tau = Math.max(0.4, progress.sizeMb / (WEB ? 40 : 120)); // secondes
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
