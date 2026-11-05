import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

// Outils internes de dev (npm run tauri:tools) : seul point d'entrée, retiré du build normal.
const devTools = import.meta.env.MODE === "devtools" ? import("./dev-tools") : Promise.resolve();

void devTools.then(() =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  ),
);
