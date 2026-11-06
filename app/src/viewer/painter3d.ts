import * as THREE from "three";
import { drawBody, OverlayFn, Painter, PlayerBody, Style } from "./painter";


/**
 * Rendu 3D de l'interface Painter. Les formes du monde passent par des réserves d'objets three.js
 * réutilisés d'une image à l'autre ; les overlays (et le repère des joueurs) sont projetés et
 * dessinés sur un calque Canvas 2D au-dessus de la scène, visibles à travers les murs.
 *
 * Par image : begin(), dessins, end() (cache ce qui n'a pas été redessiné), rendu three.js,
 * puis flushOverlays().
 */
export class Painter3D implements Painter {
  readonly pr = 7;
  /** Repère des joueurs au-dessus de la tête. */
  readonly markerHeight = 88;
  private readonly pools: Pool<THREE.Object3D>[] = [];
  private readonly spheres: Pool<THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>>;
  private readonly discs: Pool<THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>>;
  private readonly rings: Pool<THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>>;
  private readonly lines: Pool<THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>>;
  private readonly fans: Pool<THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>>;
  private readonly bodies: Pool<THREE.Group>;
  private readonly shared: { dispose(): void }[];
  private overlays: { x: number; y: number; z: number; fn: OverlayFn }[] = [];
  private readonly v = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly size: { w: number; h: number },
    readonly dpr: number,
  ) {
    const sphereGeo = new THREE.SphereGeometry(1, 24, 16);
    const discGeo = new THREE.CircleGeometry(1, 48);
    const circle: number[] = [];
    for (let i = 0; i < 64; i++) circle.push(Math.cos((i / 64) * Math.PI * 2), Math.sin((i / 64) * Math.PI * 2), 0);
    const ringGeo = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(circle, 3));
    const capsule = new THREE.CapsuleGeometry(14, 44, 4, 10).rotateX(Math.PI / 2).translate(0, 0, 36);
    const nose = new THREE.BoxGeometry(22, 7, 7).translate(20, 0, 58);
    this.shared = [sphereGeo, discGeo, ringGeo, capsule, nose];

    this.spheres = this.pool(() => new THREE.Mesh(sphereGeo, new THREE.MeshStandardMaterial({ transparent: true })));
    this.discs = this.pool(
      () => new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false })),
    );
    this.rings = this.pool(() => new THREE.LineLoop(ringGeo, new THREE.LineBasicMaterial({ transparent: true })));
    this.lines = this.pool(() => new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true })), true);
    this.fans = this.pool(
      () => new THREE.Mesh(new THREE.BufferGeometry(),
        new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false })),
      true,
    );
    this.bodies = this.pool(() => {
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.6, transparent: true });
      const g = new THREE.Group();
      g.add(new THREE.Mesh(capsule, mat), new THREE.Mesh(nose, mat));
      return g;
    });
  }

  private pool<T extends THREE.Object3D>(make: () => T, ownsGeometry = false): Pool<T> {
    const p = new Pool(make, this.scene, ownsGeometry);
    this.pools.push(p as unknown as Pool<THREE.Object3D>);
    return p;
  }

  begin() {
    for (const p of this.pools) p.used = 0;
    this.overlays = [];
  }

  end() {
    for (const p of this.pools) p.hideRest();
  }

  levelAlpha() {
    return 1;
  }

  circle(x: number, y: number, z: number, r: number, s: Style) {
    if (s.fill) {
      const m = this.discs.next();
      m.position.set(x, y, z + 2);
      m.scale.setScalar(r);
      m.material.color.set(s.fill);
      m.material.opacity = s.fillAlpha ?? 1;
    }
    if (s.stroke) {
      const m = this.rings.next();
      m.position.set(x, y, z + 2);
      m.scale.setScalar(r);
      m.material.color.set(s.stroke);
      m.material.opacity = s.strokeAlpha ?? 1;
    }
  }

  sphere(x: number, y: number, z: number, r: number, s: Style) {
    // shortcut: les trous (HE dans une smoke) ne sont pas découpés en 3D ; il faudrait une CSG ou un shader
    const m = this.spheres.next();
    const opacity = s.fill ? (s.fillAlpha ?? 1) : (s.strokeAlpha ?? 1);
    m.position.set(x, y, z);
    m.scale.setScalar(r);
    m.material.color.set(s.fill ?? s.stroke ?? "#ffffff");
    m.material.opacity = opacity;
    m.material.depthWrite = opacity >= 1; // une sphère translucide ne doit pas masquer ce qui est dedans
  }

  line(pts: ArrayLike<number>, s: Style) {
    if (!s.stroke) return;
    const m = this.lines.next();
    setPositions(m.geometry, pts, pts.length);
    m.material.color.set(s.stroke);
    m.material.opacity = s.strokeAlpha ?? 1;
  }

  polygon(pts: ArrayLike<number>, s: Style) {
    if (s.fill && pts.length >= 9) {
      // éventail de triangles depuis le premier point (les polygones dessinés en partent : cônes de vision)
      const tri: number[] = [];
      for (let i = 3; i + 5 < pts.length; i += 3)
        tri.push(pts[0], pts[1], pts[2], pts[i], pts[i + 1], pts[i + 2], pts[i + 3], pts[i + 4], pts[i + 5]);
      const m = this.fans.next();
      setPositions(m.geometry, tri, tri.length);
      m.material.color.set(s.fill);
      m.material.opacity = s.fillAlpha ?? 1;
    }
    if (s.stroke) this.line([...Array.from(pts), pts[0], pts[1], pts[2]], { ...s, fill: undefined });
  }

  player(x: number, y: number, z: number, yaw: number, b: PlayerBody): [number, number] | null {
    const g = this.bodies.next();
    g.position.set(x, y, z);
    g.rotation.z = (yaw * Math.PI) / 180;
    g.scale.z = b.ducking ? 0.72 : 1;
    const mat = (g.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material;
    mat.color.set(b.color);
    mat.opacity = b.alpha;
    // repère 2D au-dessus de la tête, orienté comme le regard projeté à l'écran
    const at = this.project(x, y, z + this.markerHeight);
    const ahead = this.project(x + Math.cos(g.rotation.z) * 60, y + Math.sin(g.rotation.z) * 60, z + this.markerHeight);
    if (!at) return null;
    let dx = 1, dy = 0;
    if (ahead) {
      const l = Math.hypot(ahead[0] - at[0], ahead[1] - at[1]) || 1;
      dx = (ahead[0] - at[0]) / l;
      dy = (ahead[1] - at[1]) / l;
    }
    this.overlays.push({ x, y, z: z + this.markerHeight, fn: (ctx, sx, sy) => drawBody(ctx, sx, sy, dx, dy, b) });
    return at;
  }

  overlay(x: number, y: number, z: number, fn: OverlayFn) {
    this.overlays.push({ x, y, z, fn });
  }

  /** Point du monde -> pixels écran, ou null s'il est derrière la caméra. */
  private project(x: number, y: number, z: number): [number, number] | null {
    const v = this.v.set(x, y, z).project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    return [((v.x + 1) / 2) * this.size.w, ((1 - v.y) / 2) * this.size.h];
  }

  /** Dessine les overlays de l'image sur le calque 2D (après le rendu three.js). */
  flushOverlays(ctx: CanvasRenderingContext2D) {
    const { w, h } = this.size;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const halfFov = Math.tan(((this.camera.fov / 2) * Math.PI) / 180);
    for (const o of this.overlays) {
      const at = this.project(o.x, o.y, o.z);
      if (!at) continue;
      const dist = this.v.set(o.x, o.y, o.z).distanceTo(this.camera.position);
      o.fn(ctx, at[0], at[1], h / (2 * dist * halfFov));
    }
  }

  dispose() {
    for (const p of this.pools) p.dispose();
    for (const s of this.shared) s.dispose();
  }
}

function setPositions(g: THREE.BufferGeometry, pts: ArrayLike<number>, n: number) {  let attr = g.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!attr || attr.array.length < n) {
    attr = new THREE.BufferAttribute(new Float32Array(Math.max(n * 2, 64)), 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", attr);
  }
  (attr.array as Float32Array).set(pts);
  attr.needsUpdate = true;
  g.setDrawRange(0, n / 3);
  g.computeBoundingSphere();
}

class Pool<T extends THREE.Object3D> {
  used = 0;
  private readonly items: T[] = [];

  /** ownsGeometry : chaque objet a sa propre géométrie (sinon partagée, libérée par Painter3D). */
  constructor(private readonly make: () => T, private readonly scene: THREE.Scene, private readonly ownsGeometry: boolean) {}

  next(): T {
    let o = this.items[this.used];
    if (!o) this.scene.add((o = this.items[this.used] = this.make()));
    this.used++;
    o.visible = true;
    return o;
  }

  hideRest() {
    for (let i = this.used; i < this.items.length; i++) this.items[i].visible = false;
  }

  dispose() {
    for (const o of this.items)
      o.traverse((c) => {
        ((c as THREE.Mesh).material as THREE.Material | undefined)?.dispose();
        if (this.ownsGeometry) (c as THREE.Mesh).geometry?.dispose();
      });
  }
}
