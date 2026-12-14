import { type ReactNode, useEffect, useRef } from "react";
import { m } from "./i18n/app";

const RELEASES = "https://github.com/Rouret/dancs-cs2-demo-viewer/releases/latest";
const SEEN_KEY = "dancs.webSeen";

function seen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false; // stockage indisponible : le message revient à chaque visite
  }
}

const Download = ({ small = false }: { small?: boolean }) => (
  <a className={`btn btn-solid${small ? " btn-sm" : ""}`} href={RELEASES} target="_blank" rel="noreferrer">
    {m("webDownload")}
  </a>
);

/** Cadre de la version navigateur : bandeau de téléchargement, et message d'accueil à la première visite. */
export function WebShell({ children }: { children: ReactNode }) {
  const welcome = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!seen() && !welcome.current!.open) welcome.current!.showModal();
  }, []);
  const remember = () => {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // voir seen()
    }
  };
  return (
    <div className="web">
      <div className="web-banner">
        {m("webBanner")}
        <Download small />
      </div>
      {children}
      <dialog ref={welcome} className="confirm-dialog web-dialog" aria-labelledby="web-title" onClose={remember}>
        <h2 id="web-title">{m("webTitle")}</h2>
        <p>{m("webBody")}</p>
        <p>{m("webApp")}</p>
        <div className="confirm-actions">
          <button className="btn btn-line" onClick={() => welcome.current?.close()}>
            {m("webContinue")}
          </button>
          <Download />
        </div>
      </dialog>
    </div>
  );
}
