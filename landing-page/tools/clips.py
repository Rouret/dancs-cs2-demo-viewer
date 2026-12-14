"""Courtes vidéos de l'app : WebP animé pour le README (docs/media/) et MP4 1920x1080 pour X (output/clips/, hors git).

Prérequis : l'interface tourne (npm run dev dans app/), Microsoft Edge (encodeur H.264) et un export de démo :
    cargo run --release --bin probe -- <demo.dem> --export <dossier>     (plus <map>.mesh dans ce dossier, pour la 3D)
    python landing-page/tools/clips.py <dossier> [--url http://localhost:1420] [nom du clip...]

Démo des clips : vitality-vs-magic-m1-mirage (StarSeries Fall 2026), round 8, quadruple kill d'apEX.
L'horloge de la page avance image par image : la vidéo est fluide même si la capture est lente.
"""
import argparse
import base64
import io
import json
import struct
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FPS = 30
WEBP_FPS = 15
ROUND = 7  # index du round 8
# nom : (début en secondes après le freeze time, durée en secondes, calques, joueur suivi)
CLIPS = {
    "replay-2d": (51, 11, {}, None),
    "vision": (51, 11, {"vision": True}, None),
    "replay-3d": (51, 11, {"view3d": True, "tps": True}, "apEX"),
}

# Encode les images JPEG en H.264 ; renvoie l'avcC, les images encodées bout à bout, leurs tailles et les images clés.
ENCODE_JS = """async ([n, fps]) => {
  const chunks = [];
  let avcC, failed;
  const enc = new VideoEncoder({
    output: (c, meta) => {
      if (meta?.decoderConfig) avcC = new Uint8Array(meta.decoderConfig.description);
      const data = new Uint8Array(c.byteLength);
      c.copyTo(data);
      chunks.push({ data, key: c.type === 'key', ts: c.timestamp });
    },
    error: (e) => (failed = e),
  });
  enc.configure({ codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 12e6, framerate: fps, avc: { format: 'avc' } });
  for (let i = 0; i < n && !failed; i++) {
    const image = await createImageBitmap(await (await fetch(`/clip-frame/${i}`)).blob());
    const frame = new VideoFrame(image, { timestamp: Math.round((i * 1e6) / fps) });
    enc.encode(frame, { keyFrame: i % (2 * fps) === 0 });
    frame.close();
    image.close();
  }
  if (!failed) await enc.flush();
  if (failed) throw failed;
  if (chunks.some((c, i) => i && c.ts <= chunks[i - 1].ts)) throw new Error('reordered frames');
  const b64 = (parts) => new Promise((r) => {
    const f = new FileReader();
    f.onload = () => r(f.result.slice(f.result.indexOf(',') + 1));
    f.readAsDataURL(new Blob(parts));
  });
  return { avcC: await b64([avcC]), data: await b64(chunks.map((c) => c.data)),
    sizes: chunks.map((c) => c.data.length), keys: chunks.flatMap((c, i) => (c.key ? [i + 1] : [])) };
}"""


def box(kind: str, *parts: bytes) -> bytes:
    body = b"".join(parts)
    return struct.pack(">I4s", len(body) + 8, kind.encode()) + body


def u32(*n: int) -> bytes:
    return struct.pack(f">{len(n)}I", *n)


def mp4_file(avcc: bytes, data: bytes, sizes: list[int], keys: list[int], w: int = 1920, h: int = 1080) -> bytes:
    """MP4 d'une seule piste vidéo à FPS images/s, index en tête (non fragmenté : X l'exige)."""
    n = len(sizes)
    matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
    avc1 = box("avc1", bytes(6), struct.pack(">H", 1), bytes(16), struct.pack(">HH", w, h), u32(0x480000, 0x480000, 0),
               struct.pack(">H", 1), bytes(32), struct.pack(">Hh", 24, -1), box("avcC", avcc))

    def moov(offset: int) -> bytes:
        stbl = box("stbl", box("stsd", u32(0, 1), avc1), box("stts", u32(0, 1, n, 1)), box("stss", u32(0, len(keys), *keys)),
                   box("stsc", u32(0, 1, 1, n, 1)), box("stsz", u32(0, 0, n, *sizes)), box("stco", u32(0, 1, offset)))
        minf = box("minf", box("vmhd", u32(1, 0, 0)), box("dinf", box("dref", u32(0, 1), box("url ", u32(1)))), stbl)
        mdia = box("mdia", box("mdhd", u32(0, 0, 0, FPS, n, 0x55C40000)),
                   box("hdlr", u32(0, 0), b"vide", bytes(12), b"video\0"), minf)
        trak = box("trak", box("tkhd", u32(3, 0, 0, 1, 0, n), bytes(16), matrix, u32(w << 16, h << 16)), mdia)
        return box("moov", box("mvhd", u32(0, 0, 0, FPS, n, 0x10000, 0x01000000, 0, 0), matrix, bytes(24), u32(2)), trak)

    ftyp = box("ftyp", b"isom", u32(512), b"isomavc1mp41")
    return ftyp + moov(len(ftyp) + len(moov(0)) + 8) + box("mdat", data)


def capture(browser, url: str, demo: Path, info: dict, clip) -> list[bytes]:
    start, seconds, layers, follow = clip
    ctx = browser.new_context(viewport={"width": 1600, "height": 900}, device_scale_factor=1.2)
    page = ctx.new_page()

    def serve(route):
        f = demo / route.request.url.split("/")[-1]
        route.fulfill(path=f) if f.is_file() else route.fulfill(status=404)

    page.route("**/dev-demo/**", serve)
    page.add_init_script(f"localStorage.setItem('cs-viewer.layers', {json.dumps(json.dumps(layers))})")
    page.clock.install()
    page.goto(url)
    page.get_by_role("button", name="Open a demo").click()
    page.get_by_title("Play / pause (Space)").wait_for()
    rnd = info["rounds"][ROUND]
    tick = rnd["freezeEndTick"] + start * info["tickrate"]
    page.evaluate("async (r) => { await window.viewer.getState().setRound(r, 'start') }", ROUND)
    page.evaluate("(tick) => window.viewer.setState({ tick, playing: false })", tick)
    if follow:
        who = next(i for i, p in enumerate(info["players"]) if p["name"] == follow)
        page.evaluate("(selected) => window.viewer.setState({ selected })", who)
        page.keyboard.press("f")
    page.mouse.move(0, 0)
    page.wait_for_timeout(3000)  # icônes, maillage, vision
    page.clock.pause_at(page.evaluate("Date.now()") + 1000)
    page.evaluate("window.viewer.setState({ playing: true })")
    frames = []
    for i in range(seconds * FPS):
        page.clock.run_for(round((i + 1) * 1000 / FPS) - round(i * 1000 / FPS))
        frames.append(page.screenshot(type="jpeg", quality=95))
    ctx.close()
    return frames


def encode_mp4(browser, url: str, frames: list[bytes], out: Path) -> None:
    page = browser.new_page()
    page.route("**/clip-frame/*", lambda r: r.fulfill(body=frames[int(r.request.url.split("/")[-1])], content_type="image/jpeg"))
    page.goto(url)
    r = page.evaluate(ENCODE_JS, [len(frames), FPS])
    page.close()
    if len(r["sizes"]) != len(frames):
        raise SystemExit(f"{len(r['sizes'])} images encodées sur {len(frames)}")
    out.write_bytes(mp4_file(base64.b64decode(r["avcC"]), base64.b64decode(r["data"]), r["sizes"], r["keys"]))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("demo", type=Path)
    ap.add_argument("clips", nargs="*", metavar="clip", help=", ".join(CLIPS))
    ap.add_argument("--url", default="http://localhost:1420")
    a = ap.parse_args()
    info = json.loads((a.demo / "info.json").read_text(encoding="utf-8"))
    media, mp4 = ROOT / "docs/media", ROOT / "output/clips"
    media.mkdir(parents=True, exist_ok=True)
    mp4.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="msedge")
        for name in a.clips or CLIPS:
            frames = capture(browser, a.url, a.demo, info, CLIPS[name])
            encode_mp4(browser, a.url, frames, mp4 / f"{name}.mp4")
            small = [Image.open(io.BytesIO(f)).convert("RGB").resize((1280, 720), Image.LANCZOS) for f in frames[:: FPS // WEBP_FPS]]
            small[0].save(media / f"{name}.webp", save_all=True, append_images=small[1:], duration=round(1000 / WEBP_FPS), loop=0, quality=60, method=4)
            for f in (mp4 / f"{name}.mp4", media / f"{name}.webp"):
                print(f.relative_to(ROOT), f"{f.stat().st_size / 1e6:.1f} Mo")
        browser.close()


if __name__ == "__main__":
    main()
