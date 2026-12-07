// Builds a release and gets the files for GitHub Releases ready:
//   src-tauri/target/release/bundle/upload/ticky-setup.exe   the installer (fixed name, so the
//                                                            landing page's /download always finds it)
//   src-tauri/target/release/bundle/upload/latest.json       what the app's updater reads
// The updater only trusts files signed with the private key, kept outside the repo at
// ~/.tauri/ticky.key (or TAURI_SIGNING_PRIVATE_KEY). Losing it means no more automatic updates.
// Run: npm run release
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const conf = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));
const version = conf.version;

const env = { ...process.env };
if (!env.TAURI_SIGNING_PRIVATE_KEY) {
  const keyFile = join(homedir(), ".tauri", "ticky.key");
  if (!existsSync(keyFile)) throw new Error("서명 키가 없어요: " + keyFile);
  env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(keyFile, "utf8");
}
env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= "";

execSync("npm run tauri build", { cwd: root, env, stdio: "inherit" });

const nsis = join(root, "src-tauri/target/release/bundle/nsis");
const setup = join(nsis, `ticky_${version}_x64-setup.exe`);
const signature = readFileSync(setup + ".sig", "utf8").trim();

const out = join(root, "src-tauri/target/release/bundle/upload");
mkdirSync(out, { recursive: true });
copyFileSync(setup, join(out, "ticky-setup.exe"));
writeFileSync(join(out, "latest.json"), JSON.stringify({
  version,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      url: `https://github.com/hyunglee2/ticky/releases/download/v${version}/ticky-setup.exe`,
    },
  },
}, null, 2) + "\n");

console.log(`\nv${version} 준비 완료: ${out}`);
console.log("GitHub에 v" + version + " 릴리스를 만들고 ticky-setup.exe와 latest.json을 올리세요.");
