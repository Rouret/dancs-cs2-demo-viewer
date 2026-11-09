// Replay du round 8 de Vitality–MAGIC (données réelles exportées par tools/export_round.py) sur le radar de Mirage.
// Dans le héros, le round entier tourne en boucle à ×4 (temps réel si les animations sont réduites).
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ROUND_S = 115; // durée d'un round CS2 après le freeze time
const AMBIENT_SPEED = calm ? 1 : 4; // animations réduites : la boucle du haut joue en temps réel
const COL = { CT: "#62b8ff", T: "#ffb547" };
const WEAPONS = { awp: "AWP", m4a1_silencer: "M4A1-S", ak47: "AK-47", m4a1: "M4A4", deagle: "Deagle" };

const canvas = document.getElementById("replay");
const radarBox = canvas.closest(".radar");
const ctx = canvas.getContext("2d");
const hud = Object.fromEntries([...document.querySelectorAll("[data-hud]")].map((el) => [el.dataset.hud, el]));

let data, radarImg, deaths;
const icons = {};
let t = 0;
let visible = true;
let last = performance.now();
let paused = false;

// Chiffres en volets : seuls les caractères qui changent basculent.
function flap(el, text) {
  const old = el.dataset.v ?? el.textContent;
  if (old === text) return;
  el.dataset.v = text;
  el.innerHTML = [...text].map((c, i) => (c === old[i] ? c : `<span class="flap" style="--i:${i}">${c}</span>`)).join("");
}

const clock = (s) => {
  const r = Math.max(0, Math.ceil(ROUND_S - s));
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
};

function posAt(s, time) {
  const f = Math.max(0, Math.min(data.frames.length - 1, time * data.hz));
  const i = Math.floor(f);
  const j = Math.min(data.frames.length - 1, i + 1);
  const a = f - i;
  const A = data.frames[i];
  const B = data.frames[j];
  const k = s * 3;
  if (!A[k + 2]) return null;
  const b = B[k + 2] ? a : 0;
  return [A[k] + (B[k] - A[k]) * b, A[k + 1] + (B[k + 1] - A[k + 1]) * b];
}

// État à cet instant (2 par seconde) : [vie, argent, arme en main, utilitaires]
const stateAt = (time) => data.state[Math.min(data.state.length - 1, Math.max(0, Math.floor(time * data.stHz)))];

function draw() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const cw = Math.round(canvas.clientWidth * dpr);
  const ch = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  // le contenu de Mirage tient dans un carré de 960 unités : on le cadre au centre
  const view = { x: 40, y: 30, w: 960 };
  const k = Math.min(cw, ch) / view.w;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  ctx.setTransform(k, 0, 0, k, (cw - view.w * k) / 2 - view.x * k, (ch - view.w * k) / 2 - view.y * k);
  ctx.globalAlpha = 0.62;
  ctx.drawImage(radarImg, 0, 0, 1024, 1024);
  ctx.globalAlpha = 1;

  // grenades actives
  for (const g of data.nades) {
    if (t < g.t || t > g.e + (g.k === "smoke" || g.k === "molotov" ? 0 : 0.7)) continue;
    const [x, y] = g.p;
    ctx.beginPath();
    if (g.k === "smoke") {
      ctx.arc(x, y, 29, 0, 7);
      ctx.fillStyle = "rgba(213,219,227,0.34)";
      ctx.fill();
      ctx.strokeStyle = "rgba(213,219,227,0.6)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else if (g.k === "molotov") {
      ctx.arc(x, y, 24, 0, 7);
      ctx.fillStyle = "rgba(255,138,42,0.32)";
      ctx.fill();
    } else {
      const p = (t - g.t) / 0.7;
      ctx.arc(x, y, 10 + p * 26, 0, 7);
      ctx.strokeStyle = `rgba(255,255,255,${0.7 * (1 - p)})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // traînées des 3 dernières secondes
  ctx.lineCap = "round";
  data.players.forEach((p, s) => {
    ctx.beginPath();
    let started = false;
    for (let dt = 3; dt >= 0; dt -= 0.25) {
      const q = posAt(s, Math.max(0, t - dt));
      if (!q) continue;
      started ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]);
      started = true;
    }
    ctx.strokeStyle = COL[p.side] + "55";
    ctx.lineWidth = 3;
    ctx.stroke();
  });

  // kills récents : trait du tireur à la victime, en pointillé à travers une smoke
  let feed = null;
  for (const kl of data.kills) {
    const age = t - kl.t;
    if (age < 0) continue;
    feed = kl;
    if (age > 2.4) continue;
    const a = posAt(kl.a, kl.t);
    const v = deaths[kl.v];
    if (!a || !v) continue;
    ctx.beginPath();
    ctx.setLineDash(kl.smoke ? [7, 6] : []);
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(v[0], v[1]);
    ctx.strokeStyle = `rgba(255,93,93,${1 - age / 2.4})`;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // joueurs : point, puis comme dans l'app le pseudo et dessous l'arme en main suivie du stuff
  const alive = { CT: 0, T: 0 };
  const unit = view.w / (Math.min(cw, ch) / dpr); // unités radar par pixel écran
  const fs = Math.max(16, 10.5 * unit);
  const r = Math.max(9, 4.5 * unit);
  const ih = fs * 0.95; // hauteur des icônes
  const st = stateAt(t);
  ctx.font = `600 ${fs}px Inter, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const placed = [];
  const hit = (b) => placed.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);

  data.players.forEach((p, s) => {
    const q = posAt(s, t);
    if (!q) {
      const d = deaths[s];
      if (d && t >= d.t) {
        ctx.strokeStyle = "#8a95a4";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(d[0] - 7, d[1] - 7);
        ctx.lineTo(d[0] + 7, d[1] + 7);
        ctx.moveTo(d[0] + 7, d[1] - 7);
        ctx.lineTo(d[0] - 7, d[1] + 7);
        ctx.stroke();
      }
      return;
    }
    alive[p.side]++;
    ctx.beginPath();
    ctx.arc(q[0], q[1], r, 0, 7);
    ctx.fillStyle = COL[p.side];
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#080a0e";
    ctx.stroke();

    // bloc étiquette : pseudo + ligne d'icônes (arme en main, puis utilitaires plus discrets)
    const [, , hand, utils] = st[s];
    const gear = [hand, ...utils].map((n, i) => ({ img: icons[n], util: i > 0 })).filter((g) => g.img);
    const gw = gear.reduce((w, g) => w + ih * ((g.img.naturalWidth / g.img.naturalHeight || 1)) * (g.util ? 0.8 : 1) + ih * 0.3, 0);
    const nw = ctx.measureText(p.name).width;
    const w = Math.max(nw, gw);
    const h = fs + 4 + ih;
    const options = [
      { x: q[0] - w / 2, y: q[1] + r + 3 },
      { x: q[0] - w / 2, y: q[1] - r - 3 - h },
      { x: q[0] + r + 5, y: q[1] - h / 2 },
      { x: q[0] - r - 5 - w, y: q[1] - h / 2 },
    ].map((o) => ({ ...o, w, h }));
    const box = options.find((o) => !hit(o)) ?? options[0];
    placed.push(box);
    const cx = box.x + w / 2;
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#080a0e";
    ctx.strokeText(p.name, cx, box.y + fs / 2);
    ctx.fillStyle = "#e8ecf1";
    ctx.fillText(p.name, cx, box.y + fs / 2);
    let gx = cx - gw / 2;
    for (const g of gear) {
      const gh = g.util ? ih * 0.8 : ih;
      const gwi = gh * ((g.img.naturalWidth / g.img.naturalHeight || 1));
      ctx.globalAlpha = g.util ? 0.7 : 0.95;
      ctx.drawImage(g.img, gx, box.y + fs + 4 + (ih - gh), gwi, gh);
      gx += gwi + ih * 0.3;
    }
    ctx.globalAlpha = 1;
  });

  // à ×4, l'horloge change trop vite pour basculer : texte direct
  if (hud.clock.dataset.v !== clock(t)) hud.clock.textContent = hud.clock.dataset.v = clock(t);
  flap(hud.ct, String(alive.CT));
  flap(hud.t, String(alive.T));
  const line = feed
    ? `<span class="${data.players[feed.a].side.toLowerCase()}">${data.players[feed.a].name}</span> ${WEAPONS[feed.w] ?? feed.w} <span class="${data.players[feed.v].side.toLowerCase()}">${data.players[feed.v].name}</span>${feed.smoke ? ` – ${hud.feed.dataset.smoke}` : ""}`
    : "";
  if (hud.feed.dataset.v !== line) hud.feed.innerHTML = hud.feed.dataset.v = line;
}

// Le round tourne en boucle ; hors de l'écran, rien n'est dessiné et le temps ne bouge pas.
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (visible) {
    if (!paused) t = (t + dt * AMBIENT_SPEED) % ROUND_S;
    draw();
  }
  requestAnimationFrame(loop);
}

const loadImage = (src) =>
  new Promise((ok, ko) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = ko;
    im.src = src;
  });

async function start() {
  try {
    const [json, img] = await Promise.all([
      fetch("/assets/round.json").then((res) => {
        if (!res.ok) throw new Error(res.status);
        return res.json();
      }),
      loadImage("/assets/radar-de_mirage.webp"),
    ]);
    data = json;
    radarImg = img;
  } catch {
    return; // l'image fixe du radar reste affichée
  }
  // icônes du jeu (arme en main, utilitaires) : une icône manquante n'empêche pas le replay
  const names = new Set(data.state.flatMap((row) => row.flatMap(([, , hand, utils]) => [hand, ...utils])).filter(Boolean));
  await Promise.all([...names].map((n) => loadImage(`/assets/icons/${n}.svg`).then((im) => (icons[n] = im)).catch(() => {})));

  // position de mort de chaque joueur : dernière image où il est en vie
  deaths = data.players.map((_, s) => {
    for (let f = 1; f < data.frames.length; f++) {
      if (data.frames[f - 1][s * 3 + 2] && !data.frames[f][s * 3 + 2]) {
        const row = data.frames[f - 1];
        return Object.assign([row[s * 3], row[s * 3 + 1]], { t: f / data.hz });
      }
    }
    return null;
  });

  // la boucle du haut joue seule : un bouton permet de l'arrêter (WCAG 2.2.2)
  const btn = radarBox.querySelector(".play");
  btn.addEventListener("click", () => {
    paused = !paused;
    btn.textContent = paused ? btn.dataset.play : btn.dataset.pause;
    btn.setAttribute("aria-pressed", String(paused));
  });
  document.documentElement.classList.add("js-replay");
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(radarBox);
  requestAnimationFrame(loop);
}
start();

// Vidéo de la vision : jouée seulement à l'écran ; animations réduites : le poster reste.
const videos = new IntersectionObserver(
  (entries) => {
    for (const { target: v, isIntersecting } of entries) {
      if (isIntersecting && !calm) v.play().catch(() => {});
      else v.pause();
    }
  },
  { threshold: 0.2 }
);
document.querySelectorAll("video").forEach((v) => videos.observe(v));
