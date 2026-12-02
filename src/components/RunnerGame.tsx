import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "../clickThrough";
import { tickySvg } from "../ticky/art";

// 티키 달리기: an endless runner along the bottom of the screen. A Ticky runs to the right, blue
// and blue candles come at it (a chart rushing by), and it jumps them. It speeds up the longer it lasts;
// the score is a return, "+123%". Space / ↑ / Enter jumps (or starts / restarts), Esc stops.
// Keys also come from the system (Rust claw_keys), as in 인형뽑기, since this window often isn't focused.

const GROUND = 34;          // the ground line, px above the board's bottom
const TICKY_X = 90;         // where the Ticky runs, px from the left
const TICKY_W = 88;         // the Ticky's drawing, px (120×140 units at 88/120)
const TICKY_H = 103;
const GRAVITY = 2600;       // px/s²
const JUMP = 900;           // px/s, upwards
const SPEED0 = 470;         // px/s at the start
const SPEED_UP = 16;        // px/s more every second
const SCORE_RATE = 0.12;    // % per px run
const BEST_KEY = "ticky.runnerBest";

interface Candle { x: number; w: number; h: number; up: boolean }
type Phase = "ready" | "run" | "over";

const RUN_SVG = tickySvg("cheer", "up", "달리는 티키");
const OVER_SVG = tickySvg("sad", "down", "넘어진 티키", "dizzy");

const loadBest = () => { try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; } };
const saveBest = (v: number) => { try { localStorage.setItem(BEST_KEY, String(v)); } catch { /* best not kept */ } };

export function RunnerGame({ onExit }: { onExit: () => void }) {
  const [, setFrame] = useState(0);
  const game = useRef({
    phase: "ready" as Phase,
    y: 0, vy: 0,              // the Ticky's height above the ground, and its vertical speed
    speed: SPEED0,
    run: 0,                   // px run this round
    candles: [] as Candle[],
    nextIn: 600,              // px until the next candle
    ground: 0,                // ground dashes' offset
    best: loadBest(),
    newBest: false,
  });
  const width = useRef(window.innerWidth);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const press = () => {
    const g = game.current;
    if (g.phase === "ready" || g.phase === "over") {
      // the first candle is already on the board, about 1.6 s ahead, so there's no long empty run
      // from the right edge of a wide screen; the next ones come in from the edge as usual
      const first: Candle = { x: Math.min(width.current + 20, TICKY_X + SPEED0 * 1.6), w: 22, h: 40, up: Math.random() < 0.5 };
      Object.assign(g, { phase: "run", y: 0, vy: 0, speed: SPEED0, run: 0, candles: [first], nextIn: Math.max(0, first.x + SPEED0 * 0.7 - (width.current + 20)), newBest: false });
    } else if (g.y <= 0.5) {
      g.vy = JUMP;
    }
  };
  const pressRef = useRef(press);
  pressRef.current = press;

  // the loop
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      width.current = window.innerWidth;
      const g = game.current;
      if (g.phase === "run") {
        g.speed += SPEED_UP * dt;
        const dx = g.speed * dt;
        g.run += dx;
        g.ground = (g.ground + dx) % 40;
        // jump
        if (g.y > 0 || g.vy > 0) {
          g.vy -= GRAVITY * dt;
          g.y = Math.max(0, g.y + g.vy * dt);
          if (g.y === 0) g.vy = 0;
        }
        // candles come in from the right, sometimes two or three together
        for (const c of g.candles) c.x -= dx;
        g.candles = g.candles.filter((c) => c.x + c.w > -20);
        g.nextIn -= dx;
        if (g.nextIn <= 0) {
          // the further it gets, the more often they come in twos and threes, and the taller they get
          const hard = Math.min(1, g.run / 12000);
          const r = Math.random();
          const n = r < 0.2 + hard * 0.25 ? 3 : r < 0.5 + hard * 0.2 ? 2 : 1;
          let x = width.current + 20;
          for (let i = 0; i < n; i++) {
            const w = 18 + Math.random() * 10;
            g.candles.push({ x, w, h: 34 + Math.random() * (46 + hard * 30), up: Math.random() < 0.5 });
            x += w + 6;
          }
          // the gap shrinks a little as it speeds up, but always leaves room to land and jump again
          g.nextIn = g.speed * (0.55 + Math.random() * (1 - hard * 0.35));
        }
        // bumped into one? (the box is the candle body of the drawing, a little forgiving)
        const left = TICKY_X + 26, right = TICKY_X + TICKY_W - 26;
        if (g.candles.some((c) => c.x < right && c.x + c.w > left && g.y < c.h - 4)) {
          g.phase = "over";
          const score = Math.floor(g.run * SCORE_RATE);
          if (score > g.best) { g.best = score; g.newBest = true; saveBest(score); }
        }
      }
      setFrame((f) => (f + 1) % 1000000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // keys: from the page, and from the system (Rust claw_keys) when this window isn't focused
  useEffect(() => {
    if (inTauri()) invoke("claw_focus").catch(() => {});
    const onDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { onExitRef.current(); return; }
      if (e.key === " " || e.key === "ArrowUp" || e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat) pressRef.current();
      }
    };
    window.addEventListener("keydown", onDown);
    let polling = true;
    let was = { drop: false, quit: false };
    (async () => {
      while (polling && inTauri()) {
        try {
          const k = await invoke<{ drop: boolean; quit: boolean }>("claw_keys");
          if (!polling) break;
          if (k.drop && !was.drop) pressRef.current();
          if (k.quit && !was.quit) { onExitRef.current(); break; }
          was = k;
        } catch { break; }
        await new Promise((r) => setTimeout(r, 20));
      }
    })();
    return () => { polling = false; window.removeEventListener("keydown", onDown); };
  }, []);

  const g = game.current;
  const score = Math.floor(g.run * SCORE_RATE);
  return (
    <div className="runner-game" role="application" aria-label="티키 달리기" style={{ "--rg-ground": `${GROUND}px` } as CSSProperties} onContextMenu={(e) => e.preventDefault()}>
      <div className="rg-hud">
        <span className="claw-score rg-score"><span className="label">수익률</span><b>+{score.toLocaleString()}%</b></span>
        <span className="claw-score rg-best"><span className="label">최고</span><b>+{g.best.toLocaleString()}%</b></span>
        <button type="button" className="rg-quit" onClick={() => onExitRef.current()}>그만하기</button>
      </div>
      {/* the ground, its dashes sliding by */}
      <div className="rg-ground" style={{ backgroundPositionX: `${-g.ground}px` }} />
      {g.candles.map((c, i) => (
        <svg key={i} className="rg-candle" style={{ left: c.x, width: c.w, height: c.h + 16 }} viewBox={`0 0 ${c.w} ${c.h + 16}`} aria-hidden="true">
          <path d={`M${c.w / 2} 1V9M${c.w / 2} ${c.h + 7}V${c.h + 15}`} stroke="#1f1f1f" strokeWidth="2.5" strokeLinecap="round" />
          <rect x="1.5" y="8" width={c.w - 3} height={c.h} rx="4" fill={c.up ? "#f04452" : "#3182f6"} stroke="#1f1f1f" strokeWidth="2.5" />
        </svg>
      ))}
      <div
        className={`rg-ticky${g.phase === "run" && g.y === 0 ? " running" : ""}`}
        style={{ left: TICKY_X, width: TICKY_W, height: TICKY_H, transform: `translateY(${-g.y}px)` }}
        dangerouslySetInnerHTML={{ __html: g.phase === "over" ? OVER_SVG : RUN_SVG }}
      />
      {g.phase !== "run" && (
        <div className="rg-card">
          {g.phase === "ready" ? (
            <>
              <b>티키 달리기</b>
              <p>다가오는 캔들을 뛰어넘어 수익률을 올려요</p>
              <p className="rg-keys"><kbd>SPACE</kbd> 점프 · <kbd>Esc</kbd> 그만하기</p>
            </>
          ) : (
            <>
              <b>{g.newBest ? "최고 기록!" : "물렸다..."}</b>
              <p>수익률 <strong>+{score.toLocaleString()}%</strong></p>
              <p className="rg-keys"><kbd>SPACE</kbd> 다시 달리기 · <kbd>Esc</kbd> 그만하기</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
