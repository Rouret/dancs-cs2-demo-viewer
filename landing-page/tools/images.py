"""PNG du viewer -> WebP (1600 et 3200 px de large) + recadrages pour la grille. python landing-page/tools/images.py"""
from pathlib import Path
from PIL import Image

A = Path(__file__).resolve().parent.parent / "assets"
CROPS = {  # nom: (source, boîte en px de l'original 3200x1920)
    "crop-sons": ("viewer-sons", (880, 300, 2280, 1500)),
    "crop-map": ("viewer-2d", (880, 300, 2280, 1500)),
    "crop-vision": ("viewer-vision", (880, 300, 2280, 1500)),
    "crop-stats": ("viewer-stats", (2528, 112, 3200, 1240)),
    "crop-match": ("match", (208, 160, 2992, 1440)),
    "crop-3d": ("viewer-3d", (600, 240, 2520, 1550)),
}


def save(im, name):
    for w in (im.width, im.width // 2):
        h = round(im.height * w / im.width)
        im.resize((w, h), Image.LANCZOS).save(A / f"{name}-{w}.webp", quality=82, method=6)
        print(name, w, h)


for p in sorted(A.glob("viewer-*.png")) + [A / "match.png"]:
    save(Image.open(p).convert("RGB"), p.stem)
for name, (src, box) in CROPS.items():
    save(Image.open(A / f"{src}.png").convert("RGB").crop(box), name)

# Image de partage 1200x630 : capture du viewer sur fond de page, titre en haut.
from PIL import ImageDraw, ImageFont

og = Image.new("RGB", (1200, 630), "#0b0e13")
shot = Image.open(A / "viewer-2d.png").convert("RGB").resize((1040, 624), Image.LANCZOS)
og.paste(shot, (80, 200))
d = ImageDraw.Draw(og)
d.rounded_rectangle((79, 199, 1121, 830), 14, outline="#364253", width=2)
font = lambda w, s: ImageFont.truetype(f"C:/Windows/Fonts/{w}.ttf", s)
d.text((80, 56), "Ce que ton adversaire fait vraiment.", font=font("segoeuib", 50), fill="#e8ecf1")
d.text((80, 122), "Démos CS2 pour les équipes pro : replay, stratégies, erreurs", font=font("segoeui", 28), fill="#8a95a4")
logo = Image.open(Path(__file__).resolve().parents[2] / "app/src-tauri/icons/128x128.png").convert("RGBA").resize((56, 56), Image.LANCZOS)
og.paste(logo, (1000, 60), logo)
d.text((1066, 88), "DanCS", font=font("segoeuib", 24), fill="#e8ecf1", anchor="lm")
og.save(A / "og.png", optimize=True)
print("og.png")
