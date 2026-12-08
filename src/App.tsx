import { Tip } from "./components/Tour";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pet } from "./components/Pet";
import { ClawGame } from "./components/ClawGame";
import { RunnerGame } from "./components/RunnerGame";
import { GIFT_MS } from "./claw";
import { Toolbar } from "./components/Toolbar";
import { Onboarding } from "./components/Onboarding";
import { StatePreview } from "./components/StatePreview";
import { TickerStack } from "./components/TickerStack";
import { createHybridFeed } from "./market/hybridFeed";
import { closedDay, isMarketOpen, isUsDayMarket, WEEKEND } from "./market/hours";
import { isKrx, type FeedStatus, type Quote, type WatchItem } from "./market/types";
import { GUIDE_LINES, HOLIDAY_LINES, holidayLine, WEEKEND_LINES, NIGHT_LINES, nightReport, moodTone, ALARM_LINES, bandMood, moodLines, pickFrom, pickLine, type AlarmReason, type MoodKey } from "./ticky/moods";
import { detectTrend, TREND_LINES, type Trend } from "./ticky/trend";
import { nearestScale, useDockHeight, useTextScale, useTickyScale } from "./scale";
import { useRoaming } from "./roam";
import { invoke } from "@tauri-apps/api/core";
import { EV, on, send, type Layout, type SetMessage, type Snapshot } from "./sync";
import { Settings, type Bridge } from "./components/Settings";
import { Tease } from "./components/Tease";
import { Dress } from "./components/Dress";
import { inTauri, useClickThroughRegions } from "./clickThrough";
import { useWatchlist } from "./watchlist";
import "./App.css";

// 놀람: a move of 2% or more within the last ~5 minutes, shown for 3 s
const SHOCK_PCT = 2, SHOCK_MS = 3000;
// a teased Ticky wears its plaster this long
const PLASTER_MS = 2 * 60_000;
// 인형뽑기 always has 5 Tickies: fewer on screen, and US indices come along to fill in
// (only for the game, never added to the list)
const CLAW_COUNT = 5;
const CLAW_FILL: WatchItem[] = [
  { symbol: "^GSPC", name: "S&P 500" },
  { symbol: "^IXIC", name: "나스닥" },
  { symbol: "^DJI", name: "다우존스" },
  { symbol: "^SOX", name: "반도체 지수" },
  { symbol: "^RUT", name: "러셀 2000" },
];
// shown when the watchlist is empty (no stock behind it)
const GUIDE = { symbol: "__guide", name: "티키" };
// 비상: siren + megaphone for 8 s, on any of
//   - a move of 3% or more within ~5 minutes (not again for 5 minutes)
//   - first crossing of ±10% for the day (entering 폭등 / 폭락)
const ALARM_PCT = 3, ALARM_MS = 8000, JUMP_ALARM_GAP = 5 * 60_000;

/** how many history points cover ~5 minutes: live KRX every 7 s, live US every 15 s, fake every 1.5 s */
/** the middle of three prices around index i: one odd print can't fake a sudden move */
const steady = (h: number[], i: number) => {
  const a = h.slice(Math.max(0, i - 1), i + 2).sort((x, y) => x - y);
  return a[Math.floor((a.length - 1) / 2)];
};
const fiveMinTicks = (q: Quote) => (q.source === "live" ? (isKrx(q.symbol) ? 43 : 20) : 20);
// a new chart-flow line (반등, 반납 …) speaks up at most this often; otherwise it joins the chatter
const TREND_GAP = 2 * 60_000;

// per-viewer conveniences; the app works the same if storage is unavailable
function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

interface PetState {
  band: MoodKey;
  mood: MoodKey;
  line: string;
  shockUntil: number;
  alarmUntil: number;
  alarmReason?: AlarmReason;
  trend: Trend | null; // chart flow over the last ~10 minutes, for situational lines
  trendAt: number;     // when a chart-flow line last spoke up on its own
  jumpAlarmAt: number; // when the last 급변 alarm fired
  /** US stock while New York sleeps (daytime in Korea) with no 주간거래 prices: last night's price */
  night: boolean;
  /** a day its market is shut (a US market holiday's name, or 주말): the price is the last session's; it says so and rests */
  holiday: string | null;
}

const sameState = (a: PetState | undefined, b: PetState) =>
  !!a && a.band === b.band && a.mood === b.mood && a.line === b.line && a.shockUntil === b.shockUntil &&
  a.alarmUntil === b.alarmUntil &&
  a.alarmReason === b.alarmReason && a.trend === b.trend && a.trendAt === b.trendAt && a.night === b.night && a.holiday === b.holiday;

export type { Layout };

export default function App() {
  const watch = useWatchlist();
  const [followHours, setFollowHours] = useState<boolean>(() => load("ticky.followHours", false));
  // 레이아웃: Tickies roam the bottom of the screen (출근), or go home and leave just the prices (퇴근)
  const [layout, setLayout] = useState<Layout>(() => load("ticky.layout", "roam"));
  useEffect(() => save("ticky.layout", layout), [layout]);
  // what's on screen lags the setting while the Tickies walk out (퇴근) or in (출근)
  const [onScreen, setOnScreen] = useState<Layout>(layout);
  // 인형뽑기 (claw.ts): the claw game over the whole screen, from the corner Ticky's menu
  const [clawing, setClawing] = useState(false);
  // 티키 달리기 (RunnerGame): an endless runner along the bottom, from the same menu
  const [running, setRunning] = useState(false);
  const stopRun = useCallback(() => setRunning(false), []);
  const stopClaw = useCallback(() => setClawing(false), []);
  const [gifts, setGifts] = useState<Record<string, true>>({});
  const giftTimers = useRef<Record<string, number>>({});
  const giftFor = useCallback((symbol: string) => {
    setGifts((g) => ({ ...g, [symbol]: true }));
    window.clearTimeout(giftTimers.current[symbol]); // caught again: another full GIFT_MS
    giftTimers.current[symbol] = window.setTimeout(() => {
      delete giftTimers.current[symbol];
      setGifts((g) => { const { [symbol]: _, ...rest } = g; return rest; });
    }, GIFT_MS);
  }, []);
  useEffect(() => () => Object.values(giftTimers.current).forEach((t) => window.clearTimeout(t)), []);
  // the 미션's 30 seconds ran out: everyone takes the 선물 상자 옷 off, a fresh start
  const clearGifts = useCallback(() => {
    Object.values(giftTimers.current).forEach((t) => window.clearTimeout(t));
    giftTimers.current = {};
    setGifts({});
  }, []);
  useEffect(() => { if (layout !== "roam") { setClawing(false); setRunning(false); } }, [layout]);
  // its 게임 방법 lives in a window of its own that takes a moment to load: make it ahead of time
  useEffect(() => {
    if (!inTauri()) return;
    const t = window.setTimeout(() => invoke("prepare_claw_intro").catch(() => {}), 4000);
    return () => window.clearTimeout(t);
  }, []);
  const [commute, setCommute] = useState<"in" | "out" | null>(null);
  const switchLayout = (next: Layout) => {
    if (next === layout) return;
    setLayout(next);
    if (preview || shown.length === 0) { // nobody on screen to walk: switch at once
      setOnScreen(next);
      setCommute(null);
      return;
    }
    if (next === "prices") {
      setCommute("out"); // they bow and walk off one by one; the price rows come once all are gone
    } else {
      setOnScreen("roam");
      setCommute("in"); // the price rows go and the Tickies walk in one by one
    }
  };
  // roam.ts says when everyone has gone (or arrived); a fallback in case it never does
  useEffect(() => {
    if (!commute) return;
    const finish = () => {
      if (commute === "out") setOnScreen("prices");
      setCommute(null);
    };
    window.addEventListener("ticky:commute-done", finish);
    const fallback = window.setTimeout(finish, 20_000);
    return () => { window.removeEventListener("ticky:commute-done", finish); window.clearTimeout(fallback); };
  }, [commute]);
  // US pre-market and after-hours: awake (default) or asleep like the overnight close
  const [wakeExtended, setWakeExtended] = useState<boolean>(() => load("ticky.wakeExtended", true));
  const [hideFullscreen, setHideFullscreen] = useState<boolean>(() => load("ticky.hideFullscreen", true));
  const [monitor, setMonitor] = useState<string>(() => load("ticky.monitor", ""));
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [pets, setPets] = useState<Record<string, PetState>>({});
  const petsRef = useRef(pets);
  petsRef.current = pets;
  // live quotes need the Rust side, so only in the desktop app (not the browser preview)
  const liveEnabled = useMemo(() => inTauri(), []);
  const [status, setStatus] = useState<FeedStatus>({ us: "off", kr: "off", day: "off", missing: [] });
  const feed = useMemo(() => createHybridFeed(liveEnabled), [liveEnabled]);

  // size setting scales only Tickies + bubbles; text follows Windows' text size
  const [scale, setScale] = useState<number>(() => nearestScale(load("ticky.scale", 1)));
  useEffect(() => save("ticky.scale", scale), [scale]);
  useTickyScale(scale);
  // 투명도, set apart for the Tickies (with their bubbles), their name tags and the 퇴근 price list;
  // menus and cards stay solid
  const [opacity, setOpacity] = useState<number>(() => load("ticky.opacity", 1));
  const [priceOpacity, setPriceOpacity] = useState<number>(() => load("ticky.priceOpacity", 1));
  const [listOpacity, setListOpacity] = useState<number>(() => load("ticky.listOpacity", 1));
  useEffect(() => {
    save("ticky.opacity", opacity);
    document.documentElement.style.setProperty("--fade", String(opacity));
  }, [opacity]);
  useEffect(() => {
    save("ticky.priceOpacity", priceOpacity);
    document.documentElement.style.setProperty("--fade-prices", String(priceOpacity));
  }, [priceOpacity]);
  useEffect(() => {
    save("ticky.listOpacity", listOpacity);
    document.documentElement.style.setProperty("--fade-list", String(listOpacity));
  }, [listOpacity]);
  useTextScale();
  useDockHeight();
  useClickThroughRegions();

  useEffect(() => save("ticky.followHours", followHours), [followHours]);
  useEffect(() => save("ticky.wakeExtended", wakeExtended), [wakeExtended]);
  // the Rust side does the hiding; tell it whether to (now, and whenever it changes)
  useEffect(() => {
    save("ticky.hideFullscreen", hideFullscreen);
    if (inTauri()) invoke("set_fullscreen_hide", { on: hideFullscreen }).catch(() => {});
  }, [hideFullscreen]);
  // 컴퓨터를 켜면 티키도 출근: on by default, set once on the first run of the installed app
  // (a dev build can't register itself, so it doesn't count as that first run)
  useEffect(() => {
    if (!inTauri() || load("ticky.autostartSet", false)) return;
    invoke<{ available: boolean }>("set_autostart", { on: true })
      .then((a) => { if (a.available) save("ticky.autostartSet", true); })
      .catch(() => {});
  }, []);
  // which monitor: the Rust side moves the window there (now, and whenever it changes)
  useEffect(() => {
    save("ticky.monitor", monitor);
    if (inTauri()) invoke("set_monitor", { name: monitor || null }).catch(() => {});
  }, [monitor]);
  // preview mode: show every state side by side (not saved; off on each launch)
  const [preview, setPreview] = useState(false);
  // only the stocks shown on screen are polled; keyed by symbols so a re-render doesn't resubscribe
  const shownKey = watch.shown.map((e) => e.symbol).join(",");
  const shown = useMemo(() => watch.shown, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // who is on screen: the shown ones, plus fill-ins while 인형뽑기 is on
  const filling = clawing && onScreen === "roam" && !commute && shown.length < CLAW_COUNT;
  const onStage: WatchItem[] = useMemo(
    () => (filling ? [...shown, ...CLAW_FILL.filter((f) => !shown.some((e) => e.symbol === f.symbol)).slice(0, CLAW_COUNT - shown.length)] : shown),
    [filling, shown],
  );
  const onStageKey = onStage.map((e) => e.symbol).join(",");
  // what each Ticky wears (꾸미기) changes without the list changing, so it's read fresh, not from `shown`
  // a Ticky caught in 인형뽑기 wears the 선물 상자 옷 for GIFT_MS, then its own clothes again
  // (only on screen: the saved outfit is never touched)
  const outfits = Object.fromEntries(watch.entries.map((e) => [e.symbol, gifts[e.symbol] ? { ...e.outfit, body: "gift" as const, head: undefined } : e.outfit]));
  useEffect(() => {
    return feed.subscribe(onStage, (q) => setQuotes((prev) => ({ ...prev, [q.symbol]: q })), setStatus);
  }, [feed, onStage]);

  // a 1-second clock so timed states (놀람, 비상) end on time even between price updates
  const [clock, setClock] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setClock((c) => c + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // derive each Ticky's mood from its quote; pick a new line only when the mood changes
  useEffect(() => {
    const now = Date.now();
    const next: Record<string, PetState> = {};
    let changed = false;
    for (const { symbol } of onStage) {
      const q = quotes[symbol];
      const old = petsRef.current[symbol];
      // 연결 끊김: the live source doesn't know this symbol, or that market's connection is failing
      const market = isKrx(symbol) ? status.kr : status.us;
      const liveDown = market === "rate-limit" || market === "error";
      if (liveEnabled && (status.missing.includes(symbol) || (liveDown && (!q || q.source === "live")))) {
        const line = old?.mood === "offline" ? old.line : pickLine("offline");
        next[symbol] = {
          band: old?.band ?? "calm", mood: "offline", line, shockUntil: 0, alarmUntil: 0,
          trend: null, trendAt: old?.trendAt ?? 0,
          jumpAlarmAt: old?.jumpAlarmAt ?? 0, night: false, holiday: null,
        };
        if (!sameState(old, next[symbol])) changed = true;
        continue;
      }
      if (!q) continue;
      const band = bandMood(q.changePct, old?.band);
      // a US stock in Korean daytime (New York 21:00–04:00) with neither Yahoo's overnight price nor
      // 주간거래 prices from KIS: the price is last night's, so nothing can suddenly move; it reports
      // last night and rests
      const night = q.source === "live" && !isKrx(symbol) && isUsDayMarket(new Date(now))
        && q.session !== "day" && q.session !== "overnight";
      // a day off: a US market holiday or a weekend, no trading all day
      const holiday = closedDay(symbol, new Date(now));
      // either way nothing can suddenly move: no 깜짝, 비상 or chart-flow lines
      const resting = night || !!holiday;

      // movement over the last ~5 minutes
      const h = q.history;
      const n = fiveMinTicks(q);
      // since trading last resumed only (a market opening's jump isn't a sudden move),
      // the last few prices against those ~5 minutes earlier
      const r = q.recent ?? h;
      const last = r.length - 1;
      const move = last < 2 ? 0 : (steady(r, last - 1) / steady(r, Math.max(1, last - n)) - 1) * 100;

      let shockUntil = resting ? 0 : old?.shockUntil ?? 0;
      if (!resting && Math.abs(move) >= SHOCK_PCT && now >= shockUntil + SHOCK_MS) shockUntil = now + SHOCK_MS;

      // 비상 triggers
      let alarmUntil = resting ? 0 : old?.alarmUntil ?? 0;
      let fired: AlarmReason | undefined;
      let jumpAlarmAt = old?.jumpAlarmAt ?? 0;
      const fire = (reason: AlarmReason) => { alarmUntil = now + ALARM_MS; fired = reason; };
      if (!resting && Math.abs(move) >= ALARM_PCT && now - jumpAlarmAt >= JUMP_ALARM_GAP) {
        jumpAlarmAt = now;
        fire(move > 0 ? "jumpUp" : "jumpDown");
      }
      if (!resting && old && old.band !== band && (band === "boom" || band === "blast")) fire(band);
      // live quotes know their session (pre-market, after-hours and overnight count as awake);
      // fake ones fall back to the exchange's regular hours
      const closed = q.session
        ? !!holiday || q.session === "closed" || (!wakeExtended && q.session !== "regular")
        : !isMarketOpen(symbol);
      const mood: MoodKey =
        now < alarmUntil ? "alarm"
        : followHours && closed ? "sleep"
        : now < shockUntil ? "shock"
        // a day off: last session's colour, but taking it easy (no rockets or meltdowns)
        : holiday ? (moodTone(band, q.changePct) === "up" ? "good" : moodTone(band, q.changePct) === "down" ? "sulky" : "calm")
        : band;
      const alarmReason = fired ?? (mood === "alarm" ? old?.alarmReason : undefined);

      // chart flow (only for the plain % moods): compares with earlier prices, not just today's %
      const trend = mood === band && !resting ? detectTrend(h, q.prevClose, n * 2) : null;
      let trendAt = old?.trendAt ?? 0;

      // what to say first: a fresh alarm says why; a new mood picks a new line;
      // a new chart flow speaks up (not too often); otherwise keep the current line
      let line: string;
      if (fired) line = ALARM_LINES[fired][0];
      // a holiday: says so once
      else if (holiday && mood !== "sleep") line = old?.holiday === holiday && old.mood === mood ? old.line : holidayLine(pickFrom((holiday === WEEKEND ? WEEKEND_LINES : HOLIDAY_LINES).report), holiday);
      // New York just went to sleep (or the app just started in Korean daytime): last night's report
      else if (night && mood !== "sleep") line = old?.night && old.mood === mood ? old.line : nightReport(moodTone(band, q.changePct), q.changePct);
      else if (!old || old.mood !== mood || old.night || old.holiday) line = pickLine(mood, old?.line);
      else if (trend && trend !== old.trend && now - trendAt >= TREND_GAP) {
        line = pickFrom(TREND_LINES[trend], old.line);
        trendAt = now;
      } else line = old.line;
      next[symbol] = {
        band, mood, line, shockUntil, alarmUntil, alarmReason, trend, trendAt, jumpAlarmAt, night, holiday,
      };
      if (!sameState(old, next[symbol])) changed = true;
    }
    if (Object.keys(next).length !== Object.keys(petsRef.current).length) changed = true;
    if (changed) setPets(next);
  }, [quotes, onStage, followHours, wakeExtended, status, liveEnabled, watch.entries, clock]);

  // Tickies wander along the bottom of the screen at a pace set by their mood
  const moods = useMemo(
    () => Object.fromEntries(Object.entries(pets).map(([symbol, p]) => [symbol, p.mood])),
    [pets],
  );
  useRoaming(moods);

  // ---- the settings window ----------------------------------------------------------------
  // it lives in its own window: send it what it shows (now and then, and when it says hello),
  // and apply what it changes. In the browser preview there's no 2nd window: it opens in-page.
  const snapshot: Snapshot = { quotes, moods, status, layout, scale, opacity, priceOpacity, listOpacity, followHours, wakeExtended, hideFullscreen, monitor, preview };
  const snapRef = useRef(snapshot);
  snapRef.current = snapshot;
  useEffect(() => {
    if (!inTauri()) return;
    const id = setInterval(() => send(EV.snapshot, snapRef.current), 1000);
    const off = on(EV.hello, () => send(EV.snapshot, snapRef.current));
    return () => { clearInterval(id); off(); };
  }, []);
  const apply = (m: SetMessage) => {
    switch (m.key) {
      case "layout": switchLayout(m.value); break;
      case "scale": setScale(m.value); break;
      case "opacity": setOpacity(m.value); break;
      case "priceOpacity": setPriceOpacity(m.value); break;
      case "listOpacity": setListOpacity(m.value); break;
      case "followHours": setFollowHours(m.value); break;
      case "wakeExtended": setWakeExtended(m.value); break;
      case "hideFullscreen": setHideFullscreen(m.value); break;
      case "monitor": setMonitor(m.value); break;
      case "preview": setPreview(m.value); break;
    }
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => on<SetMessage>(EV.set, (m) => applyRef.current(m)), []);
  const [inlineSettings, setInlineSettings] = useState(false);
  const openSettings = () => {
    if (inTauri()) invoke("open_settings").catch(() => {});
    else setInlineSettings(true);
  };
  const bridge: Bridge = { snapshot, set: apply };
  // the corner logo was dragged to another monitor: the Tickies move there and walk in again
  const moveHouse = (name: string) => {
    setMonitor(name);
    if (onScreen === "roam" && !commute) setCommute("in");
  };

  // first run: open the market picker's window; once a market is picked (the list arrives here),
  // close it from this side too, so it never lingers
  useEffect(() => {
    if (!inTauri()) return;
    invoke(watch.ready ? "close_welcome" : "open_welcome").catch(() => {});
  }, [watch.ready]);

  // first run, once the list is there: a tip over the first Ticky (right-click it), then one over the
  // corner logo (settings live there). 0 = waiting for things to settle, null = seen it already
  const [tour, setTour] = useState<0 | 1 | 2 | null>(() => (load("ticky.tourDone", false) ? null : 0));
  const finishTour = useCallback(() => { save("ticky.tourDone", true); setTour(null); }, []);
  useEffect(() => {
    if (!watch.ready || tour !== 0) return;
    const t = window.setTimeout(() => setTour(onScreen === "roam" && shown.length > 0 ? 1 : 2), 3000);
    return () => window.clearTimeout(t);
  }, [watch.ready, tour, onScreen, shown.length]);
  // the Tickies left the screen (another layout, all hidden) before the tip was read: go on to the logo
  useEffect(() => {
    if (tour === 1 && (onScreen !== "roam" || shown.length === 0)) setTour(2);
  }, [tour, onScreen, shown.length]);
  const tipFor = tour === 1 ? shown.find((e) => pets[e.symbol])?.symbol : undefined;

  // ---- 괴롭히기 ------------------------------------------------------------------------------
  // the Ticky goes off to a window of its own in the middle of the screen; meanwhile it's hidden
  // here. Teased at all → it comes back wearing a plaster for a while.
  const [teasing, setTeasing] = useState<string | null>(null);
  const [plasters, setPlasters] = useState<Record<string, number>>({});
  const teasingRef = useRef(teasing);
  teasingRef.current = teasing;
  const teaseDone = (symbol: string, hits: number) => {
    if (hits > 0) setPlasters((p) => ({ ...p, [symbol]: Date.now() + PLASTER_MS }));
    setTeasing(null);
  };
  useEffect(() => {
    const offDone = on<{ symbol: string; hits: number }>(EV.teaseDone, (m) => teaseDone(m.symbol, m.hits));
    const offClosed = on(EV.teaseClosed, () => setTeasing(null)); // closed some other way
    return () => { offDone(); offClosed(); };
  }, []);
  // plasters come off after a while
  useEffect(() => {
    const ids = Object.entries(plasters).map(([s, until]) => window.setTimeout(() => {
      setPlasters((p) => { const n = { ...p }; delete n[s]; return n; });
    }, Math.max(0, until - Date.now())));
    return () => ids.forEach((id) => window.clearTimeout(id));
  }, [plasters]);
  // 꾸미기 uses the same window (and hides the Ticky here the same way)
  const [dressing, setDressing] = useState<string | null>(null);
  useEffect(() => on(EV.teaseClosed, () => setDressing(null)), []);
  const dress = (symbol: string) => {
    setDressing(symbol);
    if (inTauri()) invoke("open_tease", { symbol, mode: "dress" }).catch(() => setDressing(null));
  };
  const tease = (symbol: string) => {
    setTeasing(symbol);
    if (inTauri()) invoke("open_tease", { symbol }).catch(() => setTeasing(null));
  };

  return (
    <main className="desk">
      {/* first run: the market picker opens in the middle of the screen (its own window in the app) */}
      {!watch.ready && !inTauri() && <Onboarding onPick={watch.start} />}
      {watch.ready && (
        <>
          <Toolbar layout={layout} onLayout={switchLayout} onSettings={openSettings} onMove={moveHouse} onClaw={() => { setRunning(false); setClawing(true); }} onRun={() => { setClawing(false); setRunning(true); }}
            tip={tour === 2 && !commute ? <Tip at="logo" onNext={finishTour} /> : undefined}
            onTried={tour === 2 ? finishTour : undefined}
          />
          {running && onScreen === "roam" && !commute && <RunnerGame onExit={stopRun} />}
          {clawing && onScreen === "roam" && !commute && <ClawGame targets={onStageKey} onWin={giftFor} onMissionFail={clearGifts} onExit={stopClaw} />}
          {teasing && !inTauri() && (
            <div className="tease-inline">
              <Tease symbol={teasing} bridge={snapshot} onDone={(hits) => teaseDone(teasing, hits)} />
            </div>
          )}
          {dressing && !inTauri() && (
            <div className="tease-inline">
              <Dress symbol={dressing} bridge={snapshot} onDone={() => setDressing(null)} />
            </div>
          )}
          {inlineSettings && (
            <div className="settings-inline"><Settings bridge={bridge} onClose={() => setInlineSettings(false)} /></div>
          )}
          <div className="pets">
            {preview && <StatePreview />}
            {!preview && onScreen === "prices" && shown.length > 0 && (
              <TickerStack
                items={shown}
                quotes={quotes}
                moods={moods}
                onMove={(from, to) => watch.move(
                  watch.entries.findIndex((e) => e.symbol === from),
                  watch.entries.findIndex((e) => e.symbol === to),
                )}
                onDelete={(symbol) => watch.remove(symbol)}
              />
            )}
            {!preview && onScreen === "roam" && onStage.map((item) => {
              const p = pets[item.symbol];
              // a fill-in for 인형뽑기: not on the list, so nothing to hide, delete, dress or tease
              const fill = !shown.some((e) => e.symbol === item.symbol);
              return p ? (
                <Pet
                  key={item.symbol}
                  item={item}
                  quote={quotes[item.symbol]}
                  mood={p.mood}
                  line={p.line}
                  pool={p.mood === "alarm" && p.alarmReason ? [ALARM_LINES[p.alarmReason][1]]
                    : p.holiday && p.mood !== "sleep" ? (p.holiday === WEEKEND
                      ? [...WEEKEND_LINES.rest, ...WEEKEND_LINES.ahead[moodTone(p.band, quotes[item.symbol]?.changePct ?? 0)]]
                      : HOLIDAY_LINES.rest.map((l) => holidayLine(l, p.holiday!)))
                    : p.night && p.mood !== "sleep" ? NIGHT_LINES.rest[moodTone(p.band, quotes[item.symbol]?.changePct ?? 0)]
                    : moodLines(p.mood)}
                  night={p.night || !!p.holiday}
                  holiday={!!p.holiday}
                  hint={p.trend ? TREND_LINES[p.trend] : undefined}
                  onDelete={fill ? undefined : () => watch.remove(item.symbol)}
                  onHide={fill ? undefined : () => watch.setHidden(item.symbol, true)}
                  commute={commute ?? undefined}
                  onTease={fill ? undefined : () => tease(item.symbol)}
                  away={teasing === item.symbol || dressing === item.symbol}
                  onDress={fill ? undefined : () => dress(item.symbol)}
                  outfit={fill ? (gifts[item.symbol] ? { body: "gift" } : undefined) : outfits[item.symbol]}
                  bandage={item.symbol in plasters}
                  tip={tipFor === item.symbol && !commute ? <Tip at="pet" step="1/2" onNext={() => setTour(2)} onSkip={finishTour} /> : undefined}
                  onTried={tipFor === item.symbol ? () => setTour(2) : undefined}
                />
              ) : null;
            })}
            {/* nothing on the list: a plain grey Ticky walks about and explains how to add stocks */}
            {!preview && watch.ready && onStage.length === 0 && (
              (watch.entries.length > 0
                // everyone's hidden: says where to bring them back
                ? <Pet key={GUIDE.symbol + "-hidden"} item={GUIDE} mood="calm" line={GUIDE_LINES.hiddenFirst} pool={GUIDE_LINES.hiddenPool} guide />
                : <Pet key={GUIDE.symbol} item={GUIDE} mood="calm" line={GUIDE_LINES.first} pool={GUIDE_LINES.pool} guide />)
            )}
          </div>
        </>
      )}
    </main>
  );
}
