"""Génère les pages de la landing dans chaque langue à partir de tools/page.html et tools/i18n/<langue>.json.

    python tools/build_pages.py

Écrit index.html (anglais, langue par défaut), fr/index.html, ru/index.html et sitemap.xml.
Modifier les textes dans tools/i18n/, la structure dans tools/page.html, puis relancer : ne pas éditer les pages générées.
"""
import datetime
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://dancs.app"
# (code, chemin, libellé du sélecteur) : la première langue est servie à la racine
LANGS = [("en", "/", "EN"), ("fr", "/fr/", "FR"), ("ru", "/ru/", "RU")]
NAMES = {"en": "English", "fr": "Français", "ru": "Русский"}


def plain(s: str) -> str:
    """Texte brut d'une valeur HTML (pour le JSON-LD)."""
    return html.unescape(re.sub(r"<[^>]+>", "", s)).replace("\xa0", " ")


def render(template: str, t: dict) -> str:
    def sub(m: re.Match) -> str:
        key, filt = m.group(1), m.group(2)
        if key not in t:
            raise KeyError(f"clé manquante pour {t['lang']} : {key}")
        return json.dumps(plain(t[key]), ensure_ascii=False)[1:-1] if filt == "json" else t[key]

    return re.sub(r"\{\{(\w+)(?:\|(\w+))?\}\}", sub, template)


def build() -> None:
    template = (ROOT / "tools" / "page.html").read_text(encoding="utf-8")
    template = re.sub(r"\A<!doctype html>\n<!--.*?-->\n", "<!doctype html>\n", template, flags=re.S)
    texts = {code: json.loads((ROOT / "tools" / "i18n" / f"{code}.json").read_text(encoding="utf-8")) for code, _, _ in LANGS}
    ref = set(texts["en"])
    for code, t in texts.items():
        if set(t) != ref:
            raise SystemExit(f"{code}.json : clés différentes de en.json : {sorted(set(t) ^ ref)}")

    alternates = "\n".join(
        [f'  <link rel="alternate" hreflang="{c}" href="{SITE}{p}" />' for c, p, _ in LANGS]
        + [f'  <link rel="alternate" hreflang="x-default" href="{SITE}/" />']
    )
    for code, path, _ in LANGS:
        switch = "\n".join(
            [f'      <nav class="lang-switch" aria-label="{texts[code]["langLabel"]}">']
            + [
                f'        <a href="{p}" hreflang="{c}" lang="{c}" title="{NAMES[c]}"'
                + (' aria-current="true"' if c == code else "")
                + f">{label}</a>"
                for c, p, label in LANGS
            ]
            + ["      </nav>"]
        )
        og_alt = "\n".join(
            f'  <meta property="og:locale:alternate" content="{texts[c]["ogLocale"]}" />' for c, _, _ in LANGS if c != code
        )
        page = render(
            template,
            {**texts[code], "lang": code, "url": SITE + path, "alternates": alternates, "ogAlternates": og_alt, "langSwitch": switch},
        )
        out = ROOT / path.strip("/") / "index.html"
        out.parent.mkdir(exist_ok=True)
        out.write_text(page, encoding="utf-8", newline="\n")
        print("écrit", out.relative_to(ROOT))

    today = datetime.date.today().isoformat()
    links = "\n".join(f'    <xhtml:link rel="alternate" hreflang="{c}" href="{SITE}{p}" />' for c, p, _ in LANGS)
    urls = "\n".join(f"  <url>\n    <loc>{SITE}{p}</loc>\n    <lastmod>{today}</lastmod>\n{links}\n  </url>" for _, p, _ in LANGS)
    (ROOT / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
        f"{urls}\n</urlset>\n",
        encoding="utf-8",
        newline="\n",
    )
    print("écrit sitemap.xml")


if __name__ == "__main__":
    build()
