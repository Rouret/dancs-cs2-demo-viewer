import type { CSSProperties } from "react";

/** Part d'une valeur dans le maximum de sa colonne (0 à 1), lue par les barres et la chaleur des cellules en CSS. */
export function share(v: number, max: number): CSSProperties {
  return { "--v": max > 0 ? Math.max(0, Math.min(1, v / max)) : 0 } as CSSProperties;
}

/** Nombre décimal à la française : 3,2. */
export const dec = (v: number) => v.toFixed(1).replace(".", ",");
