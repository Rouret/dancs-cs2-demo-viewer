/**
 * Interface de dessin de la carte, implémentée par la 2D (Canvas2DPainter) et la 3D (Painter3D).
 *
 * Les éléments (elements.ts) décrivent UNE fois ce qu'il faut dessiner, en coordonnées du jeu :
 *  - formes du monde : circle (zone au sol), sphere (volume), line, polygon, player ;
 *  - `overlay` : tout ce qui se dessine en pixels écran autour d'un point du monde (noms, icônes
 *    d'arme, stuff, PV, minuteurs…). Le même code Canvas sert en 2D et en 3D : la 3D projette le
 *    point et dessine sur un calque 2D posé au-dessus de la scène.
 * Ajouter une primitive ici oblige les deux rendus à l'implémenter.
 */
export interface Style {
  fill?: string;
  fillAlpha?: number;
  stroke?: string;
  strokeAlpha?: number;
  /** Épaisseur du trait en pixels (2D ; la 3D trace toujours sur 1 px). */
  width?: number;
  /** Pointillés en pixels (2D seulement). */
  dash?: number[];
}

/** Dessin en pixels écran au point (x, y) ; k = pixels par unité du jeu à cet endroit. */
export type OverlayFn = (ctx: CanvasRenderingContext2D, x: number, y: number, k: number) => void;

export interface PlayerBody {
  color: string;
  /** Rayon du repère, en pixels. */
  r: number;
  alpha: number;
  outline: string;
  outlineWidth: number;
  ducking: boolean;
}

export interface Painter {
  /** Rayon du repère d'un joueur, en pixels (base des tailles d'icônes et d'étiquettes). */
  readonly pr: number;
  readonly dpr: number;
  /** Hauteur du repère d'un joueur au-dessus de ses pieds : y ancrer ses overlays (2D : 0). */
  readonly markerHeight: number;
  /** Opacité d'un joueur selon son étage (2D : niveau inférieur estompé ; 3D : toujours 1). */
  levelAlpha(z: number): number;
  /** Zone horizontale au sol, rayon en unités du jeu. */
  circle(x: number, y: number, z: number, r: number, s: Style): void;
  /** Volume (smoke, explosion) : disque en 2D, sphère en 3D. `holes` découpés en 2D seulement. */
  sphere(x: number, y: number, z: number, r: number, s: Style, holes?: { x: number; y: number; r: number }[]): void;
  /** Ligne brisée, pts = [x, y, z, x, y, z, …]. */
  line(pts: ArrayLike<number>, s: Style): void;
  /** Polygone rempli, pts = [x, y, z, …] (le premier point sert de centre en 3D). */
  polygon(pts: ArrayLike<number>, s: Style): void;
  /** Corps d'un joueur ; renvoie sa position écran (pour le clic), ou null s'il est hors champ. */
  player(x: number, y: number, z: number, yaw: number, b: PlayerBody): [number, number] | null;
  /** Dessin écran ancré à un point du monde (voir OverlayFn). Sauté s'il est hors champ. */
  overlay(x: number, y: number, z: number, fn: OverlayFn): void;
}

/** Repère d'un joueur en pixels (disque + flèche du regard), commun aux deux rendus. dx, dy : regard à l'écran. */
export function drawBody(ctx: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, b: PlayerBody) {
  const r = b.r;
  ctx.globalAlpha = b.alpha;
  ctx.fillStyle = b.color;
  ctx.beginPath();
  ctx.moveTo(x + dx * (r + 7), y + dy * (r + 7));
  ctx.lineTo(x + -dy * r * 0.75 + dx * r * 0.4, y + dx * r * 0.75 + dy * r * 0.4);
  ctx.lineTo(x + dy * r * 0.75 + dx * r * 0.4, y - dx * r * 0.75 + dy * r * 0.4);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = b.outlineWidth;
  ctx.strokeStyle = b.outline;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Remplit puis trace le chemin courant selon le style. */
export function paint(ctx: CanvasRenderingContext2D, s: Style, fill = true, stroke = true) {
  if (fill && s.fill) {
    ctx.globalAlpha = s.fillAlpha ?? 1;
    ctx.fillStyle = s.fill;
    ctx.fill();
  }
  if (stroke && s.stroke) {
    ctx.globalAlpha = s.strokeAlpha ?? 1;
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.width ?? 1.5;
    ctx.setLineDash(s.dash ?? []);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;
}

/** Rendu 2D : projection du radar (vue de dessus), z ignoré. */
export class Canvas2DPainter implements Painter {
  readonly markerHeight = 0;

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly sx: (x: number) => number,
    private readonly sy: (y: number) => number,
    /** Pixels écran par unité du jeu. */
    private readonly k: number,
    readonly pr: number,
    readonly dpr: number,
    private readonly size: { w: number; h: number },
    private readonly lowerZ?: number,
  ) {}

  levelAlpha(z: number) {
    return this.lowerZ !== undefined && z < this.lowerZ ? 0.5 : 1;
  }

  circle(x: number, y: number, _z: number, r: number, s: Style) {
    this.ctx.beginPath();
    this.ctx.arc(this.sx(x), this.sy(y), r * this.k, 0, Math.PI * 2);
    paint(this.ctx, s);
  }

  sphere(x: number, y: number, z: number, r: number, s: Style, holes: { x: number; y: number; r: number }[] = []) {
    const { ctx } = this;
    ctx.save();
    for (const h of holes) {
      ctx.beginPath();
      ctx.rect(0, 0, this.size.w, this.size.h);
      ctx.arc(this.sx(h.x), this.sy(h.y), h.r * this.k, 0, Math.PI * 2);
      ctx.clip("evenodd");
    }
    this.circle(x, y, z, r, { ...s, stroke: undefined });
    ctx.restore();
    this.circle(x, y, z, r, { ...s, fill: undefined }); // contour entier, même troué
  }

  line(pts: ArrayLike<number>, s: Style) {
    this.path(pts);
    paint(this.ctx, s, false);
  }

  polygon(pts: ArrayLike<number>, s: Style) {
    this.path(pts);
    this.ctx.closePath();
    paint(this.ctx, s);
  }

  private path(pts: ArrayLike<number>) {
    this.ctx.beginPath();
    this.ctx.moveTo(this.sx(pts[0]), this.sy(pts[1]));
    for (let i = 3; i < pts.length; i += 3) this.ctx.lineTo(this.sx(pts[i]), this.sy(pts[i + 1]));
  }

  player(x: number, y: number, _z: number, yaw: number, b: PlayerBody): [number, number] {
    const a = (yaw * Math.PI) / 180;
    const at: [number, number] = [this.sx(x), this.sy(y)];
    drawBody(this.ctx, at[0], at[1], Math.cos(a), -Math.sin(a), b);
    return at;
  }

  overlay(x: number, y: number, _z: number, fn: OverlayFn) {
    fn(this.ctx, this.sx(x), this.sy(y), this.k);
  }
}
