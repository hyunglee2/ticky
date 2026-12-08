// Builds ticky for the Microsoft Store as an MSIX package. The Store signs it after review, so
// Store users never see the SmartScreen "unknown publisher" warning that ticky-setup.exe gets.
//   npm run store            src-tauri/target/release/msix/ticky_<version>_x64.msix, unsigned, to upload
//                            to Partner Center
//   npm run store -- --test  installs the same app on this PC straight from the folder, to try it
//                            first (needs Windows 설정 > 개발자용 > 개발자 모드)
// The Store build (cargo feature "store") doesn't update itself, since the Store does, and starts
// with Windows through the package's StartupTask. The package identity in msix/identity.json is
// what Partner Center shows under 제품 관리 > 제품 ID once the name ticky is reserved.
// Packs with makeappx.exe from the Windows SDK, which the Rust/Tauri setup already installed.
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const test = process.argv.includes("--test");
const run = (cmd) => execSync(cmd, { cwd: root, stdio: "inherit" });

// the Store wants four numbers and the last one 0
const { version } = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));
const msixVersion = version.split(/[.+-]/).slice(0, 3).map(Number).join(".") + ".0";

const identity = test
  ? { displayName: "ticky (test)", name: "ticky.test", publisher: "CN=ticky-test", publisherDisplayName: "ticky (test)" }
  : JSON.parse(readFileSync(join(root, "msix/identity.json"), "utf8").replace(/^﻿/, ""));
if (!test && Object.values(identity).some((v) => v.includes("파트너 센터")))
  throw new Error("msix/identity.json에 파트너 센터의 패키지 ID 값을 넣어 주세요 (설치 확인만 하려면 npm run store -- --test)");

// the newest Windows SDK's x64 makeappx.exe
function makeappx() {
  const bin = join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  const versions = existsSync(bin) ? readdirSync(bin).filter((d) => /^10\./.test(d)) : [];
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    const exe = join(bin, v, "x64", "makeappx.exe");
    if (existsSync(exe)) return exe;
  }
  throw new Error("makeappx.exe가 없어요: Visual Studio Installer에서 Windows SDK를 설치해 주세요");
}
const packer = test ? null : makeappx();

run("npx tauri build --no-bundle --features store");

// the package's folder: the app, its icons and the manifest
const release = join(root, "src-tauri/target/release");
const out = join(release, "msix");
const stage = join(out, test ? "test" : "stage");
rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, "Assets"), { recursive: true });
copyFileSync(join(release, "ticky.exe"), join(stage, "ticky.exe"));
for (const f of ["Square44x44Logo.png", "Square150x150Logo.png", "StoreLogo.png"])
  copyFileSync(join(root, "src-tauri/icons", f), join(stage, "Assets", f));

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fill = { ...identity, version: msixVersion };
const manifest = readFileSync(join(root, "msix/Package.appxmanifest"), "utf8").replace(/<!--[\s\S]*?-->\s*/g, "").replace(/\{\{(\w+)\}\}/g, (_, k) => {
  if (!(k in fill)) throw new Error("msix/Package.appxmanifest: no value for {{" + k + "}}");
  return xml(fill[k]);
});

if (test) {
  // register the folder as an installed app (developer mode), no certificate needed
  writeFileSync(join(stage, "AppxManifest.xml"), manifest);
  run(`powershell -NoProfile -Command "Add-AppxPackage -Register '${join(stage, "AppxManifest.xml")}' -ForceApplicationShutdown"`);
  console.log(`\n테스트용 ticky (v${msixVersion})를 설치했어요. 시작 메뉴에서 ticky를 찾아 실행해 보세요.`);
  console.log("지우려면: Get-AppxPackage ticky.test | Remove-AppxPackage");
} else {
  writeFileSync(join(stage, "AppxManifest.xml"), manifest);
  const file = join(out, `ticky_${msixVersion}_x64.msix`);
  run(`"${packer}" pack /d "${stage}" /p "${file}" /o`);
  console.log(`\nStore에 올릴 파일: ${file}`);
  console.log("파트너 센터 > ticky > 제출 > 패키지에 이 파일을 올리세요.");
}
