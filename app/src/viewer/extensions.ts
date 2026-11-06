import type { ComponentType } from "react";
import type { RoundFrames } from "../lib/frames";
import type { MatchInfo } from "../lib/types";

/**
 * Points d'accroche du viewer pour des modules optionnels (outils internes de dev).
 * Le viewer ne connaît que ces listes : il ne dépend d'aucun module qui s'y enregistre.
 */

export interface MapView {
  ctx: CanvasRenderingContext2D;
  info: MatchInfo;
  frames: RoundFrames;
  tick: number;
  /** Coordonnées du jeu -> pixels écran (CSS). */
  toScreen: (x: number, y: number) => [number, number];
}

/** Pointeur sur la carte, en coordonnées du jeu (x, y) et écran (sx, sy). */
export interface MapPointer {
  x: number;
  y: number;
  sx: number;
  sy: number;
  alt: boolean;
}

export interface MapOverlay {
  /** Dessiné par-dessus la carte, à chaque image. */
  draw(v: MapView): void;
  /** Clic gauche enfoncé : true = l'overlay garde le pointeur (pas de déplacement de la vue ni de sélection). */
  onPointerDown?(p: MapPointer): boolean;
  onPointerMove?(p: MapPointer): void;
  onPointerUp?(p: MapPointer): void;
}

export const mapOverlays: MapOverlay[] = [];

/** Composants affichés par-dessus la carte (boutons, panneaux). */
export const mapPanels: ComponentType[] = [];

/** Composants dessinés dans la piste de la timeline ; `pct` place un tick en % de la largeur. */
export const timelinePanels: ComponentType<{ pct: (tick: number) => string }>[] = [];
