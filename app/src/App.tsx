import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { IN_TAURI, ParseProgress, useViewer } from "./lib/store";
import { Viewer } from "./viewer/Viewer";
import { CHANGELOG } from "./changelog";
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

  return (
    <>
      {status === "ready" ? <Viewer /> : <Home />}
      {dragging && <div className="drop-overlay">Lâche la démo pour l'ouvrir</div>}
    </>
  );
}

function Home() {
  const status = useViewer((s) => s.status);
  const error = useViewer((s) => s.error);
  const openDemo = useViewer((s) => s.openDemo);
  const recents = useViewer((s) => s.recents);
  const forgetRecent = useViewer((s) => s.forgetRecent);
  const [lost, setLost] = useState<string | null>(null);

  const pick = async () => {
    if (!IN_TAURI) return void openDemo("dev-demo");
    const path = await open({ multiple: false, filters: [{ name: "Démo CS2", extensions: ["dem", "zip"] }] });
    if (typeof path === "string") void openDemo(path);
  };

  const reopen = async (path: string) => {
    setLost(null);
    await openDemo(path);
    if (useViewer.getState().status === "error") {
      forgetRecent(path);
      setLost(fileName(path));
    }
  };

  return (
    <div className="home">
      <div className="home-card">
        <img src="/logo.svg" alt="" width="72" height="72" />
        <h1>DanCS</h1>
        <p className="home-lead">Replay 2D et 3D et analyse de démos CS2, en local.</p>
        {status === "loading" ? (
          <LoadingBar />
        ) : (
          <>
            <button className="btn btn-solid btn-lg" onClick={pick}>
              Ouvrir une démo
            </button>
            <p className="home-hint">ou glisse un fichier .dem ou .zip dans la fenêtre</p>
          </>
        )}
        {lost ? (
          <p className="error">
            Impossible de rouvrir {lost} – le fichier a peut-être été déplacé ou supprimé. Il a été retiré des récents.
          </p>
        ) : (
          error && <p className="error">{error}</p>
        )}
        {status !== "loading" && recents.length > 0 && (
          <section className="home-recents" aria-label="Démos récentes">
            <h2>Récemment ouvertes</h2>
            <ul>
              {recents.map((p) => (
                <li key={p}>
                  <button className="btn home-recent" onClick={() => void reopen(p)} title={p}>
                    <span className="home-recent-name">{fileName(p)}</span>
                    <span className="home-recent-dir muted small mono">{p}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {status !== "loading" && (
          <details className="home-changelog">
            <summary>Nouveautés</summary>
            {CHANGELOG.map((e) => (
              <section key={e.version}>
                <h3>
                  {e.version} <span className="muted small">– {e.date}</span>
                </h3>
                <ul>
                  {e.items.map((it) => (
                    <li key={it}>{it}</li>
                  ))}
                </ul>
              </section>
            ))}
          </details>
        )}
      </div>
    </div>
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
        <span>{progress?.stage ?? "Ouverture de la démo…"}</span>
        <span className="muted">{Math.floor(pct * 100)} %</span>
      </div>
      {progress && <span className="muted small mono">{Math.round(progress.sizeMb)} Mo</span>}
    </div>
  );
}
