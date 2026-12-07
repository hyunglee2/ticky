// Draws the README pictures with the app's own art (src/ticky/art.ts):
//   docs/street.svg  the landing hero: Tickies wandering and talking on a taskbar (animated)
//   docs/moods.svg   the nine moods in a row
// Run: node docs/readme-art.mjs
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bundled = await build({
  entryPoints: [join(here, "../src/ticky/art.ts")],
  bundle: true, format: "cjs", platform: "node", write: false, logLevel: "error",
});
const mod = { exports: {} };
new Function("module", "exports", "require", bundled.outputFiles[0].text)(mod, mod.exports, () => ({}));
const { tickySvg } = mod.exports;
const draw = (mood, tone, label = "", outfit) =>
  tickySvg(mood, tone, label, undefined, undefined, false, outfit).replace(/<ellipse cx="60" cy="134"[^>]*\/>/, "");
// a Ticky drawn at (x, y) with size w; its own viewBox is 120 x 140
const place = (svg, x, y, w) => svg.replace("<svg ", `<svg x="${x}" y="${y}" width="${w}" height="${(w * 140) / 120}" `);

const COLORS = `--ink:#1f1f1f;--up:#f04452;--down:#3182f6;--flat:#c9c1b4;--up-lid:#c9303d;--down-lid:#2266d0;--flat-lid:#a69d8f;--yellow:#ffe27a;--pink:#ffb3cf;--mint:#9fdcc0;--sky:#a9c8f7;`;
const FONT = `"Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif`;

/* street: the landing page's hero in one picture. Tickies on a taskbar wander back and forth, each
   in its own lane so the name tags don't pile up, stop, say something and turn round; 대성통곡
   melts on the spot. The walk cycle follows the app's:
   step time from the ground speed, half a stride so the planted foot doesn't slide. */
{
  const W = 880, H = 220, BAR = 48, SIZE = 84, SCALE = SIZE / 120;
  const ART_H = (SIZE * 140) / 120;
  const FEET = H - BAR - 20; // where the feet stand: the name tag sits under them, above the taskbar
  const walkers = [
    { k: "w1", mood: "melt", tone: "down", name: "SOXL", pct: "−7.23%", pre: true, outfit: { face: "cake" }, speed: 0, a: 26, lines: ["녹는다...", "바닥이 어디야"] },
    { k: "w2", mood: "calm", tone: "up", name: "SK하이닉스", pct: "+0.40%", outfit: { body: "tree", face: "star" }, speed: 44, a: 165, b: 300, lines: ["노잼", "오늘도 제자리"] },
    { k: "w4", mood: "sulky", tone: "down", name: "GGLL", pct: "−0.57%", pre: true, outfit: { head: "antlers", neck: "scarf" }, speed: 34, a: 440, b: 565, lines: ["하...", "ㄱㅊㄱㅊ"] },
    { k: "w5", mood: "good", tone: "up", name: "KODEX 200", pct: "+1.25%", outfit: { head: "bungeo" }, speed: 52, a: 760, b: 695, lines: ["그린그린", "히히 재밌당"] },
  ];

  // the speech bubbles are in Gaegu, the landing page's hand font: embed only the pieces of it these lines use
  const used = new Set(walkers.flatMap((w) => w.lines).join(""));
  const fontCss = readFileSync(join(here, "../node_modules/@fontsource/gaegu/700.css"), "utf8");
  let fontFaces = "";
  for (const block of fontCss.split("@font-face").slice(1)) {
    const file = block.match(/url\(\.\/files\/([^)]+\.woff2)\)/)[1];
    const range = block.match(/unicode-range:\s*([^;]+);/)[1];
    const inRange = (c) => range.split(",").some((r) => {
      const [lo, hi = lo] = r.trim().replace(/^U\+/i, "").split("-").map((h) => parseInt(h, 16));
      return c >= lo && c <= hi;
    });
    if ([...used].some((ch) => inRange(ch.codePointAt(0)))) {
      const data = readFileSync(join(here, "../node_modules/@fontsource/gaegu/files", file)).toString("base64");
      fontFaces += `@font-face{font-family:Gaegu;font-weight:700;src:url(data:font/woff2;base64,${data}) format("woff2");unicode-range:${range}}\n`;
    }
  }

  // a word's width, near enough to size the bubbles and tags
  const textW = (s, px) => [...s].reduce((n, ch) => n + (/[가-힣ㄱ-ㅎ]/.test(ch) ? px * 0.92 : ch === " " ? px * 0.3 : px * 0.62), 0);
  const pct = (t, T) => ((t / T) * 100).toFixed(3) + "%";
  const jump = (t, T, before, after) => `${pct(Math.max(0, t - 0.001), T)}{${before}}${pct(t, T)}{${after}}`;

  let css = "", body = "";
  walkers.forEach((w, i) => {
    const art = (cls) => place(draw(w.mood, w.tone, "", w.outfit), 0, 0, SIZE).replace("<svg ", `<svg class="${cls}" `);
    // the route, as walks and rests: a → b, rest and talk, turn, b → a, rest and talk, turn
    const segs = [];
    if (w.speed) {
      const d = Math.abs(w.b - w.a) / w.speed;
      segs.push({ walk: true, x0: w.a, x1: w.b, dur: d }, { walk: false, x: w.b, dur: 3.2, say: 0 });
      segs.push({ walk: true, x0: w.b, x1: w.a, dur: d }, { walk: false, x: w.a, dur: 2.6, say: 1 });
    } else {
      segs.push({ walk: false, x: w.a, dur: 5, say: null }, { walk: false, x: w.a, dur: 3, say: 0 }, { walk: false, x: w.a, dur: 5, say: null }, { walk: false, x: w.a, dur: 3, say: 1 });
    }
    const T = segs.reduce((n, s) => n + s.dur, 0);
    const dir0 = w.speed && w.b < w.a ? -1 : 1;
    let move = "", flip = "", walkOn = "", sayKf = ["", ""], t = 0;
    const flipOf = (d) => `transform:scaleX(${d})`;
    move += `0%{transform:translateX(${segs[0].x0 ?? segs[0].x}px)}`;
    flip += `0%{${flipOf(dir0)}}`;
    walkOn += `0%{opacity:${segs[0].walk ? 1 : 0}}`;
    sayKf = sayKf.map(() => "0%{opacity:0}");
    let dir = dir0;
    segs.forEach((s, n) => {
      const end = t + s.dur;
      if (s.walk) move += `${pct(end, T)}{transform:translateX(${s.x1}px)}`;
      else move += `${pct(end, T)}{transform:translateX(${s.x}px)}`;
      const next = segs[(n + 1) % segs.length];
      if (end < T) {
        walkOn += jump(end, T, `opacity:${s.walk ? 1 : 0}`, `opacity:${next.walk ? 1 : 0}`);
        if (!s.walk && w.speed) { flip += jump(end, T, flipOf(dir), flipOf(-dir)); dir = -dir; }
      }
      if (!s.walk && s.say !== null) {
        const on = t + 0.25, off = end - 0.35;
        sayKf[s.say] += jump(on, T, "opacity:0", "opacity:1") + jump(off, T, "opacity:1", "opacity:0");
      }
      t = end;
    });
    walkOn += `100%{opacity:${segs[segs.length - 1].walk ? 1 : 0}}`;
    flip += `100%{${flipOf(w.speed ? dir : 1)}}`;
    sayKf = sayKf.map((k) => k + "100%{opacity:0}");

    const step = w.speed ? Math.min(0.8, Math.max(0.25, 0.45 * Math.sqrt(22 / w.speed))) : 0.5;
    const half = (w.speed * step) / 4 / SCALE;
    css += `.m${i}{animation:m${i} ${T.toFixed(2)}s linear -${((i * 3.1) % T).toFixed(2)}s infinite}@keyframes m${i}{${move}}
.f${i}{animation:f${i} ${T.toFixed(2)}s linear -${((i * 3.1) % T).toFixed(2)}s infinite}@keyframes f${i}{${flip}}
.on${i}{animation:on${i} ${T.toFixed(2)}s linear -${((i * 3.1) % T).toFixed(2)}s infinite}@keyframes on${i}{${walkOn}}
.off${i}{animation:off${i} ${T.toFixed(2)}s linear -${((i * 3.1) % T).toFixed(2)}s infinite}@keyframes off${i}{${walkOn.replace(/opacity:1/g, "opacity:X").replace(/opacity:0/g, "opacity:1").replace(/opacity:X/g, "opacity:0")}}
.sa${i}{animation:sa${i} ${T.toFixed(2)}s linear -${((i * 3.1) % T).toFixed(2)}s infinite}@keyframes sa${i}{${sayKf[0]}}
.sb${i}{animation:sb${i} ${T.toFixed(2)}s linear -${((i * 3.1) % T).toFixed(2)}s infinite}@keyframes sb${i}{${sayKf[1]}}
.on${i} .foot{animation:foot ${step.toFixed(3)}s linear infinite;--half:${half.toFixed(2)}px}
.on${i} .foot-r{animation-delay:-${(step / 2).toFixed(3)}s}
.on${i} .upper{animation:stride ${step.toFixed(3)}s ease-in-out infinite}
.on${i} .wick{animation:trail ${step.toFixed(3)}s ease-in-out infinite}
`;
    // speech bubbles, above the head, never mirrored
    const bubble = (text, cls) => {
      const bw = textW(text, 18) + 24, bh = 30, bx = SIZE / 2 - bw / 2, by = -bh - 4;
      return `<g class="${cls}"><path d="M${SIZE / 2 - 5} ${by + bh - 1}l5 7l5 -7" fill="#fff" stroke="#1f1f1f" stroke-width="2" stroke-linejoin="round"/>` +
        `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="14" fill="#fff" stroke="#1f1f1f" stroke-width="2"/>` +
        `<path d="M${SIZE / 2 - 4} ${by + bh - 1}h8" stroke="#fff" stroke-width="3"/>` +
        `<text x="${SIZE / 2}" y="${by + 21}" text-anchor="middle" class="say">${text}</text></g>`;
    };
    // the name tag under the feet
    const tagText = `${w.name} ${w.pct}`;
    const tw = textW(tagText, 12.5) + 16 + (w.pre ? 30 : 0);
    const color = w.tone === "up" ? "#f04452" : "#3182f6";
    let tag = `<rect x="${SIZE / 2 - tw / 2}" y="${ART_H - 1}" width="${tw}" height="19" rx="8" fill="#fff" fill-opacity="0.92"/>` +
      `<text x="${SIZE / 2 - tw / 2 + 8}" y="${ART_H + 13}" class="tag">${w.name} <tspan fill="${color}" font-weight="600">${w.pct}</tspan></text>`;
    if (w.pre) {
      const px = SIZE / 2 + tw / 2 - 34;
      tag += `<rect x="${px}" y="${ART_H + 2}" width="27" height="13" rx="5" fill="#8a8378"/><text x="${px + 13.5}" y="${ART_H + 12}" text-anchor="middle" class="pre">장전</text>`;
    }
    body += `<g class="m${i}"><g transform="translate(0 ${FEET - (SIZE * 136) / 120})">` +
      `<g class="f${i} flip">${w.speed ? `<g class="on${i}">${art("walking")}</g>` : ""}<g class="${w.speed ? `off${i}` : ""}">${art("standing")}</g></g>` +
      tag + bubble(w.lines[0], `sa${i}`) + bubble(w.lines[1], `sb${i}`) + `</g></g>`;
  });

  // the taskbar: apps in the middle, a small Ticky and the clock in the tray
  const apps = [0, 1, 2, 3].map((n) => {
    const x = W / 2 - 64 + n * 34, y = H - BAR / 2 - 14;
    return n === 0
      ? `<g transform="translate(${x} ${y})"><rect x="4" y="4" width="9.5" height="9.5" rx="2" fill="#3182f6"/><rect x="14.5" y="4" width="9.5" height="9.5" rx="2" fill="#3182f6"/><rect x="4" y="14.5" width="9.5" height="9.5" rx="2" fill="#3182f6"/><rect x="14.5" y="14.5" width="9.5" height="9.5" rx="2" fill="#3182f6"/></g>`
      : `<rect x="${x}" y="${y}" width="28" height="28" rx="7" fill="#e4e7ee"/>`;
  }).join("");
  const icon = readFileSync(join(here, "../design/ticky-logo.svg")).toString("base64");
  const tray = `<image href="data:image/svg+xml;base64,${icon}" x="${W - 136}" y="${H - BAR / 2 - 12}" width="24" height="24"/>` +
    `<text x="${W - 18}" y="${H - BAR / 2 - 2}" text-anchor="end" class="clock">오후 2:47</text>` +
    `<text x="${W - 18}" y="${H - BAR / 2 + 13}" text-anchor="end" class="clock">2026-12-02</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<style>
${fontFaces}svg{${COLORS}}
.say{font:700 18px Gaegu,${FONT};fill:#1f1f1f}
.tag{font:500 12.5px ${FONT};fill:#1f1f1f}
.pre{font:600 9.5px ${FONT};fill:#fff}
.clock{font:400 12px ${FONT};fill:#4a4f57}
.flip{transform-box:fill-box;transform-origin:center}
.upper{transform-origin:60px 124px}
.wick{transform-box:fill-box;transform-origin:20% 100%}
.walking > g{animation:none}
.idle{animation:breathe 3.2s ease-in-out infinite;transform-origin:60px 132px}
.melt{animation:melt 2.8s ease-in-out infinite;transform-origin:60px 132px}
@keyframes breathe{0%,100%{transform:scale(1,1)}50%{transform:scale(1.02,0.97)}}
@keyframes melt{0%,100%{transform:scale(1,1)}50%{transform:scale(1.04,0.95)}}
@keyframes foot{0%{transform:translate(var(--half),0)}50%{transform:translate(calc(var(--half)*-1),0)}62%{transform:translate(calc(var(--half)*-0.7),-4px)}88%{transform:translate(calc(var(--half)*0.7),-4px)}100%{transform:translate(var(--half),0)}}
@keyframes stride{0%,50%,100%{transform:translateY(0) rotate(3deg)}25%,75%{transform:translateY(-2.5px) rotate(4.5deg)}}
@keyframes trail{0%,50%,100%{transform:rotate(-9deg)}25%,75%{transform:rotate(-3deg)}}
${css}@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>
<clipPath id="c"><rect width="${W}" height="${H}" rx="18"/></clipPath>
<g clip-path="url(#c)">
<rect width="${W}" height="${H}" fill="#fff"/>
${body}
<rect y="${H - BAR}" width="${W}" height="${BAR}" fill="#f6f7fa" fill-opacity="0.96"/>
<path d="M0 ${H - BAR}H${W}" stroke="#dcdfe6" stroke-width="1.5"/>
${apps}${tray}
</g>
<rect x="1.25" y="1.25" width="${W - 2.5}" height="${H - 2.5}" rx="17" fill="none" stroke="#1f1f1f" stroke-width="2.5"/>
</svg>
`;
  writeFileSync(join(here, "street.svg"), svg);
}

/* moods: the nine faces with their names and ranges */
{
  const moods = [
    ["boom", "up", "폭등", "+10%~"], ["cheer", "up", "환호", "+5~10%"], ["happy", "up", "신남", "+2~5%"],
    ["good", "up", "기분 좋음", "+0.5~2%"], ["calm", "flat", "평온", "±0.5%"], ["sulky", "down", "시무룩", "−0.5~2%"],
    ["sad", "down", "울상", "−2~5%"], ["melt", "down", "대성통곡", "−5~10%"], ["blast", "down", "폭락", "~−10%"],
  ];
  const CELL = 96, W = CELL * moods.length, SIZE = 70, H = 150;
  let body = "";
  moods.forEach(([m, tone, name, range], i) => {
    const x = i * CELL + (CELL - SIZE) / 2;
    body += place(draw(m, tone), x, 14, SIZE);
    body += `<text x="${i * CELL + CELL / 2}" y="118" text-anchor="middle" class="n">${name}</text>`;
    body += `<text x="${i * CELL + CELL / 2}" y="136" text-anchor="middle" class="r">${range}</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<style>
svg{${COLORS}}
.n{font:700 14px ${FONT};fill:#1f1f1f}
.r{font:500 11.5px ${FONT};fill:#6b6f76}
svg svg > g{animation:none}
</style>
${body}
</svg>
`;
  writeFileSync(join(here, "moods.svg"), svg);
}
/* outfits: a few of the costumes, each on its own Ticky */
{
  const looks = [
    ["happy", "up", "산타 모자", { head: "santa" }], ["cheer", "up", "왕관", { head: "crown" }],
    ["good", "up", "붕어빵 탈", { head: "bungeo" }], ["calm", "flat", "고양이 모자", { head: "cathat", neck: "scarf" }],
    ["happy", "up", "트리 옷", { body: "tree" }], ["calm", "flat", "군고구마 옷", { body: "goguma" }],
    ["good", "up", "하트 선글라스", { face: "heart" }], ["calm", "flat", "헤드셋", { head: "headset", neck: "necktie" }],
    ["sulky", "down", "존버 머리띠", { head: "jonber" }],
  ];
  const CELL = 96, W = CELL * looks.length, SIZE = 70, H = 140;
  let body = "";
  looks.forEach(([m, tone, name, outfit], i) => {
    body += place(draw(m, tone, name, outfit), i * CELL + (CELL - SIZE) / 2, 22, SIZE);
    body += `<text x="${i * CELL + CELL / 2}" y="126" text-anchor="middle" class="n">${name}</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<style>
svg{${COLORS}}
.n{font:700 13.5px ${FONT};fill:#1f1f1f}
svg svg > g{animation:none}
</style>
${body}
</svg>
`;
  writeFileSync(join(here, "outfits.svg"), svg);
}
console.log("docs/street.svg, docs/moods.svg, docs/outfits.svg");
