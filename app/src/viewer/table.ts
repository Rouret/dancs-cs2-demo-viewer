import type { CSSProperties } from "react";
import { locale } from "../lib/i18n";

/** Part d'une valeur dans le maximum de sa colonne (0 à 1), lue par les barres et la chaleur des cellules en CSS. */
export function share(v: number, max: number): CSSProperties {
  return { "--v": max > 0 ? Math.max(0, Math.min(1, v / max)) : 0 } as CSSProperties;
}

/** Nombre à une décimale dans la langue de l'interface : 3,2 ou 3.2. */
export const dec = (v: number) => v.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
