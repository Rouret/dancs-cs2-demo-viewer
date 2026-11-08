import { invoke } from "@tauri-apps/api/core";
import { RefObject, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MeshBVH } from "three-mesh-bvh";
import { IN_TAURI, useViewer } from "../lib/store";
import { FLAG } from "../lib/types";
import { RoundVision } from "../lib/vision";
import { drawElements, Hit, hitTest } from "./elements";
import { Painter3D } from "./painter3d";
import { Layers, RoundScene } from "./render";

/** Caméra TPS : distance derrière la tête, et marge gardée devant un mur. */
const TPS_BACK = 140;
const TPS_WALL_MARGIN = 14;

const meshCache = new Map<string, Promise<ArrayBuffer>>();
/** `.mesh` brut de la map (AWMH, voir vision.rs), mis en cache ; hors Tauri : /dev-demo/<map>.mesh. */
function loadMesh(map: string): Promise<ArrayBuffer> {
  let p = meshCache.get(map);
  if (!p) {
    p = IN_TAURI
      ? invoke<ArrayBuffer>("map_mesh")
      : fetch(`/dev-demo/${map}.mesh`).then((r) => {
          if (!r.ok || r.headers.get("content-type")?.includes("html")) throw new Error(`Géométrie absente pour ${map}`);
          return r.arrayBuffer();
        });
    p.catch(() => meshCache.delete(map));
    meshCache.set(map, p);
  }
  return p;
}

/** En-tête "AWMH", version 1, nb sommets, nb triangles ; puis sommets f32 x3 et triangles u32 x3. */
export function parseMesh(buf: ArrayBuffer): THREE.BufferGeometry {
  const h = new Uint32Array(buf, 0, 4);
  if (new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== "AWMH" || h[1] !== 1)
    throw new Error("format de maillage inconnu (attendu AWMH v1)");
  const [nv, nt] = [h[2], h[3]];
  if (buf.byteLength < 16 + nv * 12 + nt * 12) throw new Error("maillage tronqué");
  const pos = new Float32Array(buf, 16, nv * 3);
  const idx = new Uint32Array(buf, 16 + nv * 12, nt * 3);
  if (idx.some((i) => i >= nv)) throw new Error("maillage invalide : indice hors limites");
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingBox();
  // teinte selon la hauteur : les niveaux se distinguent mieux qu'avec l'éclairage seul
  const { min, max } = g.boundingBox!;
  const col = new Float32Array(nv * 3);
  const lo = new THREE.Color("#5b5145"), hi = new THREE.Color("#e6d6b8"), c = new THREE.Color();
  for (let i = 0; i < nv; i++) {
    c.lerpColors(lo, hi, (pos[i * 3 + 2] - min.z) / Math.max(1, max.z - min.z));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * Vue 3D de la map : maillage de collision (le même que pour la vision) et les éléments de
 * elements.ts, avec les mêmes options d'affichage que la 2D. Coordonnées du jeu, z vers le haut.
 */
export function MapView3D({ scene: sceneRef, vision, layers }: {
  scene: RefObject<RoundScene | null>;
  vision: RefObject<RoundVision | null>;
  layers: RefObject<Layers>;
}) {
  const info = useViewer((s) => s.info)!;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [bounds, setBounds] = useState<[number, number] | null>(null);
  const [cut, setCut] = useState<number | null>(null);
  const cutRef = useRef(cut);
  cutRef.current = cut;

  useEffect(() => {
    const wrap = wrapRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.localClippingEnabled = true;
    wrap.appendChild(renderer.domElement);
    renderer.domElement.className = "map-canvas";
    // calque des overlays (noms, armes, stuff, PV…) : le même code Canvas qu'en 2D, au point projeté
    const overlay = document.createElement("canvas");
    overlay.className = "map3d-overlay";
    wrap.appendChild(overlay);
    const octx = overlay.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    const size = { w: 0, h: 0 };

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0d1117");
    scene.add(new THREE.HemisphereLight("#dfe8f5", "#3a3228", 1.6));
    const sun = new THREE.DirectionalLight("#ffffff", 1.4);
    sun.position.set(0.4, 0.3, 1);
    scene.add(sun);

    const camera = new THREE.PerspectiveCamera(50, 1, 10, 60000);
    camera.up.set(0, 0, 1); // avant la création des contrôles
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    // coupe horizontale : cache ce qui est au-dessus de `cut` (toits, étages)
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e9);
    const world = new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, side: THREE.DoubleSide, clippingPlanes: [plane], roughness: 0.95,
    });
    let geometry: THREE.BufferGeometry | null = null;
    let live = true;
    loadMesh(info.map)
      .then((buf) => {
        if (!live) return;
        geometry = parseMesh(buf);
        scene.add(new THREE.Mesh(geometry, world));
        const { min, max } = geometry.boundingBox!;
        const center = min.clone().add(max).multiplyScalar(0.5);
        const size = Math.max(max.x - min.x, max.y - min.y);
        controls.target.set(center.x, center.y, min.z);
        camera.position.set(center.x, center.y - size * 0.45, min.z + size * 0.9);
        setBounds([Math.floor(min.z), Math.ceil(max.z)]);
      })
      .catch((e) => live && setError(String(e)));

    const painter = new Painter3D(scene, camera, size, dpr);
    const hits: Hit[] = [];
    let hovered: number | null = null;

    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      renderer.setSize(r.width, r.height);
      size.w = r.width;
      size.h = r.height;
      overlay.width = Math.round(r.width * dpr);
      overlay.height = Math.round(r.height * dpr);
      overlay.style.width = `${r.width}px`;
      overlay.style.height = `${r.height}px`;
      camera.aspect = r.width / Math.max(1, r.height);
      camera.updateProjectionMatrix();
    });
    ro.observe(wrap);

    const st = new Float32Array(6);
    const target = new THREE.Vector3();
    // TPS : index spatial du maillage, construit au premier besoin (quelques centaines de ms sur les grosses maps)
    let bvh: MeshBVH | null = null;
    const ray = new THREE.Ray();
    const head = new THREE.Vector3(), dir = new THREE.Vector3(), back = new THREE.Vector3(), want = new THREE.Vector3();

    /** Caméra derrière l'épaule du joueur, rapprochée si un mur est entre elle et sa tête. */
    const thirdPerson = () => {
      const yaw = (st[3] * Math.PI) / 180;
      dir.set(Math.cos(yaw), Math.sin(yaw), 0);
      head.set(st[0], st[1], st[2] + (st[4] & FLAG.DUCKING ? 46 : 64));
      // derrière et un peu à droite (épaule), pour ne pas avoir le corps au milieu de l'écran
      back.set(-dir.x + dir.y * 0.3, -dir.y - dir.x * 0.3, 0.35).normalize();
      let d = TPS_BACK;
      if (geometry) {
        bvh ??= new MeshBVH(geometry);
        const hit = bvh.raycastFirst(ray.set(head, back), THREE.DoubleSide);
        if (hit) d = Math.max(8, Math.min(d, hit.distance - TPS_WALL_MARGIN));
      }
      camera.position.lerp(want.copy(head).addScaledVector(back, d), 0.3);
      // regard horizontal (la démo ne donne pas l'angle vertical en continu), un peu vers le bas
      controls.target.lerp(want.copy(head).addScaledVector(dir, 300).setZ(head.z - 40), 0.3);
      camera.lookAt(controls.target);
    };

    let raf = 0;
    const loop = () => {
      const s = useViewer.getState();
      plane.constant = cutRef.current ?? 1e9;
      const sc = sceneRef.current;
      // caméra d'abord, pour que les overlays soient projetés avec celle de cette image
      const following = s.follow && s.selected !== null && !!s.frames?.position(s.selected, s.tick, st);
      const tps = following && layers.current.tps;
      controls.enabled = !tps;
      if (tps) thirdPerson();
      else {
        // suivi vue de dessus : la caméra se déplace avec le joueur, l'angle reste celui de l'utilisateur
        if (following) {
          target.set(st[0], st[1], st[2]).sub(controls.target).multiplyScalar(0.2);
          controls.target.add(target);
          camera.position.add(target);
        }
        controls.update();
      }
      camera.updateMatrixWorld();
      painter.begin();
      if (s.frames && sc) {
        drawElements(painter, {
          info: s.info!, frames: s.frames, scene: sc, vision: vision.current, tick: s.tick,
          tr: s.info!.tickrate, selected: s.selected, hovered, layers: layers.current, hits,
        });
      }
      painter.end();
      renderer.render(scene, camera);
      painter.flushOverlays(octx);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // clic sans glisser = sélection d'un joueur ; glisser arrête le suivi (pas zoomer), comme en 2D
    let down: { x: number; y: number } | null = null;
    const el = renderer.domElement;
    el.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      hovered = hitTest(hits, e.clientX - r.left, e.clientY - r.top);
      el.style.cursor = hovered !== null ? "pointer" : "";
      if (down && e.buttons && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 3 && useViewer.getState().follow)
        useViewer.setState({ follow: false });
    });
    el.addEventListener("pointerup", (e) => {
      const d = down;
      down = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3 || e.button !== 0) return;
      const r = el.getBoundingClientRect();
      const slot = hitTest(hits, e.clientX - r.left, e.clientY - r.top);
      if (slot !== null) useViewer.getState().select(slot);
    });

    return () => {
      live = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      geometry?.dispose();
      world.dispose();
      painter.dispose();
      renderer.dispose();
      el.remove();
      overlay.remove();
    };
  }, [info]);

  return (
    <div className="map-wrap" ref={wrapRef}>
      {error && <div className="map3d-error toolbar">{error}</div>}
      {bounds && (
        <label className="map3d-cut toolbar" title="Coupe : cache ce qui est au-dessus (toits, étages)">
          Coupe
          <input
            type="range"
            min={bounds[0]}
            max={bounds[1]}
            value={cut ?? bounds[1]}
            onChange={(e) => {
              const v = Number(e.target.value);
              setCut(v >= bounds[1] ? null : v);
            }}
          />
        </label>
      )}
    </div>
  );
}
