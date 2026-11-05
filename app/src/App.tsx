import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { IN_TAURI, useViewer } from "./lib/store";
import { Viewer } from "./viewer/Viewer";
import "./App.css";

export default function App() {
  const status = useViewer((s) => s.status);
  const openDemo = useViewer((s) => s.openDemo);
  const [dragging, setDragging] = useState(false);

  // Glisser-déposer d'un .dem n'importe où dans la fenêtre
  useEffect(() => {
    if (!IN_TAURI) return;
    const un = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "over" || e.payload.type === "enter") setDragging(true);
      else if (e.payload.type === "leave") setDragging(false);
      else if (e.payload.type === "drop") {
        setDragging(false);
        const dem = e.payload.paths.find((p) => p.toLowerCase().endsWith(".dem"));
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

  const pick = async () => {
    if (!IN_TAURI) return void openDemo("dev-demo");
    const path = await open({ multiple: false, filters: [{ name: "Démo CS2", extensions: ["dem"] }] });
    if (typeof path === "string") void openDemo(path);
  };

  return (
    <div className="home">
      <div className="home-card">
        <h1>
          CS <span>Viewer</span>
        </h1>
        <p className="muted">Replay 2D et analyse de démos CS2, en local.</p>
        {status === "loading" ? (
          <div className="loading">
            <div className="spinner" />
            Analyse de la démo…
          </div>
        ) : (
          <>
            <button className="primary" onClick={pick}>
              Ouvrir une démo
            </button>
            <p className="muted small">ou glisse un fichier .dem dans la fenêtre</p>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
