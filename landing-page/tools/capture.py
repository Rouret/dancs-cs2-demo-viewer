"""Captures de la landing : screenshots du viewer + clips webm du canvas de la carte.

Prérequis : le viewer web tourne sur http://localhost:1420 (npm run dev dans app/).
    python landing-page/tools/capture.py
"""
import base64
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = next((a for a in sys.argv[1:] if a.startswith("http")), None) or "http://localhost:1420"
OUT = Path(__file__).resolve().parent.parent / "assets"
OUT.mkdir(exist_ok=True)

# Enregistre le plus grand canvas de la page (la carte) via MediaRecorder.
RECORD_JS = """async (ms) => {
  const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 1_100_000 });
  const parts = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const done = new Promise((r) => (rec.onstop = r));
  rec.start();
  await new Promise((r) => setTimeout(r, ms));
  rec.stop();
  await done;
  const buf = await new Blob(parts).arrayBuffer();
  let s = '';
  const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}"""


def open_viewer(page, round_no):
    page.goto(URL)
    page.get_by_role("button", name="Ouvrir une démo").click()
    page.get_by_title("Lecture / pause (Espace)").wait_for()
    page.locator(f'button[title^="Round {round_no} :"]').first.click()
    page.wait_for_timeout(1500)


def seek(page, seconds):
    for _ in range(seconds // 5):
        page.get_by_title("+5 s (→)").click()
    page.wait_for_timeout(600)


def toggle(page, title_start):
    page.locator(f'button[title^="{title_start}"], button:text-is("{title_start}")').first.click()
    page.wait_for_timeout(500)


def shot(page, name):
    page.mouse.move(0, 0)
    page.screenshot(path=str(OUT / f"{name}.png"))
    print("png", name)


def record(page, name, ms):
    data = base64.b64decode(page.evaluate(RECORD_JS, ms))
    (OUT / f"{name}.webm").write_bytes(data)
    print("webm", name, f"{len(data) / 1e6:.1f} Mo")


def play(page, speed="×2"):
    page.get_by_role("button", name=speed, exact=True).click()
    page.get_by_title("Lecture / pause (Espace)").click()


with sync_playwright() as p:
    browser = p.chromium.launch()

    # --- screenshots (2x pour la netteté) ; --clips pour ne refaire que les vidéos ---
    if "--clips" not in sys.argv:
        page = browser.new_page(viewport={"width": 1600, "height": 960}, device_scale_factor=2)
        open_viewer(page, 9)
        seek(page, 45)
        shot(page, "viewer-2d")
        toggle(page, "Vision (V)")
        shot(page, "viewer-vision")
        toggle(page, "Vision (V)")
        toggle(page, "Sons (S)")
        shot(page, "viewer-sons")
        toggle(page, "Sons (S)")
        toggle(page, "Stats joueurs")
        page.wait_for_timeout(500)
        shot(page, "viewer-stats")
        toggle(page, "3D")
        page.wait_for_timeout(3500)
        shot(page, "viewer-3d")
        toggle(page, "Match")
        page.wait_for_timeout(1500)
        shot(page, "match")
        page.close()

    # --- clips vidéo (canvas seul, pour les fonds) ---
    # (nom, round, avance en s, boutons à activer, durée en ms) ; un contexte neuf par clip
    for name, rnd, at, toggles, ms in [
        ("clip-vision", 13, 30, ["Vision (V)"], 10000),
    ]:
        ctx = browser.new_context(viewport={"width": 1600, "height": 960}, device_scale_factor=1)
        page = ctx.new_page()
        open_viewer(page, rnd)
        seek(page, at)
        for t in toggles:
            toggle(page, t)
        page.wait_for_timeout(2500)
        play(page)
        record(page, name, ms)
        ctx.close()
    browser.close()
