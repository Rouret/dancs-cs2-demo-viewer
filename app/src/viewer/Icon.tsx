import { iconUrl } from "../lib/icons";

/** Icône officielle CS2 (SVG blanc), à la hauteur demandée. */
export function Icon({
  name,
  size = 14,
  title,
  className = "",
  folder = "equipment",
}: {
  name: string | null;
  size?: number;
  title?: string;
  className?: string;
  folder?: "equipment" | "deathnotice";
}) {
  if (!name) return null;
  return (
    <img
      className={`icon ${className}`}
      src={iconUrl(name, folder)}
      style={{ height: size }}
      alt={title ?? name}
      title={title}
      draggable={false}
    />
  );
}

/** Icône teintée d'une couleur unie (masque CSS), pour la timeline et les marqueurs. */
export function TintIcon({
  name,
  size = 12,
  width = size,
  color,
  folder = "equipment",
  className = "",
}: {
  name: string;
  size?: number;
  /** Largeur de la boîte, pour les icônes en longueur (armes) ; hauteur = size. */
  width?: number;
  color: string;
  folder?: "equipment" | "deathnotice";
  className?: string;
}) {
  const url = `url(${iconUrl(name, folder)})`;
  return (
    <span
      className={`tint-icon ${className}`}
      style={{
        width,
        height: size,
        backgroundColor: color,
        WebkitMaskImage: url,
        maskImage: url,
      }}
    />
  );
}

/** Tracés des icônes d'interface (24 × 24, trait 1.75), dessinés une fois pour toute l'app. */
const GLYPHS = {
  play: { d: "M7 4.5v15l12-7.5z", filled: true },
  pause: { d: "M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z", filled: true },
  prev: { d: "M18 5v14L8 12zM6 5v14" },
  next: { d: "M6 5v14l10-7zM18 5v14" },
  back: { d: "M3 12a9 9 0 1 0 3-6.7M3 4v5h5" },
  forward: { d: "M21 12a9 9 0 1 1-3-6.7M21 4v5h-5" },
  close: { d: "M6 6l12 12M18 6L6 18" },
  left: { d: "M15 18l-6-6 6-6" },
  right: { d: "M9 6l6 6-6 6" },
  down: { d: "M6 9l6 6 6-6" },
  plus: { d: "M12 5v14M5 12h14" },
  minus: { d: "M5 12h14" },
  check: { d: "M5 12.5l4.5 4.5L19 7" },
  settings: {
    d: "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  },
  fit: { d: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" },
  eye: { d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" },
  path: { d: "M5 21a2 2 0 1 1 0-4 2 2 0 0 1 0 4zM6.5 17.5C9 14 9 10 13 9s5-3 6-5" },
  sparkle: { d: "M12 3l2.1 6.9L21 12l-6.9 2.1L12 21l-2.1-6.9L3 12l6.9-2.1z", filled: true },
} as const;

export function Glyph({ name, size = 16 }: { name: keyof typeof GLYPHS; size?: number }) {
  const g: { d: string; filled?: boolean } = GLYPHS[name];
  return (
    <svg className={`glyph${g.filled ? " filled" : ""}`} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={g.d} />
    </svg>
  );
}
