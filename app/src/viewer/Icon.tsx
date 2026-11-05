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
  color,
  folder = "equipment",
  className = "",
}: {
  name: string;
  size?: number;
  color: string;
  folder?: "equipment" | "deathnotice";
  className?: string;
}) {
  const url = `url(${iconUrl(name, folder)})`;
  return (
    <span
      className={`tint-icon ${className}`}
      style={{
        width: size,
        height: size,
        backgroundColor: color,
        WebkitMaskImage: url,
        maskImage: url,
      }}
    />
  );
}
