import { useEffect, useMemo, useRef, useState } from "react";
import { radarUrl, WEB } from "../lib/backend";
import { calibration, RADAR_SIZE, toRadar } from "../lib/maps";
import { useAssets } from "../lib/assets";
import { itemIcon, NADE_ICONS, preloadIcons } from "../lib/icons";
import { errorText, loadVision, useViewer } from "../lib/store";
import { RoundVision } from "../lib/vision";
import { Camera, Layers, prepareScene } from "./render";
import { draw, Hit, hitTest } from "./elements";
import { MapOverlay, mapOverlays, mapPanels, MapPointer } from "./extensions";
import { MapView3D } from "./MapView3D";
import { Glyph, TintIcon } from "./Icon";
import { m } from "../i18n/viewer";

const MIN_ZOOM = 0.6; // relatif à « carte entière »
const LAYERS_KEY = "cs-viewer.layers";
const DEFAULT_LAYERS: Layers = { names: true, trails: true, deaths: true, weapons: true, inventory: false, sounds: false,
  vision: false, view3d: false, tps: false };

/** Calques réservés à l'app : il faut la géométrie des maps. */
const APP_ONLY = WEB ? { vision: false, view3d: false } : {};

/** Options d'affichage de la carte, mémorisées d'une session à l'autre. */
function loadLayers(): Layers {
  try {
    return { ...DEFAULT_LAYERS, ...JSON.parse(localStorage.getItem(LAYERS_KEY) ?? "{}"), ...APP_ONLY };
  } catch {
    return DEFAULT_LAYERS;
  }
}
const MAX_ZOOM = 14;

/** Icône Valve d'un calque, teintée comme le texte du bouton (atténuée éteinte, pleine allumée). */
const LayerIcon = ({ name, width = 16, folder }: { name: string; width?: number; folder?: "equipment" | "deathnotice" }) => (
  <TintIcon name={name} size={16} width={width} color="currentColor" folder={folder} />
);

/** Maillages absents : la 3D et la vision proposent de les télécharger. */
function GeometryPrompt({ onLater }: { onLater: () => void }) {
  const { progress, error, download } = useAssets();
  return (
    <div className="map-geometry toolbar" role="status">
      <p>{m("geometryWhy")}</p>
      {error && <p className="error">{errorText(error)}</p>}
      {progress !== null ? (
        <div className="progress">
          <div className="progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      ) : (
        <div className="confirm-actions">
          <button className="btn btn-line" onClick={onLater}>{m("geometryLater")}</button>
          <button className="btn btn-solid" onClick={() => void download()}>{m("geometryGet")}</button>
        </div>
      )}
    </div>
  );
}

/**
 * Carte 2D : rendu Canvas dans sa propre boucle (aucun re-rendu React par image),
 * zoom molette centré sur le curseur, déplacement à la souris, clic = sélection d'un joueur.
 */
export function MapCanvas() {
  const info = useViewer((s) => s.info)!;
  const frames = useViewer((s) => s.frames);
  const round = useViewer((s) => s.round);
  const selected = useViewer((s) => s.selected);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cam = useRef<Camera>({ scale: 1, cx: RADAR_SIZE / 2, cy: RADAR_SIZE / 2 });
  const fit = useRef(1);
  const size = useRef({ w: 0, h: 0 });
  const hits = useRef<Hit[]>([]);
  const hovered = useRef<number | null>(null);
  const [layers, setLayers] = useState<Layers>(loadLayers);
  const follow = useViewer((s) => s.follow);
  const setFollow = (f: boolean | ((f: boolean) => boolean)) =>
    useViewer.setState((s) => ({ follow: typeof f === "function" ? f(s.follow) : f }));
  const [zoomPct, setZoomPct] = useState(100);
  const layersRef = useRef(layers);
  // sans les maillages, la 2D reste affichée sous l'invite de téléchargement
  const geometry = useAssets((s) => s.geometry);
  const view3d = layers.view3d && geometry;
  layersRef.current = { ...layers, view3d };
  useEffect(() => {
    try {
      localStorage.setItem(LAYERS_KEY, JSON.stringify(layers));
    } catch {
      /* stockage indisponible : on garde juste l'état en mémoire */
    }
  }, [layers]);
  const followRef = useRef(follow);
  followRef.current = follow;

  const cal = useMemo(() => calibration(info.map), [info.map]);
  useEffect(() => {
    preloadIcons([...Object.values(NADE_ICONS), "c4", ...info.items.map((i) => itemIcon(i) ?? "").filter(Boolean)]);
  }, [info]);
  const radar = useMemo(() => {
    const img = new Image();
    img.src = radarUrl(info.map);
    return img;
  }, [info.map]);
  const scene = useMemo(
    () => (frames ? prepareScene(info, round, frames) : null),
    [info, round, frames],
  );
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  // Cônes de vision : calculés par Rust en tâche de fond, la lecture n'attend pas.
  const visionRef = useRef<RoundVision | null>(null);
  const [visionError, setVisionError] = useState<string | null>(null);
  useEffect(() => {
    visionRef.current = null;
    if (!layers.vision || !geometry) return;
    let live = true;
    loadVision(info, round)
      .then((v) => {
        if (!live) return;
        visionRef.current = v;
        setVisionError(null);
        if (round + 1 < info.rounds.length) void loadVision(info, round + 1).catch(() => {});
      })
      .catch((e) => live && setVisionError(errorText(e)));
    return () => {
      live = false;
    };
  }, [info, round, layers.vision, geometry]);

  const fitView = () => {
    const { w, h } = size.current;
    fit.current = Math.min(w, h) / RADAR_SIZE;
    cam.current = { scale: fit.current, cx: RADAR_SIZE / 2, cy: RADAR_SIZE / 2 };
    setZoomPct(100);
  };

  // Taille du canvas (netteté sur écrans haute densité)
  useEffect(() => {
    const wrap = wrapRef.current!;
    const canvas = canvasRef.current!;
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const first = size.current.w === 0;
      const prevFit = fit.current;
      size.current = { w: r.width, h: r.height };
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
      if (first) fitView();
      else {
        // garde le même niveau de zoom relatif après un redimensionnement
        fit.current = Math.min(r.width, r.height) / RADAR_SIZE;
        cam.current.scale *= fit.current / prevFit;
      }
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  // Boucle de rendu
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    const loop = () => {
      const s = useViewer.getState();
      const sc = sceneRef.current;
      if (s.frames && sc && size.current.w > 0 && !layersRef.current.view3d) {
        if (followRef.current && s.selected !== null) {
          const st = new Float32Array(6);
          if (s.frames.position(s.selected, s.tick, st)) {
            const [px, py] = toRadar(cal, st[0], st[1]);
            // suivi amorti, pour éviter les à-coups
            cam.current.cx += (px - cam.current.cx) * 0.2;
            cam.current.cy += (py - cam.current.cy) * 0.2;
          }
        }
        draw({
          ctx,
          width: size.current.w,
          height: size.current.h,
          dpr: window.devicePixelRatio || 1,
          cam: cam.current,
          fitScale: fit.current,
          cal,
          radar,
          info: s.info!,
          frames: s.frames,
          scene: sc,
          vision: visionRef.current,
          tick: s.tick,
          selected: s.selected,
          hovered: hovered.current,
          layers: layersRef.current,
          hits: hits.current,
        });
        if (mapOverlays.length) {
          const dpr = window.devicePixelRatio || 1;
          for (const o of mapOverlays) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            o.draw({ ctx, info: s.info!, frames: s.frames, tick: s.tick, toScreen });
          }
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cal, radar]);

  // --- zoom / déplacement
  const zoomAt = (factor: number, sx: number, sy: number) => {
    const c = cam.current;
    const { w, h } = size.current;
    const next = Math.max(fit.current * MIN_ZOOM, Math.min(fit.current * MAX_ZOOM, c.scale * factor));
    // le point du radar sous le curseur reste sous le curseur
    const rx = c.cx + (sx - w / 2) / c.scale;
    const ry = c.cy + (sy - h / 2) / c.scale;
    c.scale = next;
    c.cx = rx - (sx - w / 2) / next;
    c.cy = ry - (sy - h / 2) / next;
    setZoomPct(Math.round((next / fit.current) * 100));
  };

  useEffect(() => {
    const canvas = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      // pavé tactile (pinch = ctrl+molette) et molette classique
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      zoomAt(Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  const drag = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null);

  // Jeu <-> écran, pour les modules enregistrés dans extensions.ts
  const toScreen = (x: number, y: number): [number, number] => {
    const c = cam.current;
    return [
      size.current.w / 2 + ((x - cal.posX) / cal.scale - c.cx) * c.scale,
      size.current.h / 2 + ((cal.posY - y) / cal.scale - c.cy) * c.scale,
    ];
  };
  const pointer = (e: React.PointerEvent): MapPointer => {
    const r = canvasRef.current!.getBoundingClientRect();
    const c = cam.current;
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    return {
      x: cal.posX + ((sx - size.current.w / 2) / c.scale + c.cx) * cal.scale,
      y: cal.posY - ((sy - size.current.h / 2) / c.scale + c.cy) * cal.scale,
      sx,
      sy,
      alt: e.altKey,
    };
  };
  const captured = useRef<MapOverlay | null>(null);

  const hitAt = (x: number, y: number) => hitTest(hits.current, x, y);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    if (e.button === 0 && mapOverlays.length) {
      const p = pointer(e);
      captured.current = mapOverlays.find((o) => o.onPointerDown?.(p)) ?? null;
      if (captured.current) return;
    }
    drag.current = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (captured.current) return void captured.current.onPointerMove?.(pointer(e));
    const r = canvasRef.current!.getBoundingClientRect();
    const d = drag.current;
    if (d) {
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 3) return;
      if (!d.moved) setFollow(false); // déplacer la vue arrête le suivi
      d.moved = true;
      cam.current.cx -= dx / cam.current.scale;
      cam.current.cy -= dy / cam.current.scale;
      d.x = e.clientX;
      d.y = e.clientY;
    } else {
      hovered.current = hitAt(e.clientX - r.left, e.clientY - r.top);
      canvasRef.current!.style.cursor = hovered.current !== null ? "pointer" : "grab";
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (captured.current) {
      captured.current.onPointerUp?.(pointer(e));
      captured.current = null;
      return;
    }
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && e.button === 0) {
      const r = canvasRef.current!.getBoundingClientRect();
      const hit = hitAt(e.clientX - r.left, e.clientY - r.top);
      if (hit !== null) useViewer.getState().select(hit);
    }
  };

  // Raccourcis clavier propres à la carte
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      const { w, h } = size.current;
      if (e.key === "+" || e.key === "=") zoomAt(1.25, w / 2, h / 2);
      else if (e.key === "-") zoomAt(0.8, w / 2, h / 2);
      else if (e.key === "0") fitView();
      else if (e.key.toLowerCase() === "n") setLayers((l) => ({ ...l, names: !l.names }));
      else if (e.key.toLowerCase() === "w") setLayers((l) => ({ ...l, weapons: !l.weapons }));
      else if (e.key.toLowerCase() === "i") setLayers((l) => ({ ...l, inventory: !l.inventory }));
      else if (e.key.toLowerCase() === "s") setLayers((l) => ({ ...l, sounds: !l.sounds }));
      else if (!WEB && e.key.toLowerCase() === "v") setLayers((l) => ({ ...l, vision: !l.vision }));
      else if (!WEB && e.key === "3") setLayers((l) => ({ ...l, view3d: !l.view3d }));
      else if (e.key.toLowerCase() === "t") setLayers((l) => ({ ...l, tps: !l.tps }));
      else if (e.key.toLowerCase() === "f" && useViewer.getState().selected !== null) setFollow((f) => !f);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (selected === null) setFollow(false);
  }, [selected]);

  const toggle = (k: keyof Layers) => setLayers((l) => ({ ...l, [k]: !l[k] }));
  const center = () => [size.current.w / 2, size.current.h / 2] as const;

  const dimButton = (
    <div className="seg" title={m("view3dTitle")}>
      <button className={!layers.view3d ? "on" : ""} onClick={() => layers.view3d && toggle("view3d")}>2D</button>
      <button className={layers.view3d ? "on" : ""} onClick={() => !layers.view3d && toggle("view3d")}>3D</button>
    </div>
  );

  return (
    <div className="map-wrap" ref={wrapRef}>
      {!WEB && view3d && <MapView3D scene={sceneRef} vision={visionRef} layers={layersRef} />}
      {/* le canvas 2D reste monté (ses effets s'y attachent une fois), juste caché */}
      <canvas
        ref={canvasRef}
        style={view3d ? { display: "none" } : undefined}
        className="map-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => (hovered.current = null)}
        onDoubleClick={fitView}
      />
      {!view3d && mapPanels.map((Panel, i) => (
        <Panel key={i} />
      ))}
      {!view3d && <div className="map-tools toolbar">
        <button className="btn btn-icon" title={m("zoomInTitle")} aria-label={m("zoomIn")} onClick={() => zoomAt(1.3, ...center())}><Glyph name="plus" /></button>
        <button className="btn btn-icon" title={m("zoomOutTitle")} aria-label={m("zoomOut")} onClick={() => zoomAt(1 / 1.3, ...center())}><Glyph name="minus" /></button>
        <button className="btn btn-icon zoom-pct" title={m("fitMapTitle")} onClick={fitView}>
          {zoomPct}%
        </button>
      </div>}
      {!geometry && (layers.view3d || layers.vision) && (
        <GeometryPrompt onLater={() => setLayers((l) => ({ ...l, view3d: false, vision: false }))} />
      )}
      <div className="map-layers toolbar">
        {!WEB && <>{dimButton}<span className="toolbar-sep" /></>}
        <button className={`btn${layers.names ? " on" : ""}`} onClick={() => toggle("names")} title={m("namesTitle")} aria-label={m("names")} aria-pressed={layers.names}>
          <LayerIcon name="customplayer" />
        </button>
        <button className={`btn${layers.weapons ? " on" : ""}`} onClick={() => toggle("weapons")} title={m("weaponsTitle")} aria-label={m("weapons")} aria-pressed={layers.weapons}>
          <LayerIcon name="ak47" width={40} />
        </button>
        <button className={`btn${layers.inventory ? " on" : ""}`} onClick={() => toggle("inventory")} title={m("inventoryTitle")} aria-label={m("inventory")} aria-pressed={layers.inventory}>
          <LayerIcon name="grenadepack" width={19} />
        </button>
        <span className="toolbar-sep" />
        <button className={`btn${layers.trails ? " on" : ""}`} onClick={() => toggle("trails")} title={m("trailsTitle")} aria-label={m("trails")} aria-pressed={layers.trails}>
          <Glyph name="path" />
        </button>
        <button className={`btn${layers.deaths ? " on" : ""}`} onClick={() => toggle("deaths")} title={m("deaths")} aria-label={m("deaths")} aria-pressed={layers.deaths}>
          <LayerIcon name="icon_suicide" folder="deathnotice" width={17} />
        </button>
        <span className="toolbar-sep" />
        <button
          className={`btn${layers.sounds ? " on" : ""}`}
          onClick={() => toggle("sounds")}
          aria-label={m("sounds")}
          aria-pressed={layers.sounds}
          title={m("soundsTitle")}
        >
          <LayerIcon name="stomp_damage" width={24} />
        </button>
        {!WEB && <button
          className={`btn${layers.vision ? " on" : ""}`}
          onClick={() => toggle("vision")}
          aria-label={m("vision")}
          aria-pressed={layers.vision}
          title={
            visionError && layers.vision
              ? visionError
              : m("visionTitle")
          }
        >
          <Glyph name="eye" />{visionError && layers.vision && <span className="dot-warn" aria-label={m("error")} />}
        </button>}
        {selected !== null && <span className="toolbar-sep" />}
        {selected !== null && (
          <button className={`btn${follow ? " on" : ""}`} onClick={() => setFollow((f) => !f)} title={m("followTitle")}>
            {m("follow", { name: info.players[selected].name })}
          </button>
        )}
        {view3d && selected !== null && follow && (
          <>
            <button className={`btn${!layers.tps ? " on" : ""}`} onClick={() => setLayers((l) => ({ ...l, tps: false }))} title={m("topDownTitle")}>
              {m("topDown")}
            </button>
            <button className={`btn${layers.tps ? " on" : ""}`} onClick={() => setLayers((l) => ({ ...l, tps: true }))}
              title={m("tpsTitle")}>
              TPS
            </button>
          </>
        )}
      </div>
    </div>
  );
}
