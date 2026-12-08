// Live quotes, fetched by the Rust side:
//   - US tickers every 15 s from Naver Finance's world-stock polling (one request for all, with
//     pre-market, after-hours and the overnight session); Yahoo Finance for tickers Naver doesn't
//     list or whenever Naver fails; in overnight hours (daytime in Korea), tickers with no
//     overnight price from either come from KIS 주간거래, if the user connected an app key
//   - KRX codes every 7 s from Naver Finance (near real-time); Yahoo's .KS / .KQ when it fails
//   - either one only every 5 minutes while its market is shut (US weekends and holidays, Korean
//     nights and weekends); 퇴근 mode keeps the usual pace, since its list is all prices
//   - a source that refuses (429) or breaks (5xx) rests 1, then 2, then 4 minutes; a ticker only
//     looks 연결 끊김 after three rounds in a row got nothing
// These are unofficial sources: fine for a free personal app, to be replaced if that changes.
// Outside the desktop app (browser preview) everything runs on the fake feed.
import { invoke } from "@tauri-apps/api/core";
import { createFakeFeed } from "./fakeFeed";
import { closedDay, isKrTradingHours, isUsDayMarket } from "./hours";
import { isKrx, type FeedStatus, type LiveStatus, type Provider, type Quote, type QuoteProvider, type Session } from "./types";

const HISTORY = 160;
// no new trade for this long, then trading again = the market (re)opened: start a new stretch
const QUIET_GAP_MS = 5 * 60_000;
const RECENT = 60;
// while a source's market is shut (US weekend or holiday; Korean nights and weekends), ask this
// seldom: prices don't move, and fewer requests keep the unofficial sources from blocking us
const QUIET_POLL_MS = 5 * 60_000;
// rounds in a row with nothing before the Tickies look 연결 끊김 (one hiccup isn't an outage)
const FAILS_BEFORE_DOWN = 3;
// how long a provider rests after refusing or breaking, doubling each time
const COOL_STEPS_MS = [60_000, 120_000, 240_000];

/** Is the market behind these symbols shut, with nothing trading? */
function shut(key: "us" | "kr", symbols: string[], now = new Date()) {
  return key === "us" ? !!closedDay(symbols[0], now) : !isKrTradingHours(now);
}

/** What the Rust commands return per symbol. */
interface RawQuote {
  symbol: string;
  price: number;
  prevClose: number;
  session: Session;
  time?: number;      // Yahoo: unix seconds
  tradedAt?: string;  // Naver: ISO time
  name?: string;      // Naver: official name
}
interface RawBatch { quotes: RawQuote[]; missing: string[] }
type Tagged = RawQuote & { provider: Provider };

interface Source {
  key: "us" | "kr";
  intervalMs: number;
  owns: (symbol: string) => boolean;
}

const SOURCES: Source[] = [
  { key: "us", intervalMs: 15_000, owns: (s) => !isKrx(s) },
  { key: "kr", intervalMs: 7_000, owns: isKrx },
];

// a provider resting after a refusal counts as refusing still
const statusFor = (error: unknown): LiveStatus => (/^(Error: )?(rate-limit|resting)$/.test(String(error)) ? "rate-limit" : "error");
/** refused or broken on their side: worth resting, unlike a network blip */
const coolsOff = (error: unknown) => /^(rate-limit|network: HTTP 5\d\d)$/.test(String(error));

export function createHybridFeed(liveEnabled: boolean): QuoteProvider {
  const fake = createFakeFeed();
  const history = new Map<string, number[]>(); // polled prices per live symbol since launch
  // prices since trading last resumed, with the trade time and session they came with
  const stretch = new Map<string, { prices: number[]; at?: number; session?: string }>();

  return {
    subscribe(items, onQuote, onStatus) {
      if (!liveEnabled) {
        onStatus?.({ us: "off", kr: "off", day: "off", missing: [] });
        return fake.subscribe(items, onQuote);
      }

      let stopped = false;
      const status: FeedStatus = { us: "off", kr: "off", day: "off", missing: [] };
      const missing = { us: [] as string[], kr: [] as string[] };
      const report = () => onStatus?.({ ...status, missing: [...missing.us, ...missing.kr] });

      // is a KIS app key connected? asked now and whenever the settings change it
      let kisOn = false;
      const checkKis = () => invoke<boolean>("kis_status").then((on) => {
        kisOn = on;
        status.day = on ? (status.day === "off" ? "ok" : status.day) : "off";
        report();
      }).catch(() => {});
      checkKis();
      window.addEventListener("ticky:kis-changed", checkKis);

      // each provider's rest after it refused or broke: until when, and how many times in a row
      const cool = new Map<string, { until: number; step: number }>();
      /** one provider call, skipped while it rests, and put to rest when it refuses or breaks */
      const ask = async (provider: string, command: string, args: Record<string, unknown>): Promise<RawBatch> => {
        const c = cool.get(provider);
        if (c && Date.now() < c.until) throw new Error("resting");
        try {
          const batch = await invoke<RawBatch>(command, args);
          cool.delete(provider);
          return batch;
        } catch (e) {
          if (coolsOff(e)) {
            const step = Math.min((c?.step ?? -1) + 1, COOL_STEPS_MS.length - 1);
            cool.set(provider, { until: Date.now() + COOL_STEPS_MS[step], step });
          }
          throw e;
        }
      };
      const tag = (batch: RawBatch, provider: Provider): Tagged[] => batch.quotes.map((q) => ({ ...q, provider }));

      /** US: Naver for all, Yahoo for what Naver lacks (or all, if Naver fails), KIS last */
      const fetchUs = async (symbols: string[]): Promise<{ quotes: Tagged[]; missing: string[] }> => {
        let quotes: Tagged[] = [];
        let rest = symbols;
        let firstError: unknown;
        try {
          const naver = await ask("naver-us", "fetch_naver_us_quotes", { symbols });
          quotes = tag(naver, "naver");
          rest = naver.missing;
        } catch (e) {
          firstError = e;
        }
        let missingAtEnd: string[] = [];
        if (rest.length) {
          try {
            const yahoo = await ask("yahoo", "fetch_yahoo_quotes", { symbols: rest });
            quotes.push(...tag(yahoo, "yahoo"));
            missingAtEnd = yahoo.missing;
          } catch (e) {
            // nothing at all this round: report Naver's trouble first, it's the main source
            if (!quotes.length) throw firstError ?? e;
            missingAtEnd = [];
          }
        }
        // overnight hours: KIS 주간거래 for the tickers with no overnight price
        const stale = kisOn && isUsDayMarket()
          ? quotes.filter((q) => q.session !== "overnight").map((q) => q.symbol)
          : [];
        if (stale.length) {
          try {
            const day = await ask("kis", "fetch_kis_quotes", { symbols: stale });
            status.day = "ok";
            const got = new Set(day.quotes.map((q) => q.symbol));
            quotes = [...quotes.filter((q) => !got.has(q.symbol)), ...tag(day, "kis")];
          } catch (e) {
            if (String(e) !== "Error: resting") status.day = statusFor(e);
          }
        }
        return { quotes, missing: missingAtEnd };
      };

      /** Korea: Naver, else Yahoo's KOSPI (.KS) then KOSDAQ (.KQ) listing (regular hours only) */
      const fetchKr = async (codes: string[]): Promise<{ quotes: Tagged[]; missing: string[] }> => {
        try {
          const naver = await ask("naver-kr", "fetch_naver_quotes", { codes });
          return { quotes: tag(naver, "naver"), missing: naver.missing };
        } catch (naverError) {
          try {
            const back = (b: RawBatch, suffix: string) => ({
              quotes: b.quotes.map((q) => ({ ...q, symbol: q.symbol.replace(suffix, "") })),
              missing: b.missing.map((s) => s.replace(suffix, "")),
            });
            const ks = back(await ask("yahoo", "fetch_yahoo_quotes", { symbols: codes.map((c) => `${c}.KS`) }), ".KS");
            let quotes = tag(ks, "yahoo");
            let left = ks.missing;
            if (left.length) {
              const kq = back(await ask("yahoo", "fetch_yahoo_quotes", { symbols: left.map((c) => `${c}.KQ`) }), ".KQ");
              quotes = [...quotes, ...tag(kq, "yahoo")];
              left = kq.missing;
            }
            if (!quotes.length) throw naverError;
            // a ticker neither knows isn't "missing": Naver, which does know it, is only down
            return { quotes, missing: [] };
          } catch {
            throw naverError;
          }
        }
      };

      const emit = (q: Tagged) => {
        const h = history.get(q.symbol) ?? [];
        h.push(q.price);
        if (h.length > HISTORY) h.shift();
        history.set(q.symbol, h);
        const quotedAt = q.time ? q.time * 1000 : q.tradedAt ? Date.parse(q.tradedAt) : undefined;
        let st = stretch.get(q.symbol);
        const resumed = st && (
          st.session !== q.session ||
          (quotedAt !== undefined && st.at !== undefined && quotedAt - st.at > QUIET_GAP_MS)
        );
        if (!st || resumed) st = { prices: [] };
        st.prices.push(q.price);
        if (st.prices.length > RECENT) st.prices.shift();
        st.at = quotedAt ?? st.at;
        st.session = q.session;
        stretch.set(q.symbol, st);
        const quote: Quote = {
          symbol: q.symbol,
          price: q.price,
          prevClose: q.prevClose,
          changePct: (q.price / q.prevClose - 1) * 100,
          history: [...h],
          recent: [...st.prices],
          updatedAt: Date.now(),
          quotedAt,
          source: "live",
          provider: q.provider,
          session: q.session,
          name: q.name,
        };
        onQuote(quote);
      };

      const timers = SOURCES.map((src) => {
        const symbols = items.map((i) => i.symbol).filter(src.owns);
        if (symbols.length === 0) return undefined;
        status[src.key] = "connecting";
        let lastAsked = 0, busy = false, fails = 0;
        const poll = async () => {
          // ticks at the usual pace so a market opening is caught at once; while it's shut, only
          // every few minutes actually asks. One request at a time.
          if (busy || (lastAsked && shut(src.key, symbols) && Date.now() - lastAsked < QUIET_POLL_MS)) return;
          busy = true;
          lastAsked = Date.now();
          try {
            const batch = src.key === "us" ? await fetchUs(symbols) : await fetchKr(symbols);
            if (stopped) return;
            batch.quotes.forEach(emit);
            fails = 0;
            status[src.key] = "ok";
            missing[src.key] = batch.missing;
          } catch (e) {
            if (stopped) return;
            // the last prices stay; only a few empty rounds in a row count as being cut off
            fails += 1;
            if (fails >= FAILS_BEFORE_DOWN) {
              status[src.key] = statusFor(e);
              missing[src.key] = [];
            }
          } finally {
            busy = false;
          }
          if (!stopped) report();
        };
        poll();
        return setInterval(poll, src.intervalMs);
      });
      report();

      return () => {
        stopped = true;
        window.removeEventListener("ticky:kis-changed", checkKis);
        timers.forEach((t) => t && clearInterval(t));
      };
    },
  };
}
