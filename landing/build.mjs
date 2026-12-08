// Builds the landing page: draws the Tickies with the app's own art (src/ticky/art.ts) and
// fills each {{key}} in template.html with one. Output: landing/dist/index.html
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

// no ground shadow: the page draws its own floor
const draw = (mood, tone, label = "", face, outfit) =>
  tickySvg(mood, tone, label, face, undefined, false, outfit).replace(/<ellipse cx="60" cy="134"[^>]*\/>/, "");

const art = {
  // the nine moods
  boom: draw("boom", "up"), cheer: draw("cheer", "up"), happy: draw("happy", "up"), good: draw("good", "up"),
  calm: draw("calm", "flat"), sulky: draw("sulky", "down"), sad: draw("sad", "down"), melt: draw("melt", "down"),
  blast: draw("blast", "down"),
  // 비상: siren on the head, megaphone in hand
  alarm: draw("alarm", "up", "사이렌을 들고 비상을 외치는 티키"),
  // claw prize and the runner's crash
  gift: draw("cheer", "up", "", undefined, { body: "gift" }),
  dizzy: draw("sad", "down", "", "dizzy"),
  // the walkers on the hero taskbar and in the scenes
  w1: draw("melt", "down", "생일 안경 쓴 티키", undefined, { face: "cake" }),
  w2: draw("calm", "up", "트리 옷 입은 티키", undefined, { body: "tree", face: "star" }),
  w3: draw("sulky", "down", "시무룩한 티키"),
  w4: draw("sulky", "down", "루돌프 뿔 쓴 티키", undefined, { head: "antlers", neck: "scarf" }),
  w5: draw("good", "up", "붕어빵 탈 쓴 티키", undefined, { head: "bungeo" }),
  // the one at the end
  endtk: draw("good", "up", "존버 머리띠 한 티키", undefined, { head: "jonber" }),
  // the app's corner logo, sitting in the taskbar tray
  logo: `<img src="data:image/svg+xml;base64,${readFileSync(join(here, "../design/ticky-logo.svg")).toString("base64")}" alt="">`,
};

const html = readFileSync(join(here, "template.html"), "utf8").replace(/\{\{(\w+)\}\}/g, (_, k) => {
  if (!art[k]) throw new Error("no art for {{" + k + "}}");
  return art[k];
});
mkdirSync(join(here, "dist"), { recursive: true });
writeFileSync(join(here, "dist/index.html"), html);
// the link preview picture (og:image), the tab icon (the app's logo) and the files in public/ (icons, robots.txt, sitemap.xml)
copyFileSync(join(here, "og.png"), join(here, "dist/og.png"));
// the privacy policy (/privacy), a plain page of its own
copyFileSync(join(here, "privacy.html"), join(here, "dist/privacy.html"));
copyFileSync(join(here, "../design/ticky-logo.svg"), join(here, "dist/favicon.svg"));
for (const f of readdirSync(join(here, "public"))) copyFileSync(join(here, "public", f), join(here, "dist", f));
console.log("landing/dist/index.html", html.length);
