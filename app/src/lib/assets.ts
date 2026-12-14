// Fichiers de CS2 présents sur ce PC : images importées du jeu, maillages téléchargés à la demande.
import { create } from "zustand";
import * as backend from "./backend";

interface AssetsState extends backend.AssetsStatus {
  /** Avancement du téléchargement des maillages (0 à 1), null hors téléchargement. */
  progress: number | null;
  /** Erreur brute du téléchargement : afficher errorText(error). */
  error: string | null;
  download: () => Promise<void>;
}

// Dans un navigateur, les fichiers viennent de public/ : rien à installer.
export const useAssets = create<AssetsState>((set, get) => ({
  images: true,
  geometry: true,
  progress: null,
  error: null,
  download: async () => {
    if (get().progress !== null) return;
    set({ progress: 0, error: null });
    try {
      await backend.downloadGeometry();
      set({ geometry: true });
    } catch (e) {
      set({ error: String(e) });
    } finally {
      set({ progress: null });
    }
  },
}));

if (backend.IN_TAURI) {
  void backend.assetsStatus().then((s) => useAssets.setState(s));
  backend.onGeometryProgress((done) => {
    if (useAssets.getState().progress !== null) useAssets.setState({ progress: done });
  });
}
