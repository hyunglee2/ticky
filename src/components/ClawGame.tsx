import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "../clickThrough";
import { EV, on, send } from "../sync";
import { claw, CLAW, GIFT_MS, type ClawResult } from "../claw";
import type { TickyEvent } from "../roam";

// 인형뽑기 (see claw.ts): the rail, the claw and the 출구 over the whole Tickies' window.
// Keys only: hold ← → to move along the rail, Space / Enter / ↓ to go down, Esc to stop.
// roam.ts moves the claw and the Tickies.
// 미션: from the first Ticky dropped in the 출구, get every Ticky on screen in before that first
// one's 선물 상자 옷 comes off (GIFT_MS), so they're all wearing it at once. Clear it and a
// flash-game style results screen pops up with a 따란!

const TOAST_MS = 2200;
const HINT = "← → 옮기기 · 스페이스 뽑기 · Esc 그만";

/** 따란! a little fanfare, synthesized (no sound file) */
function fanfare() {
  try {
    const ctx = new AudioContext();
    const t0 = ctx.currentTime + 0.02;
    const out = ctx.createGain();
    out.gain.value = 0.12;
    out.connect(ctx.destination);
    const note = (freq: number, at: number, len: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "square";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0, t0 + at);
      g.gain.linearRampToValueAtTime(1, t0 + at + 0.01);
      g.gain.setValueAtTime(1, t0 + at + len * 0.6);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + at + len);
      o.connect(g).connect(out);
      o.start(t0 + at);
      o.stop(t0 + at + len + 0.05);
    };
    // 따 (a quick run up) … 란! (a held chord)
    [523.25, 659.25, 783.99].forEach((f, i) => note(f, i * 0.07, 0.09));
    [1046.5, 1318.5, 1568].forEach((f) => note(f, 0.24, 0.9));
    window.setTimeout(() => ctx.close().catch(() => {}), 1600);
  } catch { /* no sound: the screen still shows */ }
}

/**
 * CLAW MACHINE in puffy sticker letters (Fredoka): a pale pink halo, a white sticker edge, a deep
 * pink outline, then the letters in a pink gradient with a halftone dot shade and a gloss on top
 */
function ClawTitle() {
  const text = "CLAW MACHINE";
  const t = (props: Record<string, string | number>) => (
    <text x="160" y="45" textAnchor="middle" fontFamily="Fredoka, sans-serif" fontWeight="700" fontSize="42"
      letterSpacing="1" strokeLinejoin="round" strokeLinecap="round" {...props}>{text}</text>
  );
  return (
    <svg className="cs-title" viewBox="0 0 320 62" role="img" aria-label="CLAW MACHINE">
      <defs>
        <linearGradient id="cs-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.1" stopColor="#ffd9ea" />
          <stop offset="0.5" stopColor="#ff8ec0" />
          <stop offset="1" stopColor="#ff4f9a" />
        </linearGradient>
        <pattern id="cs-dots" width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill="#d6246e" />
        </pattern>
        <linearGradient id="cs-dot-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.35" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" stopOpacity="1" />
        </linearGradient>
        <mask id="cs-dot-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="320" height="62">
          <rect width="320" height="62" fill="url(#cs-dot-fade)" />
        </mask>
        <linearGradient id="cs-gloss" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.22" stopColor="#fff" stopOpacity="0.9" />
          <stop offset="0.4" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {t({ fill: "#ff9ec4", stroke: "#ff9ec4", strokeWidth: 19 })}
      {t({ fill: "#fff", stroke: "#fff", strokeWidth: 13 })}
      {t({ fill: "#c2255c", stroke: "#c2255c", strokeWidth: 6 })}
      {t({ fill: "url(#cs-fill)" })}
      <g mask="url(#cs-dot-mask)" opacity="0.5">{t({ fill: "url(#cs-dots)" })}</g>
      {t({ fill: "url(#cs-gloss)" })}
    </svg>
  );
}

/**
 * The sign over the rail, a pastel sticker like its letters: a soft pink bubble with a halftone
 * shade and a gloss, edged deep pink, white and a pink halo; a TICKY ribbon on its top edge,
 * CLAW MACHINE in puffy letters, a row of twinkling bulbs, and hearts and stars stuck round it
 */
function ClawSign() {
  return (
    <div className="claw-sign" role="img" aria-label="Ticky Claw Machine">
      {/* little stickers round it, in the letters' style */}
      <svg className="cs-deco heart a" viewBox="0 0 24 22" aria-hidden="true"><path d="M12 20C5 15 2 11 2 7C2 4 4.5 2 7 2C9 2 11 3 12 5C13 3 15 2 17 2C19.5 2 22 4 22 7C22 11 19 15 12 20Z" /></svg>
      <svg className="cs-deco star b" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2L14.6 8.6L21.5 9.2L16.2 13.7L17.9 20.5L12 16.8L6.1 20.5L7.8 13.7L2.5 9.2L9.4 8.6Z" /></svg>
      <svg className="cs-deco heart c" viewBox="0 0 24 22" aria-hidden="true"><path d="M12 20C5 15 2 11 2 7C2 4 4.5 2 7 2C9 2 11 3 12 5C13 3 15 2 17 2C19.5 2 22 4 22 7C22 11 19 15 12 20Z" /></svg>
      <svg className="cs-deco star d" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2L14.6 8.6L21.5 9.2L16.2 13.7L17.9 20.5L12 16.8L6.1 20.5L7.8 13.7L2.5 9.2L9.4 8.6Z" /></svg>
      <div className="cs-inner">
        {/* TICKY on a ribbon with folded tails */}
        <span className="cs-tag">
          <svg className="cs-tails" viewBox="0 0 160 30" preserveAspectRatio="none" aria-hidden="true">
            <path d="M30 7H3L12 16L3 25H30Z" />
            <path d="M130 7H157L148 16L157 25H130Z" />
          </svg>
          <b>TICKY</b>
        </span>
        <ClawTitle />
        <span className="cs-bulbs" aria-hidden="true">{Array.from({ length: 15 }, (_, i) => <i key={i} />)}</span>
      </div>
    </div>
  );
}

/** the 선물 상자 옷 as a little present, for the 게임 방법 */
const GiftIcon = () => (
  <svg viewBox="0 0 40 36" width="46" height="41" aria-hidden="true">
    <g stroke="#1f1f1f" strokeWidth="2.4" strokeLinejoin="round">
      <rect x="5" y="14" width="30" height="19" rx="3" fill="#ff8fab" />
      <rect x="3" y="9" width="34" height="7" rx="2.5" fill="#ff8fab" />
      <rect x="17" y="9" width="6" height="24" fill="#ffd43b" />
      <path d="M20 9C14 1 6 3 9 8C10.5 10 15 10 20 9ZM20 9C26 1 34 3 31 8C29.5 10 25 10 20 9Z" fill="#ffd43b" />
    </g>
  </svg>
);

/**
 * 게임 방법: dressed like the Claw Machine sign — a pink-and-yellow striped frame, a ribbon title,
 * three step tiles side by side, the 미션 in its own strip (count: Tickies to get in; under 2, no
 * 미션), and a big START
 */
function ClawIntroCard({ count, onStart }: { count: number; onStart: () => void }) {
  return (
    <div className="ci-card">
      <div className="ci-inner">
        <div className="ci-ribbon">HOW TO PLAY</div>
        <ol className="ci-tiles">
          <li>
            <i className="ci-num">1</i>
            <span className="ci-art"><kbd>←</kbd><kbd>→</kbd></span>
            <b>옮기기</b>
            <small>누르고 있으면<br />집게가 좌우로 움직여요</small>
          </li>
          <li>
            <i className="ci-num">2</i>
            <span className="ci-art"><kbd className="space">SPACE</kbd></span>
            <b>뽑기</b>
            <small>집게가 내려가서<br />티키를 잡아요</small>
          </li>
          <li>
            <i className="ci-num">3</i>
            <span className="ci-art"><GiftIcon /></span>
            <b>골인!</b>
            <small>출구에 넣으면<br />선물 상자 옷을 입어요</small>
          </li>
        </ol>
        {count >= 2 && (
          <div className="ci-mission">
            <span className="ci-mission-tag">MISSION</span>
            <p><b>티키 {count}마리를 모두 선물 상자로 만들어라!</b></p>
            <small>첫 골인부터 30초 안에 전부 출구로!</small>
          </div>
        )}
        <button type="button" className="ci-start" onClick={onStart}>START!</button>
        <p className="ci-foot"><kbd>SPACE</kbd> 시작 · <kbd>Esc</kbd> 그만하기 · 집게가 미끄러질 수도 있어요</p>
      </div>
    </div>
  );
}

/**
 * The 게임 방법 in its own window (Rust show_claw_intro: transparent, over the whole screen,
 * focused; made ahead of time and kept hidden in between): the card in the middle of the screen,
 * everything dimmed behind it. START / Space / Enter starts the game, Esc stops it; either way the
 * window hides.
 */
export function ClawIntroWindow({ count: first, clear: firstClear }: { count: number; clear?: Clear }) {
  // each showing says what to show (and the 게임 방법 how many Tickies the 미션 is for), and pops it in afresh
  const [shown, setShown] = useState<{ count: number; clear: Clear | null; n: number }>({ count: first, clear: firstClear ?? null, n: 0 });
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    const offs = [
      on<number>("ticky:claw-intro", (count) => setShown((v) => ({ count, clear: null, n: v.n + 1 }))),
      on<Clear>("ticky:claw-clear", (clear) => setShown((v) => ({ ...v, clear, n: v.n + 1 }))),
    ];
    return () => offs.forEach((off) => off());
  }, []);
  // Space / Enter: start the game (게임 방법) or carry on (미션 성공); Esc stops the game
  const done = (event: string) => {
    send(event);
    invoke("hide_claw_intro").catch(() => {});
  };
  const ok = () => done(shownRef.current.clear ? EV.clawClearDone : EV.clawStart);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); ok(); }
      else if (e.key === "Escape") done(EV.clawQuit);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (shown.clear) return <MissionClear key={shown.n} clear={shown.clear} onClose={ok} full />;
  return (
    <div className="claw-intro" role="dialog" aria-label="게임 방법">
      <ClawIntroCard key={shown.n} count={shown.count} onStart={ok} />
    </div>
  );
}

/** the 미션 countdown shows for the last this many seconds */
const CLOCK_FROM = 10;

/**
 * The countdown: an alarm clock ringing (rattling, its bells jumping) with the seconds left in it,
 * popping bigger each second; red and faster for the last 3. Dressed like the sign and the 출구:
 * a pastel pink sticker — deep pink line, white edge, pink halo, thin black line — with a halftone
 * shade, a gloss, and the number in the sign's puffy letters.
 */
function ClawClock({ secs, inline }: { secs: number; inline?: boolean }) {
  const last = secs <= 3;
  const edge = last ? "#c41d3a" : "#c2255c";
  const halo = last ? "#ff8a95" : "#ff9ec4";
  const num = (props: Record<string, string | number>) => (
    <text x="100" y="134" textAnchor="middle" fontFamily="Fredoka, sans-serif" fontWeight="700" fontSize="76"
      strokeLinejoin="round" {...props}>{secs}</text>
  );
  return (
    <div className={`claw-clock${last ? " last" : ""}${inline ? " inline" : ""}`} role="timer" aria-label={`남은 시간 ${secs}초`}>
      <div key={secs} className="cc-pop">
        <svg className="cc-ring" viewBox="0 0 200 200" aria-hidden="true">
          <defs>
            <linearGradient id="cc-body" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={last ? "#ffe3e6" : "#fff4f9"} />
              <stop offset="0.6" stopColor={last ? "#ffb3bb" : "#ffd6e8"} />
              <stop offset="1" stopColor={last ? "#ff8a95" : "#ffb8d6"} />
            </linearGradient>
            <pattern id="cc-dots" width="5" height="5" patternUnits="userSpaceOnUse">
              <circle cx="2.5" cy="2.5" r="1.1" fill={edge} opacity="0.25" />
            </pattern>
            <linearGradient id="cc-num" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0.15" stopColor={last ? "#ffd0d5" : "#ffd9ea"} />
              <stop offset="0.55" stopColor={last ? "#ff6b7a" : "#ff8ec0"} />
              <stop offset="1" stopColor={last ? "#f04452" : "#ff4f9a"} />
            </linearGradient>
            <linearGradient id="cc-gloss" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0.3" stopColor="#fff" stopOpacity="0.9" />
              <stop offset="0.48" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
          </defs>
          {/* legs */}
          <path d="M60 170L48 188M140 170L152 188" fill="none" stroke="#1f1f1f" strokeWidth="9" strokeLinecap="round" />
          <path d="M60 170L48 188M140 170L152 188" fill="none" stroke={halo} strokeWidth="4.5" strokeLinecap="round" />
          {/* bells and the hammer between them, sticker-edged */}
          <g strokeLinejoin="round">
            {[["l", "M28 66A31 31 0 0 1 72 24Z"], ["r", "M172 66A31 31 0 0 0 128 24Z"]].map(([side, d]) => (
              <g key={side} className={`cc-bell ${side}`}>
                <path d={d} fill="#1f1f1f" stroke="#1f1f1f" strokeWidth="11" />
                <path d={d} fill="#fff" stroke="#fff" strokeWidth="8" />
                <path d={d} fill="#ffe27a" stroke={edge} strokeWidth="3" />
              </g>
            ))}
            <path d="M100 32V20M88 18H112" fill="none" stroke={edge} strokeWidth="5" strokeLinecap="round" />
          </g>
          {/* the body: thin black line, pink halo, white edge, deep pink line, then the pink body */}
          <circle cx="100" cy="108" r="84" fill="#1f1f1f" />
          <circle cx="100" cy="108" r="82" fill={halo} />
          <circle cx="100" cy="108" r="77" fill="#fff" />
          <circle cx="100" cy="108" r="74" fill={edge} />
          <circle cx="100" cy="108" r="71" fill="url(#cc-body)" />
          <circle cx="100" cy="108" r="71" fill="url(#cc-dots)" />
          {/* the face */}
          <circle cx="100" cy="108" r="55" fill="#fff" stroke={edge} strokeWidth="3" />
          {Array.from({ length: 12 }, (_, i) => {
            const ang = (i / 12) * Math.PI * 2;
            return <line key={i} x1={100 + Math.sin(ang) * 48} y1={108 - Math.cos(ang) * 48} x2={100 + Math.sin(ang) * (i % 3 ? 44 : 41)} y2={108 - Math.cos(ang) * (i % 3 ? 44 : 41)} stroke={halo} strokeWidth="3.5" strokeLinecap="round" />;
          })}
          {/* a gloss on the body */}
          <path d="M44 84A62 62 0 0 1 80 46" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" opacity="0.85" />
          {/* the number, in the sign's puffy sticker letters */}
          {num({ fill: halo, stroke: halo, strokeWidth: 16 })}
          {num({ fill: "#fff", stroke: "#fff", strokeWidth: 11 })}
          {num({ fill: edge, stroke: edge, strokeWidth: 5 })}
          {num({ fill: "url(#cc-num)" })}
          {num({ fill: "url(#cc-gloss)" })}
        </svg>
      </div>
    </div>
  );
}

/** The countdown in its own window (Rust show_claw_clock): click-through, never focused */
export function ClawClockWindow({ secs: fixed }: { secs: number | null }) {
  // counts down to the deadline it was given (ms since the epoch; 0 = stop) by itself, and draws
  // nothing once that's past: a stale or late message can't leave a clock up
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => on<number>("ticky:claw-clock", (d) => { setDeadline(d); setNow(Date.now()); }), []);
  useEffect(() => {
    if (!deadline) return;
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [deadline]);
  if (fixed) return <ClawClock secs={fixed} />; // ?s=7: a still one, to look at
  const secs = Math.ceil((deadline - now) / 1000);
  return secs > 0 && secs <= CLOCK_FROM ? <ClawClock secs={secs} /> : null;
}

const CONFETTI = ["#ffd43b", "#ff6b9a", "#74c0fc", "#69db7c", "#b197fc", "#ffa94d", "#f04452"];

interface Clear { sec: number; count: number; tries: number; stars: number }

/** 미션 성공: an old flash-game results screen (full: over the whole window, in the popup window) */
function MissionClear({ clear, onClose, full }: { clear: Clear; onClose: () => void; full?: boolean }) {
  return (
    <div className={full ? "mission-clear full" : "mission-clear"} role="dialog" aria-label="미션 성공">
      <div className="mc-rays" aria-hidden="true" />
      <div className="mc-confetti" aria-hidden="true">
        {Array.from({ length: 28 }, (_, i) => (
          <i
            key={i}
            style={{
              left: `${(i * 37) % 100}%`,
              background: CONFETTI[i % CONFETTI.length],
              animationDelay: `${(i % 7) * 0.11}s`,
              animationDuration: `${1.6 + (i % 5) * 0.25}s`,
            }}
          />
        ))}
      </div>
      <div className="mc-card">
        <div className="mc-title" aria-hidden="true">
          <small>MISSION</small>
          <span>{"CLEAR!".split("").map((ch, i) => <i key={i} style={{ animationDelay: `${0.25 + i * 0.06}s` }}>{ch}</i>)}</span>
        </div>
        <p className="mc-sub">미션 성공! {clear.count}마리 모두 선물 상자가 됐어요</p>
        <div className="mc-stars" aria-label={`별 ${clear.stars}개`}>
          {[0, 1, 2].map((i) => <i key={i} className={i < clear.stars ? "on" : ""} style={{ animationDelay: `${0.7 + i * 0.22}s` }} />)}
        </div>
        <dl className="mc-stats">
          <div><dt>걸린 시간</dt><dd>{clear.sec.toFixed(1)}초</dd></div>
          <div><dt>골인한 티키</dt><dd>{clear.count}/{clear.count}</dd></div>
          <div><dt>집게를 내린 횟수</dt><dd>{clear.tries}번</dd></div>
        </dl>
        <button type="button" onClick={onClose}>확인 <small>(스페이스)</small></button>
      </div>
    </div>
  );
}

const tellPet = (symbol: string, detail: TickyEvent) =>
  document.querySelector(`.pet[data-symbol="${CSS.escape(symbol)}"]`)?.dispatchEvent(new CustomEvent("ticky", { detail }));

/**
 * onWin: a Ticky was dropped in the 출구 (App dresses it in the 선물 상자 옷 for a while).
 * targets: the Tickies on screen, comma-separated (the 미션 is to get all of them in).
 * When the 미션's 30 seconds run out, onMissionFail: everyone's 선물 상자 옷 comes off.
 */
export function ClawGame({ targets, onWin, onMissionFail, onExit }: {
  targets: string;
  onWin: (symbol: string) => void;
  /** the 미션's time ran out (App takes everyone's 선물 상자 옷 off) */
  onMissionFail: () => void;
  onExit: () => void;
}) {
  const [toast, setToast] = useState("");
  const [wins, setWins] = useState(0);
  const onWinRef = useRef(onWin);
  onWinRef.current = onWin;
  const onFailRef = useRef(onMissionFail);
  onFailRef.current = onMissionFail;
  const goal = targets.split(",").filter((x) => x && !x.startsWith("__"));
  const goalRef = useRef(goal);
  goalRef.current = goal;
  // the 미션 under way: when the first one went in, who's in since, and how many tries it's taken
  const [mission, setMission] = useState<{ start: number; got: string[]; tries: number } | null>(null);
  const missionRef = useRef(mission);
  missionRef.current = mission;
  const [now, setNow] = useState(() => performance.now());
  const [clear, setClear] = useState<Clear | null>(null);
  const clearRef = useRef(clear);
  clearRef.current = clear;
  // 게임 방법: a popup in the middle of the screen each time the game starts; the claw waits for it
  const [intro, setIntro] = useState(true);
  const introRef = useRef(intro);
  introRef.current = intro;
  const introClosedAt = useRef(0);
  const endIntro = () => {
    if (!introRef.current) return;
    introRef.current = false;
    introClosedAt.current = performance.now();
    setIntro(false);
    if (inTauri()) invoke("hide_claw_intro").catch(() => {});
  };
  /** Space / Enter while a popup is up closes it (the 게임 방법 first, then a results screen) */
  const closePopup = () => {
    if (introRef.current) { endIntro(); return true; }
    if (clearRef.current) {
      clearRef.current = null;
      introClosedAt.current = performance.now(); // (the same Space doesn't send the claw down)
      setClear(null);
      if (inTauri()) invoke("hide_claw_intro").catch(() => {});
      return true;
    }
    return false;
  };
  const closePopupRef = useRef(closePopup);
  closePopupRef.current = closePopup;
  const endIntroRef = useRef(endIntro);
  endIntroRef.current = endIntro;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const sayRef = useRef<(text: string) => void>(() => {});

  // the countdown in the middle of the screen, for the last few seconds of a 미션
  const clockSecs = mission && !clear ? Math.max(0, Math.ceil((GIFT_MS - (now - mission.start)) / 1000)) : null;
  const clockShown = clockSecs !== null && clockSecs <= CLOCK_FROM && clockSecs > 0 ? clockSecs : null;
  // (it counts down by itself from the deadline; telling it again each second also keeps it on top)
  useEffect(() => {
    if (!inTauri()) return;
    const m = missionRef.current;
    if (clockShown === null || !m) invoke("hide_claw_clock").catch(() => {});
    else invoke("show_claw_clock", { deadline: Date.now() + (GIFT_MS - (performance.now() - m.start)) }).catch(() => {});
  }, [clockShown]);
  useEffect(() => () => { if (inTauri()) invoke("hide_claw_clock").catch(() => {}); }, []);

  // the 미션 clock: counts down while one is under way; time's up when the first one's 옷 comes off
  useEffect(() => {
    if (!mission) return;
    const id = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      if (t - mission.start >= GIFT_MS) {
        missionRef.current = null;
        setMission(null);
        onFailRef.current();
        sayRef.current("미션 실패! 선물 상자 옷이 모두 벗겨졌어요");
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [mission]);

  // on while this is mounted
  useEffect(() => {
    Object.assign(claw, {
      on: true, phase: "aim", x: window.innerWidth / 2, move: 0,
      tip: CLAW.REST, closed: 0, drop: false, prize: null, slipUntil: 0, slide: 0,
    });
    // the keys only reach a focused window (the Tickies' window usually isn't): ask for the focus,
    // and read the keys from the system as well (below)
    // the 게임 방법 opens in its own window in the middle of the screen; it says when to start (or stop)
    // (opened a beat later and cancelled on cleanup: React's dev mode mounts twice, which would
    // open it twice)
    const offs: (() => void)[] = [];
    let opened = false;
    const openLater = window.setTimeout(() => {
      if (!inTauri() || !introRef.current) return;
      opened = true;
      invoke("show_claw_intro", { count: goalRef.current.length >= 2 ? goalRef.current.length : 0 }).catch(() => endIntroRef.current());
    }, 0);
    if (inTauri()) {
      invoke("claw_focus").catch(() => {});
      offs.push(on(EV.clawStart, () => endIntroRef.current()));
      offs.push(on(EV.clawQuit, () => onExitRef.current()));
      offs.push(on(EV.clawClearDone, () => { if (clearRef.current) closePopupRef.current(); }));
    }
    return () => {
      claw.on = false; claw.drop = false; claw.move = 0;
      window.clearTimeout(openLater);
      offs.forEach((off) => off());
      if ((opened && introRef.current) || clearRef.current) invoke("hide_claw_intro").catch(() => {});
    };
  }, []);

  // how a round ended: a word up top, the Ticky reacts, and the very first catch gets a present
  useEffect(() => {
    let hide = 0;
    const say = (text: string) => {
      setToast(text);
      window.clearTimeout(hide);
      hide = window.setTimeout(() => setToast(""), TOAST_MS);
    };
    sayRef.current = say;
    const onResult = (e: Event) => {
      const r = (e as CustomEvent<ClawResult>).detail;
      // every round counts as a try toward the 미션 under way
      const m = missionRef.current;
      if (m) { missionRef.current = { ...m, tries: m.tries + 1 }; setMission(missionRef.current); }
      if (r.type === "miss") {
        say("허탕!");
        if (r.symbol) tellPet(r.symbol, { kind: "dodge" });
      } else if (r.type === "slip") {
        say("아깝다! 미끄러졌어요");
      } else if (r.type === "won" && r.symbol) {
        onWinRef.current(r.symbol);
        setWins((n) => n + 1);
        const symbol = r.symbol;
        window.setTimeout(() => tellPet(symbol, { kind: "won" }), 650); // after its landing word
        // the 미션: the first one in starts the clock; everyone in before it runs out clears it
        const all = goalRef.current;
        const cur = missionRef.current ?? { start: performance.now(), got: [] as string[], tries: 1 };
        const got = cur.got.includes(symbol) ? cur.got : [...cur.got, symbol];
        const left = all.filter((x) => !got.includes(x)).length;
        if (all.length >= 2 && left === 0) {
          const sec = (performance.now() - cur.start) / 1000;
          missionRef.current = null;
          setMission(null);
          const result = { sec, count: all.length, tries: cur.tries, stars: sec <= 15 ? 3 : sec <= 22 ? 2 : 1 };
          clearRef.current = result;
          setClear(result);
          // in the app: over the whole screen, in the popup window
          if (inTauri()) invoke("show_claw_clear", { clear: result }).catch(() => {});
          fanfare();
          say("미션 성공!");
          // everyone cheers
          window.setTimeout(() => all.forEach((x) => tellPet(x, { kind: "fun" })), 700);
        } else {
          missionRef.current = { ...cur, got };
          setMission(missionRef.current);
          setNow(performance.now());
          say(all.length >= 2 ? `뽑았다! ${left}마리 더 넣으면 미션 성공` : "뽑았다! 30초 동안 선물 상자 옷을 입어요");
        }
      }
    };
    window.addEventListener("ticky:claw", onResult);
    return () => { window.removeEventListener("ticky:claw", onResult); window.clearTimeout(hide); };
  }, []);

  // ← → move while held (the one pressed last wins); Space goes down.
  // Key events only come while this window has the focus; in the desktop app the keys are also
  // read from the system (Rust claw_keys) a few dozen times a second, so they work either way.
  useEffect(() => {
    const held: ("ArrowLeft" | "ArrowRight")[] = [];
    let sys: -1 | 0 | 1 = 0; // from the system poll
    const update = () => {
      const k = held[held.length - 1];
      claw.move = clearRef.current || introRef.current ? 0 : k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : sys;
    };
    let was = { left: false, right: false, drop: false, quit: false };
    let polling = true;
    const poll = async () => {
      while (polling && inTauri()) {
        try {
          const k = await invoke<typeof was>("claw_keys");
          if (!polling) break;
          // a key pressed later wins, like the key events
          if (k.left && !was.left) sys = -1;
          else if (k.right && !was.right) sys = 1;
          else if (!k.left && !k.right) sys = 0;
          else if (!k.left) sys = 1;
          else if (!k.right) sys = -1;
          update();
          if (k.drop && !was.drop) {
            if (!closePopupRef.current() && claw.phase === "aim" && performance.now() - introClosedAt.current > 400) claw.drop = true;
          }
          if (k.quit && !was.quit) { onExit(); break; }
          was = k;
        } catch { break; }
        await new Promise((r) => setTimeout(r, 25));
      }
    };
    poll();
    const onDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { onExit(); return; }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        if (!held.includes(e.key)) held.push(e.key);
        update();
      } else if (e.key === " " || e.key === "Enter" || e.key === "ArrowDown") {
        e.preventDefault();
        if (e.repeat) return;
        if (!closePopupRef.current() && claw.phase === "aim" && performance.now() - introClosedAt.current > 400) claw.drop = true;
      }
    };
    const onUp = (e: KeyboardEvent) => {
      const i = held.indexOf(e.key as "ArrowLeft" | "ArrowRight");
      if (i >= 0) { held.splice(i, 1); update(); }
    };
    const lost = () => { held.length = 0; update(); };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", lost);
    return () => {
      polling = false;
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", lost);
    };
  }, [onExit]);

  return (
    <div
      className="claw-game"
      data-phase="aim"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* above the rail: the message display on the left, the Claw Machine sign in the middle,
          the 미션 / count and 그만하기 on the right */}
      <div className="claw-top">
        <div className="claw-led claw-msg" aria-live="polite">{toast || HINT}</div>
        <ClawSign />
        <div className="claw-side">
          {/* the scoreboard: the 미션 (how many in, seconds left) and how many caught so far */}
          {goal.length >= 2 && (
            <div
              className={`claw-score mission${mission ? " on" : ""}${mission && GIFT_MS - (now - mission.start) <= 5000 ? " hurry" : ""}`}
              title={`첫 티키를 넣은 뒤 30초 안에 ${goal.length}마리 모두 출구에 넣기`}
            >
              <span className="label">MISSION</span>
              <b>{mission ? mission.got.length : 0}<small>/{goal.length}</small></b>
              <span className="timer">{mission ? Math.max(0, Math.ceil((GIFT_MS - (now - mission.start)) / 1000)) : 30}초</span>
            </div>
          )}
          <div className="claw-score wins">
            <span className="label">뽑은 티키</span>
            <b>{wins}</b>
          </div>
          <button type="button" onClick={onExit}>그만하기</button>
        </div>
      </div>
      {/* a yellow-white-pink-white striped awning with a scalloped edge along the machine's top, either side of the sign;
          the claw's rail runs out of sight behind it, the cable coming down from under it */}
      <svg className="claw-awning" width="100%" height="78" aria-hidden="true">
        <defs>
          {/* yellow, white, pink, white, over and over */}
          <pattern id="claw-scallop" width="128" height="78" patternUnits="userSpaceOnUse">
            <path d="M0 6H32V60A16 16 0 0 1 0 60Z" fill="#ffe27a" />
            <path d="M32 6H64V60A16 16 0 0 1 32 60Z" fill="#fff" />
            <path d="M64 6H96V60A16 16 0 0 1 64 60Z" fill="#ff9ec4" />
            <path d="M96 6H128V60A16 16 0 0 1 96 60Z" fill="#fff" />
            <path d="M0 60A16 16 0 0 0 32 60A16 16 0 0 0 64 60A16 16 0 0 0 96 60A16 16 0 0 0 128 60" fill="none" stroke="#1f1f1f" strokeWidth="2.6" />
            <path d="M0.8 9V60M32 9V60M64 9V60M96 9V60" stroke="#1f1f1f" strokeWidth="1.6" />
          </pattern>
        </defs>
        <rect width="100%" height="78" fill="url(#claw-scallop)" />
        <rect y="2" width="100%" height="7" fill="#ff6fa8" />
        <path d="M0 2H10000M0 9H10000" stroke="#1f1f1f" strokeWidth="2.6" />
      </svg>
      <div className="claw-rig" aria-hidden="true">
        <div className="claw-cable" />
        {/* a pastel claw: a pink spring on the cable, a glossy dome, two chubby white prongs */}
        <svg className="claw-head" viewBox="0 0 60 60">
          <g className="prong prong-l"><path d="M19 32C9 38 6 48 12 56C13.5 58.5 17 57.5 16.5 55C13 48 14.5 41 23 36Z" /></g>
          <g className="prong prong-r"><path d="M41 32C51 38 54 48 48 56C46.5 58.5 43 57.5 43.5 55C47 48 45.5 41 37 36Z" /></g>
          <g className="claw-spring">
            <ellipse cx="30" cy="5" rx="7" ry="2.8" />
            <ellipse cx="30" cy="10" rx="8" ry="3" />
            <ellipse cx="30" cy="15" rx="9" ry="3.2" />
          </g>
          <path className="claw-dome" d="M13 31C13 22 20.5 17 30 17C39.5 17 47 22 47 31Z" />
          <rect className="claw-base" x="12" y="29" width="36" height="7" rx="3.5" />
          <ellipse cx="23" cy="23" rx="4.5" ry="2.2" fill="#fff" opacity="0.85" />
        </svg>
      </div>
      {/* the 출구: a little glass prize box with a light-up sign and a striped front */}
      <div className="claw-chute" aria-label="출구">
        <div className="chute-sign">
          <span className="chute-bulbs" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <i key={i} />)}</span>
          <b>출구</b>
        </div>
        <i className="chute-shine" aria-hidden="true" />
        <i className="chute-star s1" aria-hidden="true" />
        <i className="chute-star s2" aria-hidden="true" />
        <div className="chute-front" aria-hidden="true"><span>PRIZE</span></div>
      </div>
      {/* 게임 방법 in the browser preview (the app shows it in its own window, in the middle of the screen) */}
      {intro && !inTauri() && (
        <div className="claw-intro" role="dialog" aria-label="게임 방법">
          <ClawIntroCard count={goal.length} onStart={() => closePopupRef.current()} />
        </div>
      )}
      {/* 미션 성공: an old flash-game results screen */}
      {/* the countdown in the browser preview (the app shows it in its own window, mid-screen) */}
      {clockShown !== null && !inTauri() && <ClawClock secs={clockShown} inline />}
      {/* 미션 성공 in the browser preview (the app shows it in its own window, over the whole screen) */}
      {clear && !inTauri() && <MissionClear clear={clear} onClose={() => closePopupRef.current()} />}

    </div>
  );
}
