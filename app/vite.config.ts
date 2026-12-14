import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { rmSync } from "node:fs";
const host = process.env.TAURI_DEV_HOST;

const outDir = (mode: string) => (mode === "web" ? "dist-web" : "dist");

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  // Version navigateur (--mode web) : servie par GitHub Pages sous le nom du dépôt.
  base: mode === "web" ? "/dancs-cs2-demo-viewer/" : "/",
  plugins: [
    react(),
    {
      // Vite copie tout public/ : la démo et les images de CS2 du mode navigateur ne partent jamais dans un build.
      name: "exclude-dev-files",
      apply: "build",
      // Vite émet le Worker et le moteur de la version navigateur même quand l'app Windows ne s'en sert pas.
      generateBundle: (_, bundle) => {
        if (mode !== "web") for (const f of Object.keys(bundle)) if (/(engine|web\.worker)-.*\.(wasm|js)$/.test(f)) delete bundle[f];
      },
      closeBundle: () => {
        for (const dir of ["dev-demo", "icons", "radars"]) rmSync(new URL(`./${outDir(mode)}/${dir}`, import.meta.url), { recursive: true, force: true });
      },
    },
  ],
  // Paquets npm réellement inclus, lus par scripts/licenses.mjs.
  build: { outDir: outDir(mode), license: { fileName: "licenses.json" } },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
