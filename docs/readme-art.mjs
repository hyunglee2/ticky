// Draws the README pictures with the app's own art (src/ticky/art.ts):
//   docs/street.svg  Tickies walking along a taskbar (animated)
//   docs/moods.svg   the nine moods in a row
// Run: node docs/readme-art.mjs
import { build } from "esbuild";
import { writeFileSync } from "node:fs";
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

/* street: each Ticky walks from left to right and comes round again. Its walk cycle follows the
   app's: step time from the ground speed, half a stride so the planted foot doesn't slide. */
{
  const W = 880, H = 180, BAR = 30, SIZE = 84, SCALE = SIZE / 120;
  const walkers = [
    { mood: "good", tone: "up", name: "KODEX 200", pct: "+1.25%", outfit: { head: "bungeo" }, speed: 52, start: 0.05 },
    { mood: "calm", tone: "up", name: "SK하이닉스", pct: "+0.40%", outfit: { body: "tree", face: "star" }, speed: 44, start: 0.32 },
    { mood: "sulky", tone: "down", name: "GGLL", pct: "−0.57%", outfit: { head: "antlers", neck: "scarf" }, speed: 34, start: 0.58 },
    { mood: "cheer", tone: "up", name: "NVDA", pct: "+6.80%", speed: 72, start: 0.82 },
  ];
  const span = W + 160; // off the left edge to off the right edge
  let css = "", body = "";
  walkers.forEach((k, i) => {
    const step = Math.min(0.8, Math.max(0.25, 0.45 * Math.sqrt(22 / k.speed)));
    const half = (k.speed * step) / 4 / SCALE;
    const dur = span / k.speed;
    css += `.w${i}{animation:go ${dur.toFixed(2)}s linear ${(-dur * k.start).toFixed(2)}s infinite}
.w${i} .foot{animation:foot ${step.toFixed(3)}s linear infinite;--half:${half.toFixed(2)}px}
.w${i} .foot-r{animation-delay:-${(step / 2).toFixed(3)}s}
.w${i} .upper{animation:stride ${step.toFixed(3)}s ease-in-out infinite}
.w${i} .wick{animation:trail ${step.toFixed(3)}s ease-in-out infinite}
`;
    const color = k.tone === "up" ? "#f04452" : "#3182f6";
    const label = `<text x="${SIZE / 2}" y="${SIZE * 136 / 120 + 19}" text-anchor="middle" class="tag">${k.name} <tspan fill="${color}" font-weight="700">${k.pct}</tspan></text>`;
    body += `<g class="w${i}"><g transform="translate(0 ${H - BAR - SIZE * 136 / 120})">${place(draw(k.mood, k.tone, "", k.outfit), 0, 0, SIZE)}${label}</g></g>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<style>
svg{${COLORS}}
.tag{font:600 12.5px ${FONT};fill:#1f1f1f}
.upper{transform-origin:60px 124px}
.wick{transform-box:fill-box;transform-origin:20% 100%}
svg svg > g{animation:none}
@keyframes go{from{transform:translateX(-120px)}to{transform:translateX(${W + 40}px)}}
@keyframes foot{0%{transform:translate(var(--half),0)}50%{transform:translate(calc(var(--half)*-1),0)}62%{transform:translate(calc(var(--half)*-0.7),-4px)}88%{transform:translate(calc(var(--half)*0.7),-4px)}100%{transform:translate(var(--half),0)}}
@keyframes stride{0%,50%,100%{transform:translateY(0) rotate(3deg)}25%,75%{transform:translateY(-2.5px) rotate(4.5deg)}}
@keyframes trail{0%,50%,100%{transform:rotate(-9deg)}25%,75%{transform:rotate(-3deg)}}
${css}@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>
<rect width="${W}" height="${H}" rx="18" fill="#fff" stroke="#1f1f1f" stroke-width="2.5"/>
<rect x="1.25" y="${H - BAR}" width="${W - 2.5}" height="${BAR - 1.25}" fill="#f6f7fa"/>
<path d="M1.25 ${H - BAR}H${W - 1.25}" stroke="#dcdfe6" stroke-width="1.5"/>
<svg x="0" y="0" width="${W}" height="${H}"><clipPath id="c"><rect width="${W}" height="${H}" rx="18"/></clipPath><g clip-path="url(#c)">${body}</g></svg>
<rect width="${W}" height="${H}" rx="18" fill="none" stroke="#1f1f1f" stroke-width="2.5"/>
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
console.log("docs/street.svg, docs/moods.svg");
