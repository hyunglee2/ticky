// Tickies live along the bottom of the screen like desktop pets:
//   - they wander: walk a while, rest a while, turn around. Mood sets the pace (excited ones
//     scurry, sad ones shuffle, melted/asleep ones stay put). Hovering stops one so its card can be read.
//   - they can be picked up (drag), dangled, and thrown: gravity, bounces off the screen edges,
//     a hard landing leaves them dizzy for a moment.
//   - a click is a poke; two Tickies walking into each other sometimes stop and chat.
// Positions are written straight to the DOM every frame (transform + data attributes) so moving
// doesn't re-render React. Reactions that need words go to the Pet as a "ticky" DOM event.
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { MoodKey } from "./ticky/moods";
import { areRivals, sectorOf, type Sector } from "./ticky/sectors";
import { inTauri } from "./clickThrough";
import { claw, CLAW, chuteEdge, chuteX, PRIZE_STAY, type ClawResult } from "./claw";

/** walking speed in px per second at the normal size */
const SPEED: Record<MoodKey, number> = {
  // a real market spends most of the day in the quiet moods, so those still get a lively stroll
  boom: 85, cheer: 72, happy: 60, good: 52, calm: 44, sulky: 34, sad: 24,
  shock: 0, melt: 0, blast: 0, sleep: 0, offline: 0,
  alarm: 95, // scurries around sounding the alarm
};

const NIGHT_PACE = 0.5;    // a US Ticky resting in Korean daytime strolls at this share of its pace
const CLAW_PACE = 0.6;     // 인형뽑기: walking pace during the game
const EDGE = 16;          // keep clear of the screen edges (room for the hover card too)
const UNITS_TO_PX = 88 / 120; // the Ticky's SVG is 120 units wide, drawn 88px wide at normal size
const TOOLBAR_GAP = 12;   // and of the toolbar in the bottom-right corner

// throwing
const GRAVITY = 2600;     // px/s²
const BOUNCE = 0.42;      // how much upward speed survives hitting the ground
const WALL_BOUNCE = 0.55; // and sideways speed hitting a screen edge
const MAX_THROW = 3200;   // px/s
// how it takes the landing: pure chance, not how hard it was thrown (nothing for the user to
// figure out — every landing is a little surprise). Shares add up to 1.
const LAND_ODDS = { crash: 0.1, huff: 0.15, shy: 0.2, fun: 0.3, relief: 0.25 };
const DIZZY_MS = 2600;
const RIGHT_PAUSE = 220; // ms lying tilted after landing before it gets up
const RIGHT_MS = 300;     // ms to stand up
// a thrown Ticky flying into one on the ground: 쿵! it bounces back, the other gets knocked flying
const HIT_SPEED = 500;    // px/s: slower than this, it just drops past
const HIT_GAP = 700;      // ms before the same two can collide again
const KNOCK_UP = 520;     // px/s: how high the one hit gets knocked
const KNOCK_CARRY = 0.6;  // …and how much of the thrower's sideways speed it takes
// 출근 / 퇴근 (switching layouts). Each Ticky goes on its own, a beat apart: most say goodbye,
// and it vanishes in a puff of smoke. Coming in, each pops up out of a puff of smoke at its own
// spot across the screen, some say hello, and off they go.
// When everyone is out (or in), roam.ts fires "ticky:commute-done" on window.
const POOF_MS = 650; // the puff of smoke a leaving Ticky vanishes in
const TALK_CHANCE = 0.6;          // not everyone says something
const DRAG_SLOP = 4;      // px of movement before a press becomes a pick-up instead of a poke

// meeting another Ticky
const MEET_CHANCE = 0.6;
const MEET_COOLDOWN = 45_000; // per pair, whether or not they stopped to chat
const MEET_PAUSE = 3200;
const MEET_HOP_CHANCE = 0.12;
const IDLE_HOP_CHANCE = 0.1; // a little hop when it stops for a rest
const PASS_CHANCE = 0.7; // when they don't chat: walk past each other (else both turn around)

/** What the Pet component hears about (see Pet.tsx) */
export type TickyEvent =
  | { kind: "grab" }
  | { kind: "throw"; speed: number } // let go (speed in px/s; small = just dropped)
  | { kind: "land" }
  | { kind: "crash" }
  | { kind: "knocked" }                // landed after another Ticky was thrown into it
  | { kind: "bumped" }                 // landed after being thrown into another Ticky
  | { kind: "huff" }
  | { kind: "shy" }
  | { kind: "fun" }
  | { kind: "poke" }
  | { kind: "meet"; other: MoodKey; turn: 0 | 1; roll: number; sector?: Sector; rival?: boolean } // turn: who speaks first; roll: shared, so a set dialogue lines up; rival: built to move opposite ways
  | { kind: "won" }                    // 인형뽑기: dropped in the 출구 (and wearing the 선물 상자 옷 for a while)
  | { kind: "dodge" }                  // 인형뽑기: the claw closed on it and missed
  | { kind: "leave"; talk: boolean }   // 퇴근: bows goodbye before walking off
  | { kind: "arrive"; talk: boolean }; // 출근: walked in, bows hello

interface Walker {
  x: number;            // left edge, px from the window's left
  y: number;            // height above the ground, px
  vx: number;           // px/s while flying
  vy: number;           // px/s, up is positive
  mode: "ground" | "held" | "air";
  angle: number;        // tilt in degrees (dangling, tumbling through the air)
  rightFrom: number;    // after landing: the tilt it lay at, and when it starts getting up
  rightAt: number;      //   (0 = standing)
  dir: 1 | -1;
  walking: boolean;
  until: number;        // when the current walk / rest ends (performance.now ms)
  dizzyUntil: number;
  hit?: "thrower" | "knocked"; // flew into another Ticky / got knocked flying by one (until it lands)
  boxUntil?: number;    // 인형뽑기: a prize stays in the 출구 until then
  commute?: { kind: "in" | "out"; phase: "wait" | "poof" | "done"; until: number };
}

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const tell = (el: Element, detail: TickyEvent) => el.dispatchEvent(new CustomEvent("ticky", { detail }));

/** A burst of little sparkles flying out from the Ticky as it pops up (출근). */
const SPARK_COLORS = ["#ffd43b", "#ff8fa6", "#74c0fc", "#b197fc", "#69db7c", "#ffa94d"];
/** 쿵!: a word popping out where two Tickies collide */
function thud(el: HTMLElement, side: 1 | -1) {
  const p = document.createElement("span");
  p.className = "thud";
  p.textContent = "쿵!";
  p.style.setProperty("--side", String(side));
  el.appendChild(p);
  setTimeout(() => p.remove(), 750);
}

function sparkle(el: HTMLElement) {
  const host = el; // on the Ticky itself, not its body (which shrinks away when it vanishes)
  const n = 12;
  for (let i = 0; i < n; i++) {
    const p = document.createElement("span");
    const a = (i / n) * Math.PI * 2 + rand(-0.25, 0.25);
    const d = rand(34, 62);
    p.className = Math.random() < 0.5 ? "spark-p star" : "spark-p";
    p.style.setProperty("--dx", `${Math.cos(a) * d}px`);
    p.style.setProperty("--dy", `${Math.sin(a) * d * 0.8 - 10}px`);
    p.style.setProperty("--c", SPARK_COLORS[i % SPARK_COLORS.length]);
    p.style.animationDelay = `${rand(0, 80)}ms`;
    host.appendChild(p);
    setTimeout(() => p.remove(), 900);
  }
}

/** Anyone being carried or flying? (the window keeps its full height and catches the mouse meanwhile) */
export const isGrabbing = () => !!document.querySelector('.pet[data-held="1"], .pet[data-air="1"]');

export function useRoaming(moods: Record<string, MoodKey>) {
  const moodsRef = useRef(moods);
  moodsRef.current = moods;

  useEffect(() => {
    const walkers = new Map<string, Walker>();
    const metAt = new Map<string, number>();
    const bumps = new Map<string, "meet" | "pass" | "turn">(); // what two touching Tickies decided
    const hitAt = new Map<string, number>(); // when two last collided (a thrown one into another)
    let last = performance.now();
    let raf = 0;
    let commuteDone = false;
    let bounds = { minX: EDGE, maxX: 600, maxY: 400 }; // updated every frame, per Ticky width

    // ---- pick up / throw / poke -------------------------------------------------------------
    // Screen coordinates, not client ones: the window grows taller mid-drag, which moves client y.
    let press: {
      el: HTMLElement; w: Walker; id: number; sx: number; sy: number; x0: number; y0: number;
      dragging: boolean; samples: { t: number; x: number; y: number }[];
    } | null = null;

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest("button, .menu, .card, .tip")) return;
      const el = target.closest<HTMLElement>(".pet[data-symbol]");
      if (!el) return;
      const w = el.dataset.pinned ? undefined : walkers.get(el.dataset.symbol!);
      if (!w) { // preview lineup: pokes only
        press = null;
        tell(el, { kind: "poke" });
        return;
      }
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch { /* not a live pointer; window listeners still follow it */ }
      press = { el, w, id: e.pointerId, sx: e.screenX, sy: e.screenY, x0: w.x, y0: w.y, dragging: false, samples: [] };
    };

    const onMove = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      const dx = e.screenX - press.sx, dy = e.screenY - press.sy;
      if (!press.dragging) {
        if (Math.hypot(dx, dy) < DRAG_SLOP) return;
        press.dragging = true;
        press.w.mode = "held";
        press.w.rightAt = 0;
        press.w.walking = false;
        delete press.w.hit;
        press.el.dataset.held = "1";
        // the hop animation shares the body with the wriggle: clear it so the wriggle shows
        delete press.el.dataset.hop;
        tell(press.el, { kind: "grab" });
        // room to lift it: the window takes the full screen height until it lands
        if (inTauri()) invoke("dock_bottom", { height: window.screen.availHeight }).catch(() => {});
        window.dispatchEvent(new Event("ticky:regions"));
      }
      const w = press.w;
      const nx = clamp(press.x0 + dx, bounds.minX, bounds.maxX);
      const ny = clamp(press.y0 - dy, 0, bounds.maxY);
      // dangle: lean against the direction it's being dragged
      w.angle = clamp(w.angle * 0.8 - (nx - w.x) * 0.9, -28, 28);
      w.x = nx;
      w.y = ny;
      const t = performance.now();
      press.samples.push({ t, x: e.screenX, y: e.screenY });
      while (press.samples.length > 2 && t - press.samples[0].t > 90) press.samples.shift();
    };

    const onUp = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      const { el, w, dragging, samples } = press;
      press = null;
      if (!dragging) {
        tell(el, { kind: "poke" });
        return;
      }
      // throw with the speed of the last ~90 ms of the drag
      const a = samples[0], b = samples[samples.length - 1];
      const dt = a && b && b.t > a.t ? (b.t - a.t) / 1000 : 0;
      w.vx = dt ? clamp((b.x - a.x) / dt, -MAX_THROW, MAX_THROW) : 0;
      w.vy = dt ? clamp(-(b.y - a.y) / dt, -MAX_THROW, MAX_THROW) : 0;
      w.mode = "air";
      delete el.dataset.held;
      el.dataset.air = "1";
      tell(el, { kind: "throw", speed: Math.hypot(w.vx, w.vy) });
    };

    // ---- 인형뽑기 (claw.ts): move the claw, take hold, lift, carry to the 출구 ----------------------
    const clawSay = (r: ClawResult) => window.dispatchEvent(new CustomEvent<ClawResult>("ticky:claw", { detail: r }));
    /** let the Ticky in the claw go: it falls like a dropped one */
    const letGo = (p: { el: HTMLElement; w: Walker }) => {
      p.w.mode = "air";
      p.w.vx = p.w.vy = 0;
      delete p.el.dataset.held;
      p.el.dataset.air = "1";
      tell(p.el, { kind: "throw", speed: 0 });
      claw.holding = null;
    };
    const startSlip = (now: number) => {
      if (claw.slipUntil || !claw.holding) return;
      claw.slipUntil = now + CLAW.SLIP_MS;
      claw.slipAt = Infinity; // (once)
      claw.dropAtX = -Infinity;
    };
    let clawBelow = 70; // the claw's floor, px above the window's bottom (measured on a standing Ticky)
    const stepClaw = (now: number, dt: number, placed: { el: HTMLElement; w: Walker; width: number; symbol: string }[]) => {
      const held = claw.holding ? placed.find((p) => p.symbol === claw.holding) : undefined;
      if (claw.holding && (!claw.on || !held)) { // game over (or that Ticky's gone): drop it
        if (held) letGo(held);
        claw.holding = null;
      }
      // dropped in the 출구 and landed: a win
      if (claw.prize) {
        const p = placed.find((q) => q.symbol === claw.prize);
        if (!p) claw.prize = null;
        else if (p.w.mode === "ground") {
          p.w.boxUntil = now + PRIZE_STAY; // waits in the 출구 a moment, then walks out
          clawSay({ type: "won", symbol: claw.prize });
          claw.prize = null;
        }
      }
      if (!claw.on) return;

      const toward = (target: number) => {
        const d = target - claw.x, step = CLAW.MOVE * dt;
        claw.x = Math.abs(d) <= step ? target : claw.x + Math.sign(d) * step;
        return Math.abs(d) <= step;
      };
      const minX = EDGE + 24, maxX = window.innerWidth - EDGE - 24;
      // the floor: the claw's tip comes down to about the middle of a Ticky's drawing
      // the floor: the claw's tip comes down to about the middle of a Ticky's drawing.
      // The board is the machine's top plus the bottom half of the screen (and at least BOARD_DROP of drop); claw heights
      // are measured from the board's top
      // Measured on a Ticky standing on the ground: one being thrown or carried is up in the air
      // (it would lift the whole board off the top of the screen); none standing: the last measure.
      const standing = placed.find((p) => p.w.mode === "ground" && !p.w.y && Math.abs(p.w.angle) < 1);
      const art = standing?.el.querySelector(".art")?.getBoundingClientRect();
      if (art && art.height) clawBelow = window.innerHeight - (art.bottom - art.height * 0.55);
      const below = clawBelow;
      const board = Math.round(Math.min(window.screen.availHeight,
        Math.max(CLAW.REST + CLAW.BOARD_DROP + below, CLAW.TOP + window.screen.availHeight * CLAW.BOARD_SHARE)));
      const game = document.querySelector<HTMLElement>(".claw-game");
      if (game && !(Math.abs(parseFloat(game.style.height) - board) <= 1)) game.style.height = `${board}px`;
      const floor = board - below;

      // slipping out of the grip: the prongs loosen and it slides down them, then falls
      if (claw.slipUntil) {
        const t = clamp(1 - (claw.slipUntil - now) / CLAW.SLIP_MS, 0, 1);
        claw.closed = 1 - 0.3 * t;
        claw.slide = 18 * t * t;
        if (t >= 1) {
          if (held) { letGo(held); clawSay({ type: "slip", symbol: held.symbol }); }
          claw.slipUntil = 0;
          claw.slide = 0;
        }
      }

      switch (claw.phase) {
        case "aim":
          claw.x = clamp(claw.x + claw.move * CLAW.MOVE * dt, minX, maxX);
          claw.tip += (CLAW.REST - claw.tip) * Math.min(1, dt * 8);
          if (claw.drop) { claw.drop = false; claw.phase = "drop"; }
          break;
        case "drop":
          claw.tip = Math.min(floor, claw.tip + CLAW.DOWN * dt);
          if (claw.tip >= floor) { claw.phase = "close"; claw.until = now + CLAW.CLOSE_MS; }
          break;
        case "close": {
          claw.closed = clamp(1 - (claw.until - now) / CLAW.CLOSE_MS, 0, 1);
          if (now < claw.until) break;
          claw.closed = 1;
          // anyone standing right under it? (the claw has to be over the middle of its body). In a
          // huddle it takes one not yet caught (no 선물 상자 옷) first, then the nearest
          const off = (p: { w: Walker; width: number }) => Math.abs(p.w.x + p.width / 2 - claw.x);
          const caught = (p: { el: HTMLElement }) => (p.el.dataset.gift ? 1 : 0);
          const under = placed
            .filter((p) => p.w.mode === "ground" && !p.w.commute && off(p) < p.width * CLAW.ZONE)
            .sort((a, b) => caught(a) - caught(b) || off(a) - off(b))[0];
          if (under && Math.random() < CLAW.GRIP) {
            claw.holding = under.symbol;
            claw.grabTip = claw.tip;
            claw.slipAt = Math.random() < CLAW.SLIP ? rand(30, Math.max(40, (floor - CLAW.REST) * 0.8)) : Infinity;
            under.w.mode = "held";
            under.w.walking = false;
            under.w.rightAt = 0;
            delete under.el.dataset.hop;
            under.el.dataset.held = "1";
            tell(under.el, { kind: "grab" });
          } else {
            clawSay({ type: "miss", symbol: under?.symbol });
          }
          claw.phase = "lift";
          break;
        }
        case "lift":
          claw.tip = Math.max(CLAW.REST, claw.tip - CLAW.UP * dt);
          if (held && claw.grabTip - claw.tip >= claw.slipAt) startSlip(now); // loses it on the way up
          if (claw.tip <= CLAW.REST) {
            if (claw.holding) {
              // the jolt at the top shakes it loose now and then
              if (Math.random() < CLAW.JOLT) startSlip(now);
              claw.phase = "carry";
              // now and then it falls out somewhere between here and the 출구
              const far = claw.x - 20 > chuteX() + 60; // (not when it's already by the 출구)
              claw.dropAtX = far && Math.random() < CLAW.CARRY_SLIP ? rand(chuteX() + 60, claw.x - 20) : -Infinity;
            }
            else { claw.phase = "open"; claw.until = now + CLAW.OPEN_MS; }
          }
          break;
        case "carry":
          if (held && claw.x <= claw.dropAtX) startSlip(now); // falls out on the way over
          // (an empty claw still goes over to the 출구 and opens, like a real one)
          if (toward(chuteX())) {
            if (held) { letGo(held); claw.prize = held.symbol; }
            claw.phase = "open";
            claw.until = now + CLAW.OPEN_MS;
          }
          break;
        case "open":
          claw.closed = clamp((claw.until - now) / CLAW.OPEN_MS, 0, 1);
          if (now >= claw.until) { claw.closed = 0; claw.phase = "aim"; claw.drop = false; }
          break;
      }
      if (game) {
        game.style.setProperty("--cx", `${claw.x.toFixed(1)}px`);
        game.style.setProperty("--tip", `${claw.tip.toFixed(1)}px`);
        game.style.setProperty("--close", claw.closed.toFixed(3));
        game.dataset.phase = claw.phase;
      }
    };

    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);

    // ---- every frame --------------------------------------------------------------------------
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); // seconds; capped so a hidden tab doesn't teleport
      last = now;
      const toolbar = document.querySelector<HTMLElement>(".toolbar");
      const rightLimit = window.innerWidth - EDGE - (toolbar ? toolbar.offsetWidth + TOOLBAR_GAP : 0);
      const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--s")) || 1;

      const placed: { el: HTMLElement; w: Walker; width: number; symbol: string }[] = [];
      let arrivals = 0; // Tickies appearing together get their own stretch of the screen each
      const arriving = document.querySelectorAll('.pet[data-commute="in"]').length;
      for (const el of document.querySelectorAll<HTMLElement>(".pet[data-symbol]:not([data-pinned])")) {
        const symbol = el.dataset.symbol!;
        const width = el.offsetWidth;
        const maxX = Math.max(EDGE, rightLimit - width);
        const maxY = Math.max(0, window.screen.availHeight - el.offsetHeight - 40);
        let w = walkers.get(symbol);
        if (!w) {
          // newcomers drop in somewhere random and rest a moment first
          w = {
            x: rand(EDGE, maxX), y: 0, vx: 0, vy: 0, mode: "ground", angle: 0, rightFrom: 0, rightAt: 0,
            dir: Math.random() < 0.5 ? -1 : 1, walking: false, until: now + rand(300, 2500), dizzyUntil: 0,
          };
          walkers.set(symbol, w);
        }
        if (press?.w === w) bounds = { minX: EDGE, maxX, maxY };

        // 출근 / 퇴근 (App sets data-commute while the layout switches)
        const commute = el.dataset.commute as "in" | "out" | undefined;
        if (!commute && w.commute) delete w.commute;
        if (commute && w.mode === "ground") {
          if (w.commute?.kind !== commute) {
            w.rightAt = 0;
            w.angle = w.y = 0;
            w.walking = false;
            if (commute === "out") {
              // nearest the exit goes first, a little apart from each other
              const delay = (1 - w.x / window.innerWidth) * 600 + rand(0, 600);
              w.commute = { kind: "out", phase: "wait", until: now + delay };
            } else {
              delete el.dataset.poof; // (came back before the layout finished switching)
              // pops up out of a puff of smoke at its own spot across the screen, at its own moment
              const slot = arrivals++;
              w.x = clamp(EDGE + (maxX - EDGE) * ((slot + rand(0.15, 0.85)) / Math.max(1, arriving)), EDGE, maxX);
              w.dir = Math.random() < 0.5 ? -1 : 1;
              delete el.dataset.shown; // stays hidden until its puff (App.css)
              w.commute = { kind: "in", phase: "wait", until: now + rand(0, 900) };
            }
          }
          const c = w.commute!;
          if (c.kind === "out") {
            if (c.phase === "wait" && now >= c.until) {
              // says goodbye (maybe) and vanishes in a puff of smoke (App.css: data-poof)
              tell(el, { kind: "leave", talk: Math.random() < TALK_CHANCE });
              c.phase = "poof";
              c.until = now + POOF_MS;
              el.dataset.poof = "1";
            } else if (c.phase === "poof" && now >= c.until) {
              c.phase = "done";
            }
          } else {
            if (c.phase === "wait" && now >= c.until) {
              // poof: shows up with a puff of smoke (App.css: data-appear); some say hello
              el.dataset.shown = "1";
              el.dataset.appear = "1";
              sparkle(el);
              setTimeout(() => delete el.dataset.appear, POOF_MS + 50);
              if (Math.random() < 0.8) tell(el, { kind: "arrive", talk: true });
              c.phase = "poof";
              c.until = now + POOF_MS;
            } else if (c.phase === "poof" && now >= c.until) {
              // and off it goes, wandering as usual
              c.phase = "done";
              w.until = now + rand(600, 1800);
            }
          }
          el.dataset.righting = "0";
          // arrived and wandering off: from here the usual walking below takes over
          if (!(c.kind === "in" && c.phase === "done")) {
            placed.push({ el, w, width, symbol });
            continue;
          }
        }

        if (w.mode === "held" && claw.holding === symbol) {
          // in the 인형뽑기 claw: hangs from it, swinging a little as it moves
          const nx = clamp(claw.x - width / 2, 0, Math.max(0, window.innerWidth - width));
          w.angle = clamp(w.angle * 0.9 - (nx - w.x) * 0.6, -20, 20);
          w.x = nx;
          w.y = Math.max(0, claw.grabTip - claw.tip - claw.slide);
        } else if (w.mode === "held") {
          w.angle *= 0.9; // swings back to hanging straight when the hand stops
        } else if (w.mode === "air") {
          w.vy -= GRAVITY * dt;
          w.x += w.vx * dt;
          w.y += w.vy * dt;
          // a hard sideways throw spins it head over heels; a gentle one just tilts
          w.angle = clamp(w.angle + w.vx * dt * 0.25, -40, 40);
          if (w.x < EDGE) { w.x = EDGE; w.vx = -w.vx * WALL_BOUNCE; }
          if (w.x > maxX) { w.x = maxX; w.vx = -w.vx * WALL_BOUNCE; }
          if (w.y > maxY) { w.y = maxY; w.vy = -Math.abs(w.vy) * WALL_BOUNCE; }
          if (w.y <= 0) {
            w.y = 0;
            const impact = -w.vy;
            w.vy = impact * BOUNCE;
            w.vx *= 0.7;
            if (w.vy < 140) {
              // settled
              w.mode = "ground";
              w.vx = w.vy = 0;
              // lies where it fell for a beat, then gets up (see below)
              if (Math.abs(w.angle) > 2) { w.rightFrom = w.angle; w.rightAt = now + RIGHT_PAUSE; }
              else w.angle = 0;
              delete el.dataset.air;
              // after a collision: the one knocked flying lands dazed, the thrower sheepish
              if (w.hit) {
                const knocked = w.hit === "knocked";
                delete w.hit;
                if (knocked) w.dizzyUntil = now + DIZZY_MS;
                w.walking = false;
                w.until = now + (knocked ? DIZZY_MS : 900) + rand(400, 1200);
                tell(el, { kind: knocked ? "knocked" : "bumped" });
                placed.push({ el, w, width, symbol });
                continue;
              }
              let roll = Math.random();
              const pick = (share: number) => (roll -= share) < 0;
              const crashed = pick(LAND_ODDS.crash);
              const huff = !crashed && pick(LAND_ODDS.huff);
              const shy = !crashed && !huff && pick(LAND_ODDS.shy);
              const fun = !crashed && !huff && !shy && pick(LAND_ODDS.fun);
              if (crashed) w.dizzyUntil = now + DIZZY_MS;
              // 흥: turns its back on you, a beat after landing
              if (huff) setTimeout(() => { w.dir = w.dir === 1 ? -1 : 1; }, 450);
              w.walking = false;
              w.until = now + (crashed ? DIZZY_MS : huff ? 1600 : 0) + rand(600, 1800);
              if (fun) el.dataset.hop = el.dataset.hop === "a" ? "b" : "a"; // hops for joy
              tell(el, { kind: crashed ? "crash" : huff ? "huff" : shy ? "shy" : fun ? "fun" : "land" });
            }
          }
        } else {
          // getting up after a landing: a short pause, then one smooth push upright with a small hop
          if (w.rightAt) {
            const t = (now - w.rightAt) / RIGHT_MS;
            if (t >= 1) {
              w.angle = w.y = 0;
              w.rightAt = 0;
            } else if (t > 0) {
              const ease = 1 - Math.pow(1 - t, 3);
              w.angle = w.rightFrom * (1 - ease);
              w.y = Math.sin(Math.PI * t) * 5;
            }
          }
          el.dataset.righting = w.rightAt ? "1" : "0";
          const stay = el.dataset.stay === "1";
          const dizzy = now < w.dizzyUntil;
          // small Tickies walk a bit slower, but not in proportion (or "작게" looks sluggish)
          // 인형뽑기: everyone strolls slower, and holds still while the claw comes down (so a good
          // aim is what counts, not luck with where they wander)
          const speed = SPEED[moodsRef.current[symbol] ?? "calm"] * Math.sqrt(scale) * (el.dataset.night ? NIGHT_PACE : 1) * (claw.on ? CLAW_PACE : 1);
          const clawComing = claw.on && (claw.phase === "drop" || claw.phase === "close");
          // 인형뽑기: the 출구 in the bottom-left is fenced off. One that's in it (a prize, or one that
          // fell in) waits a moment, then walks out to the right (or, if it can't walk, pops out)
          const fence = claw.on ? chuteEdge() : EDGE;
          const inBox = w.x < fence - 1;
          const held = speed === 0 || stay || dizzy || !!w.rightAt || el.matches(":hover") || clawComing;
          if (inBox) {
            const waiting = now < (w.boxUntil ?? 0) || dizzy || !!w.rightAt;
            if (!waiting && speed === 0) w.x = fence;
            w.walking = !waiting && speed > 0;
            w.dir = 1;
            w.until = now + 800;
          } else if (held) {
            w.walking = false;
          } else if (now >= w.until) {
            w.walking = !w.walking;
            w.until = now + (w.walking ? rand(2500, 6000) : rand(600, 2200)); // short rests: lively
            if (w.walking && Math.random() < 0.4) w.dir = w.dir === 1 ? -1 : 1;
            // stopping now and then with a little hop, or a look the other way
            if (!w.walking) {
              const r = Math.random();
              if (r < IDLE_HOP_CHANCE) el.dataset.hop = el.dataset.hop === "a" ? "b" : "a";
              else if (r < IDLE_HOP_CHANCE + 0.25) setTimeout(() => { if (!w.walking) w.dir = w.dir === 1 ? -1 : 1; }, rand(300, 900));
            }
          }
          if (w.walking) w.x += w.dir * speed * dt;
          if (!inBox && w.x <= fence) { w.x = fence; w.dir = 1; }
          if (w.x >= maxX) { w.x = maxX; w.dir = -1; }
          el.dataset.dizzy = dizzy ? "1" : "0";
        }
        placed.push({ el, w, width, symbol });
      }

      stepClaw(now, dt, placed);

      // a thrown Ticky flying into one on the ground: 쿵! The thrower bounces back off it and the
      // other is knocked flying the way the thrower was going (each lands with its own reaction)
      for (const f of placed) {
        if (f.w.mode !== "air" || f.w.hit === "knocked" || Math.hypot(f.w.vx, f.w.vy) < HIT_SPEED) continue;
        for (const o of placed) {
          if (o === f || o.w.mode !== "ground" || o.w.commute || o.el.dataset.away || claw.holding === o.symbol) continue;
          const fc = f.w.x + f.width / 2, oc = o.w.x + o.width / 2;
          if (Math.abs(fc - oc) > (f.width + o.width) * 0.3 || f.w.y > o.el.offsetHeight * 0.6) continue;
          const pair = f.symbol < o.symbol ? `${f.symbol}|${o.symbol}` : `${o.symbol}|${f.symbol}`;
          if (now - (hitAt.get(pair) ?? -Infinity) < HIT_GAP) continue;
          hitAt.set(pair, now);
          const side: 1 | -1 = (Math.sign(f.w.vx) || (oc >= fc ? 1 : -1)) as 1 | -1;
          o.w.mode = "air";
          o.w.vx = f.w.vx * KNOCK_CARRY + side * 160;
          o.w.vy = KNOCK_UP;
          o.w.walking = false;
          o.w.rightAt = 0;
          o.w.hit = "knocked";
          o.el.dataset.air = "1";
          delete o.el.dataset.hop;
          tell(o.el, { kind: "throw", speed: Math.hypot(o.w.vx, o.w.vy) }); // a flying face
          f.w.vx = -f.w.vx * 0.35;
          f.w.vy = Math.max(f.w.vy, 360);
          f.w.hit = "thrower";
          thud(o.el, side);
          break;
        }
      }

      // 출근 / 퇴근 finished for everyone? tell App once
      const commuters = placed.filter((p) => p.w.commute);
      if (!commuters.length) commuteDone = false;
      else if (!commuteDone && commuters.every((p) => p.w.commute!.phase === "done")) {
        commuteDone = true;
        window.dispatchEvent(new Event("ticky:commute-done"));
      }

      // Tickies on the ground walking into each other: now and then they stop and chat; otherwise
      // usually one just walks past the other (in front of it), and sometimes both turn around.
      // Decided once per bump and kept until they're apart again.
      const grounded = placed.filter((p) => p.w.mode === "ground" && !p.w.commute).sort((a, b) => a.w.x - b.w.x);
      const touching = new Set<string>();
      for (let i = 0; i + 1 < grounded.length; i++) {
        const a = grounded[i], b = grounded[i + 1];
        if (b.w.x - a.w.x >= a.width * 0.75) continue;
        const pair = a.symbol < b.symbol ? `${a.symbol}|${b.symbol}` : `${b.symbol}|${a.symbol}`;
        touching.add(pair);
        if (bumps.get(pair) === "pass") continue; // already walking past each other
        const closing = (a.w.walking && a.w.dir === 1) || (b.w.walking && b.w.dir === -1);
        if (!closing) continue;
        if (!bumps.has(pair)) {
          if (now - (metAt.get(pair) ?? -Infinity) >= MEET_COOLDOWN && Math.random() < MEET_CHANCE) {
            metAt.set(pair, now);
            bumps.set(pair, "meet");
            for (const p of [a, b]) { p.w.walking = false; p.w.until = now + MEET_PAUSE; }
            a.w.dir = 1;  // face each other
            b.w.dir = -1;
            // only now and then do they hop for joy; usually they just stop and talk
            if (Math.random() < MEET_HOP_CHANCE) for (const p of [a, b]) p.el.dataset.hop = p.el.dataset.hop === "a" ? "b" : "a";
            const roll = Math.random();
            const sa = sectorOf(a.symbol);
            const sector = sa && sa === sectorOf(b.symbol) ? sa : undefined; // same industry: they talk shop
            const rival = areRivals(a.symbol, b.symbol); // SOXL and SOXS: they bicker
            tell(a.el, { kind: "meet", other: moodsRef.current[b.symbol] ?? "calm", turn: 0, roll, sector, rival });
            setTimeout(() => tell(b.el, { kind: "meet", other: moodsRef.current[a.symbol] ?? "calm", turn: 1, roll, sector, rival }), 900);
            continue;
          }
          if (Math.random() < PASS_CHANCE) {
            bumps.set(pair, "pass");
            // the one on the move goes in front
            const mover = a.w.walking && a.w.dir === 1 ? a : b;
            mover.el.style.zIndex = "3";
            continue;
          }
          bumps.set(pair, "turn");
        }
        if (bumps.get(pair) === "meet") continue;
        if (a.w.walking && a.w.dir === 1) a.w.dir = -1;
        if (b.w.walking && b.w.dir === -1) b.w.dir = 1;
      }
      // apart again: forget the decision (and put a passer back at normal depth)
      for (const pair of [...bumps.keys()]) {
        if (touching.has(pair)) continue;
        bumps.delete(pair);
        for (const sym of pair.split("|")) {
          const p = placed.find((q) => q.symbol === sym);
          if (p && ![...bumps.entries()].some(([k, v]) => v === "pass" && k.split("|").includes(sym))) p.el.style.zIndex = "";
        }
      }

      for (const { el, w } of placed) {
        // match the stepping to the ground speed: quicker, longer steps when excited,
        // slow short shuffles when sad. The planted foot travels a full stride per half cycle.
        const base = SPEED[moodsRef.current[el.dataset.symbol!] ?? "calm"] * (el.dataset.night ? NIGHT_PACE : 1);
        if (base > 0) {
          const step = Math.min(0.8, Math.max(0.25, 0.45 * Math.sqrt(22 / base)));
          const stride = (base * step) / 2 / UNITS_TO_PX; // in SVG units at normal size
          el.style.setProperty("--step", `${step.toFixed(3)}s`);
          el.style.setProperty("--half", `${(stride / 2).toFixed(2)}px`);
        }
        const lift = w.y ? ` translateY(${-Math.round(w.y)}px)` : "";
        const tilt = Math.abs(w.angle) > 0.5 ? ` rotate(${w.angle.toFixed(1)}deg)` : "";
        el.style.transform = `translateX(${Math.round(w.x)}px)${lift}${tilt}`;
        el.dataset.walking = w.walking ? "1" : "0";
        el.dataset.dir = w.dir === 1 ? "right" : "left";
      }
      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);
}
