"""Rendu des visuels « réseaux sociaux » : un template HTML/CSS (templates/) rempli avec les données,
puis capturé en PNG haute définition par un navigateur invisible (Playwright).

    from render import render
    render("awards.html", {...données...}, out_png, width=1600, height=900)

Les polices (Google Fonts) et les icônes (Lucide) sont chargées depuis Internet au moment du rendu.
"""
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, select_autoescape

ROOT = Path(__file__).resolve().parent.parent
TEMPLATES = ROOT / "templates"
ENV = Environment(loader=FileSystemLoader(TEMPLATES), autoescape=select_autoescape(["html"]))

# couleur principale de chaque équipe (le reste : bleu par défaut)
TEAM_COLORS = {
    "vitality": "#ffd300",
    "mouz": "#ff3b4e",
    "natus vincere": "#f2e14c",
    "aurora": "#a78bfa",
    "furia": "#e8e8e8",
    "falcons": "#22c55e",
    "the mongolz": "#f97316",
    "spirit": "#cbd5e1",
}
DEFAULT_COLOR = "#4dc3ff"


def team_color(name: str, taken: set[str] | None = None) -> str:
    n = (name or "").lower()
    for k, c in TEAM_COLORS.items():
        if k in n and (not taken or c not in taken):
            return c
    return DEFAULT_COLOR


def render(template: str, data: dict, out: Path, width: int = 1600, height: int = 900, scale: int = 2) -> Path:
    from playwright.sync_api import sync_playwright
    html = ENV.get_template(template).render(**data, W=width, H=height)
    out = Path(out)
    out.with_suffix(".html").write_text(html, encoding="utf-8")  # gardé pour retoucher / déboguer
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": width, "height": height}, device_scale_factor=scale)
        page.goto(out.with_suffix(".html").resolve().as_uri(), wait_until="networkidle")
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(200)
        page.screenshot(path=str(out), clip={"x": 0, "y": 0, "width": width, "height": height})
        b.close()
    print(f"-> {out}")
    return out
