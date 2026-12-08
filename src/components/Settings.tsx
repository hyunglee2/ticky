import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "../clickThrough";
import type { FeedStatus, LiveStatus, Quote } from "../market/types";
import { SCALES, useTextScale } from "../scale";
import { EV, on, send, type Layout, type SetMessage, type Settings as Values, type Snapshot } from "../sync";
import type { MoodKey } from "../ticky/moods";
import logo from "../../design/ticky-logo.svg";
import { MAX_SHOWN, useWatchlist } from "../watchlist";
import { KisBox } from "./KisBox";
import { WatchlistPanel } from "./WatchlistPanel";

type Page = "stocks" | "screen" | "sources";
const PAGES: { id: Page; label: string }[] = [
  { id: "stocks", label: "관심 종목" },
  { id: "screen", label: "화면" },
  { id: "sources", label: "시세 연결" },
];

const LAYOUTS: { value: Layout; label: string; hint: string }[] = [
  { value: "roam", label: "티키 출근", hint: "티키들이 화면 아래를 돌아다녀요" },
  { value: "prices", label: "티키 퇴근", hint: "티키는 쉬고, 시세만 오른쪽 아래에 쌓여요" },
];

const LIVE_TEXT: Record<LiveStatus, string> = {
  off: "", // idle: no stock of its market on the list (the grey dot says enough)
  connecting: "연결 중…",
  ok: "",
  "rate-limit": "잠시 쉬는 중",
  error: "연결 안 됨",
};

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * How the settings reach the Tickies: across windows by events (the settings window), or by
 * direct calls when shown inside the same page (the browser preview, where there's no 2nd window).
 */
export interface Bridge {
  snapshot: Snapshot;
  set: (msg: SetMessage) => void;
}

/** one 투명도 slider: 0% (solid) to 70%; the setting itself is how solid it is (1 … 0.3) */
function Fade({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const pct = Math.round((1 - value) * 100);
  return (
    <label className="set-fade">
      <span className="set-fade-name">{label}</span>
      <input className="set-range" type="range" min={0} max={70} step={5} value={pct}
        onChange={(e) => onChange(1 - Number(e.target.value) / 100)} aria-label={`${label} 투명도`} />
      <span className="set-value">{pct}%</span>
    </label>
  );
}

/** The settings window: menu on the left, the chosen page on the right. */
export function Settings({ bridge, onClose }: { bridge?: Bridge; onClose?: () => void }) {
  useTextScale();
  const watch = useWatchlist();
  const [page, setPage] = useState<Page>("stocks");

  // values shown here: the Tickies' window's latest snapshot, or what's saved until one arrives
  const [snap, setSnap] = useState<Snapshot>(() => bridge?.snapshot ?? {
    layout: load<Layout>("ticky.layout", "roam"),
    scale: load("ticky.scale", 1),
    opacity: load("ticky.opacity", 1),
    priceOpacity: load("ticky.priceOpacity", 1),
    listOpacity: load("ticky.listOpacity", 1),
    followHours: load("ticky.followHours", false),
    wakeExtended: load("ticky.wakeExtended", true),
    hideFullscreen: load("ticky.hideFullscreen", true),
    monitor: load("ticky.monitor", ""),
    preview: false,
    quotes: {},
    moods: {},
    status: { us: "off", kr: "off", day: "off", missing: [] },
  });
  useEffect(() => { if (bridge) setSnap(bridge.snapshot); }, [bridge]);
  useEffect(() => {
    if (bridge) return;
    const off = on<Snapshot>(EV.snapshot, setSnap);
    send(EV.hello);
    return off;
  }, [bridge]);

  // the monitors plugged in (asked again whenever the 화면 page is opened)
  const [monitors, setMonitors] = useState<{ name: string; primary: boolean; width: number; height: number }[]>([]);
  useEffect(() => {
    if (page !== "screen" || !inTauri()) return;
    invoke<typeof monitors>("list_monitors").then(setMonitors).catch(() => setMonitors([]));
  }, [page]);

  // 컴퓨터를 켜면 티키도 출근: Windows' own setting, so asked of the Rust side, not the snapshot
  const [autostart, setAutostart] = useState<{ on: boolean; available: boolean } | null>(null);
  useEffect(() => {
    if (page !== "screen" || !inTauri()) return;
    invoke<{ on: boolean; available: boolean }>("get_autostart").then(setAutostart).catch(() => setAutostart(null));
  }, [page]);
  const toggleAutostart = (on: boolean) => {
    setAutostart((a) => a && { ...a, on });
    invoke<{ on: boolean; available: boolean }>("set_autostart", { on }).then(setAutostart).catch(() => {});
  };

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setSnap((s) => ({ ...s, [key]: value })); // show it at once
    const msg = { key, value } as SetMessage;
    if (bridge) bridge.set(msg);
    else send(EV.set, msg);
  };

  return (
    <div className="settings-win panel">
      <nav className="side">
        <div className="side-brand">
          <img className="side-logo" src={logo} alt="" draggable={false} />
          <b>ticky</b>
        </div>
        {PAGES.map((p) => (
          <button key={p.id} type="button" className={page === p.id ? "on" : ""} onClick={() => setPage(p.id)}>{p.label}</button>
        ))}
        {onClose && <button type="button" className="side-close" onClick={onClose}>닫기</button>}
      </nav>

      <section className="content">
        {page === "stocks" && (
          <>
            <h2>관심 종목 <span className="h2-count" title="화면에 보이는 종목">{watch.shown.length}/{MAX_SHOWN}</span></h2>
            <WatchlistPanel bare watch={watch} quotes={snap.quotes} moods={snap.moods} />
          </>
        )}

        {page === "screen" && (
          <>
            <h2>화면</h2>
            <div className="set-sec">
              <div className="set-label">티키</div>
              <div className="seg" role="group" aria-label="레이아웃">
                {LAYOUTS.map((l) => (
                  <button key={l.value} type="button" className={l.value === snap.layout ? "on" : ""} aria-pressed={l.value === snap.layout} onClick={() => set("layout", l.value)}>
                    {l.label}
                  </button>
                ))}
              </div>
              <p className="set-hint">{LAYOUTS.find((l) => l.value === snap.layout)?.hint}</p>
            </div>
            {monitors.length > 1 && (
              <div className="set-sec">
                <div className="set-label">모니터</div>
                <div className="seg" role="group" aria-label="모니터">
                  {monitors.map((m, i) => {
                    const on = snap.monitor ? m.name === snap.monitor : m.primary;
                    return (
                      <button key={m.name} type="button" className={on ? "on" : ""} aria-pressed={on} title={`${m.width}×${m.height}`}
                        onClick={() => set("monitor", m.primary ? "" : m.name)}>
                        {i + 1}{m.primary ? " · 주 모니터" : ""}
                      </button>
                    );
                  })}
                </div>
                <p className="set-hint">티키가 걸어 다닐 화면이에요. 번호는 왼쪽부터 세요.</p>
              </div>
            )}
            <div className="set-sec">
              <div className="set-label">크기</div>
              <div className="seg" role="group" aria-label="크기">
                {SCALES.map((s) => (
                  <button key={s.value} type="button" className={s.value === snap.scale ? "on" : ""} aria-pressed={s.value === snap.scale} onClick={() => set("scale", s.value)}>
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="set-sec">
              <div className="set-label set-label-row">
                투명도
                <button
                  type="button"
                  className="set-reset"
                  disabled={snap.layout === "roam" ? snap.opacity === 1 && snap.priceOpacity === 1 : snap.listOpacity === 1}
                  onClick={() => {
                    if (snap.layout === "roam") { set("opacity", 1); set("priceOpacity", 1); } else set("listOpacity", 1);
                  }}
                >초기화</button>
              </div>
              {/* 출근: the Tickies and their name tags; 퇴근: the price list in the corner */}
              {snap.layout === "roam" ? (
                <>
                  <Fade label="티키" value={snap.opacity} onChange={(v) => set("opacity", v)} />
                  <Fade label="시세" value={snap.priceOpacity} onChange={(v) => set("priceOpacity", v)} />
                  <p className="set-hint">티키(말풍선 포함)와 티키 밑 시세 이름표를 따로 비치게 해요. 메뉴와 상세 카드는 그대로예요.</p>
                </>
              ) : (
                <>
                  <Fade label="시세 목록" value={snap.listOpacity} onChange={(v) => set("listOpacity", v)} />
                  <p className="set-hint">오른쪽 아래 시세 목록이 얼마나 비쳐 보일지 정해요.</p>
                </>
              )}
            </div>
            {autostart && (
              <div className="set-sec">
                <Switch on={autostart.on} onChange={toggleAutostart} disabled={!autostart.available} label="컴퓨터를 켜면 티키도 출근" />
                {!autostart.available && <p className="set-hint">설치한 앱에서만 켤 수 있어요.</p>}
              </div>
            )}
            <div className="set-sec">
              <Switch on={snap.followHours} onChange={(v) => set("followHours", v)} label="장이 닫히면 재우기" />
              <Switch on={snap.wakeExtended} onChange={(v) => set("wakeExtended", v)} disabled={!snap.followHours} label="미국 장전·장후·야간엔 깨어 있기" sub />
              <Switch on={snap.hideFullscreen} onChange={(v) => set("hideFullscreen", v)} label="전체 화면 앱을 쓸 땐 숨기기" />
              <Switch on={snap.preview} onChange={(v) => set("preview", v)} label="모든 상태 미리보기" />
            </div>
          </>
        )}

        {page === "sources" && (
          <>
            <h2>시세 연결</h2>
            <div className="set-lead">
              <p><b>국내·미국 주식 시세</b>는 설정 없이 티키가 알려줘요. 미국은 장전·장후·야간까지 하루 23시간 알려줄 수 있어요.</p>
              <p><b>한국투자증권 앱키</b>는 선택이에요. 한국 낮 시간(오전 11시~저녁 6시)에 야간 시세가 없는 종목을 주간거래 시세로 채워 줘요.</p>
            </div>
            {inTauri() ? (
              <div className="set-sec">
                <Source name="한국 · 네이버" desc="국내 종목 · 연결 필요 없음 · 정규장과 시간외 · 안 될 땐 Yahoo" every="7초" status={snap.status.kr} />
                <Source name="미국 · 네이버" desc="미국 종목 · 연결 필요 없음 · 하루 23시간 (장전·정규장·장후·야간) · 안 될 땐 Yahoo" every="15초" status={snap.status.us} />
                <KisBox status={snap.status.day} desc="미국 종목 · 야간 시세가 없는 종목 · 한국 시간 오전 11시~저녁 6시 (주간거래) · 내 앱키 필요" />
                <p className="set-hint">
                  미국 시간은 겨울 기준이고, 서머타임(3월~11월 초)엔 한 시간씩 빨라져요.
                  앱키는 한국투자증권 계좌가 있으면 KIS Developers 홈페이지에서 무료로 발급받을 수 있어요.
                </p>
              </div>
            ) : (
              <p className="set-hint">실제 시세는 데스크톱 앱에서만 볼 수 있어요.</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/** A setting that is on or off: label on the left, a small switch on the right. */
function Switch({ on, onChange, label, disabled, sub }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean; sub?: boolean }) {
  return (
    <label className={`switch-row${sub ? " sub" : ""}${disabled ? " off" : ""}`}>
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <i className="switch" aria-hidden="true" />
    </label>
  );
}

/** One price source: name, how often, and a coloured dot for its connection. */
function Source({ name, desc, every, status }: { name: string; desc: string; every: string; status: LiveStatus }) {
  return (
    <div className="src-row">
      <span className={`dot dot-${status}`} aria-hidden="true" />
      <span className="src-text">
        <span className="src-name">{name}</span>
        <span className="src-desc">{desc}</span>
      </span>
      <span className="src-meta">{status === "ok" ? `${every}마다` : LIVE_TEXT[status]}</span>
    </div>
  );
}

export type { FeedStatus, Quote, MoodKey };
