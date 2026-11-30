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

/** a little star with soft round points, centred on (x, y) */
const star = (x: number, y: number, r: number) => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const k = i % 2 ? r * 0.5 : r;
    pts.push(`${(x + Math.cos(a) * k).toFixed(1)},${(y + Math.sin(a) * k).toFixed(1)}`);
  }
  return pts.join(" ");
};

/** a flower: five petals round a dot */
const Flower = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    {[0, 72, 144, 216, 288].map((a) => (
      <circle key={a} cx={Math.cos((a - 90) * Math.PI / 180) * 5.5} cy={Math.sin((a - 90) * Math.PI / 180) * 5.5} r="4.6" fill="#ffe27a" stroke="#1f1f1f" strokeWidth="1.8" />
    ))}
    <circle r="3.4" fill="#ff9f43" stroke="#1f1f1f" strokeWidth="1.6" />
  </g>
);

/**
 * one wing (the left one; the right one is the same, flipped), in its own 70×60 box with the
 * sign on its right: one round silhouette — a big top feather rounding off at the tip, and two
 * shorter feathers stepping in below it — with a curl where the top feather ends
 */
const WING = "M70 8C58 0 34 -2 18 6C4 13 0 28 10 34C3 38 5 48 16 48C11 54 18 61 28 58C40 58 56 56 70 52Z";
const WING_LINES = "M10 34C24 35 36 32 42 26C46 21 42 15 36 17C32 19 33 24 37 24M16 48C28 48 40 46 50 41";
const WING_BLUSH = "M20 44C30 44 40 42 48 38M30 55C40 54 52 52 62 49";

/**
 * The Claw Machine sign: an arched marquee with a pink-and-yellow striped frame, a lilac panel
 * with puffy letters, a crown and stars on top and a wing on each side.
 */
function ClawSign() {
  const frame = "M84 152Q70 152 70 138V72Q70 54 92 48Q200 16 308 48Q330 54 330 72V138Q330 152 316 152Z";
  const panel = "M94 142Q82 142 82 131V76Q82 64 99 59Q200 30 301 59Q318 64 318 76V131Q318 142 306 142Z";
  const ink = "#1f1f1f";
  const words = (text: string, y: number, size: number) => (
    <g fontFamily="Pretendard Variable, Pretendard, sans-serif" fontWeight="900" fontSize={size} textAnchor="middle" letterSpacing="0.5">
      <text x="200" y={y} fill="none" stroke={ink} strokeWidth="9" strokeLinejoin="round">{text}</text>
      <text x="200" y={y} fill="none" stroke="#fff" strokeWidth="5" strokeLinejoin="round">{text}</text>
      <text x="200" y={y} fill="#ff6fa8">{text}</text>
    </g>
  );
  return (
    <svg className="claw-sign" viewBox="-34 -20 468 178" role="img" aria-label="Claw Machine">
      {/* wings */}
      {[false, true].map((flip) => (
        <g key={String(flip)} transform={`${flip ? "translate(400 0) scale(-1 1) " : ""}translate(82 52) scale(1.25) translate(-70 0)`}>
          <path d={WING} fill="#fff" stroke={ink} strokeWidth="2.4" strokeLinejoin="round" />
          <path d={WING_BLUSH} fill="none" stroke="#ffc9da" strokeWidth="3" strokeLinecap="round" />
          <path d={WING_LINES} fill="none" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />
        </g>
      ))}
      {/* stars peeking out behind the arch */}
      <g className="claw-sign-stars" stroke={ink} strokeWidth="3" strokeLinejoin="round">
        <polygon points={star(100, 30, 18)} fill="#ff8fb8" />
        <polygon points={star(142, 10, 16)} fill="#ffe27a" />
        <polygon points={star(258, 10, 16)} fill="#ffe27a" />
        <polygon points={star(300, 30, 18)} fill="#ff8fb8" />
        <polygon points={star(72, 56, 13)} fill="#c9b5f5" />
        <polygon points={star(328, 56, 13)} fill="#c9b5f5" />
      </g>
      {/* the frame: an ink edge, yellow, pink stripes over it, then the lilac panel */}
      <path d={frame} fill="none" stroke={ink} strokeWidth="22" strokeLinejoin="round" />
      <path d={frame} fill="none" stroke="#ffe27a" strokeWidth="16" strokeLinejoin="round" />
      <path d={frame} fill="none" stroke="#ff9ec4" strokeWidth="16" strokeDasharray="9 9" />
      <path d={panel} fill="#cdb9f6" stroke={ink} strokeWidth="3" strokeLinejoin="round" />
      {/* crown, sitting on the arch */}
      <g transform="translate(0 -16)" stroke={ink} strokeWidth="3" strokeLinejoin="round">
        <path d="M174 36L168 10L184 22L200 4L216 22L232 10L226 36Z" fill="#ffb3d1" />
        <circle cx="168" cy="10" r="4" fill="#ffb3d1" />
        <circle cx="200" cy="4" r="4.4" fill="#ffb3d1" />
        <circle cx="232" cy="10" r="4" fill="#ffb3d1" />
        <path d="M200 31c-6-4-8-8-5-10.5c2-1.6 4-.6 5 1c1-1.6 3-2.6 5-1c3 2.5 1 6.5-5 10.5Z" fill="#fff" strokeWidth="2" />
      </g>
      {/* a shine on the panel */}
      <path d="M98 76Q100 68 112 64" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" opacity="0.8" />
      {words("Claw", 90, 34)}
      {words("Machine", 122, 25)}
      <Flower x={116} y={113} />
      <Flower x={284} y={113} />
    </svg>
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
export function ClawIntroWindow({ count: first }: { count: number }) {
  // each showing says how many Tickies the 미션 is for, and pops the card in afresh
  const [shown, setShown] = useState({ count: first, n: 0 });
  useEffect(() => on<number>("ticky:claw-intro", (count) => setShown((v) => ({ count, n: v.n + 1 }))), []);
  const done = (event: string) => {
    send(event);
    invoke("hide_claw_intro").catch(() => {});
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); done(EV.clawStart); }
      else if (e.key === "Escape") done(EV.clawQuit);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="claw-intro" role="dialog" aria-label="게임 방법">
      <ClawIntroCard key={shown.n} count={shown.count} onStart={() => done(EV.clawStart)} />
    </div>
  );
}

const CONFETTI = ["#ffd43b", "#ff6b9a", "#74c0fc", "#69db7c", "#b197fc", "#ffa94d", "#f04452"];

interface Clear { sec: number; count: number; tries: number; stars: number }

const tellPet = (symbol: string, detail: TickyEvent) =>
  document.querySelector(`.pet[data-symbol="${CSS.escape(symbol)}"]`)?.dispatchEvent(new CustomEvent("ticky", { detail }));

/**
 * onWin: a Ticky was dropped in the 출구 (App dresses it in the 선물 상자 옷 for a while).
 * targets: the Tickies on screen, comma-separated (the 미션 is to get all of them in).
 */
export function ClawGame({ targets, onWin, onExit }: { targets: string; onWin: (symbol: string) => void; onExit: () => void }) {
  const [toast, setToast] = useState("");
  const [wins, setWins] = useState(0);
  const onWinRef = useRef(onWin);
  onWinRef.current = onWin;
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
    if (clearRef.current) { clearRef.current = null; setClear(null); return true; }
    return false;
  };
  const closePopupRef = useRef(closePopup);
  closePopupRef.current = closePopup;
  const endIntroRef = useRef(endIntro);
  endIntroRef.current = endIntro;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const sayRef = useRef<(text: string) => void>(() => {});

  // the 미션 clock: counts down while one is under way; time's up when the first one's 옷 comes off
  useEffect(() => {
    if (!mission) return;
    const id = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      if (t - mission.start >= GIFT_MS) {
        missionRef.current = null;
        setMission(null);
        sayRef.current("미션 실패! 30초가 지났어요");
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
    }
    return () => {
      claw.on = false; claw.drop = false; claw.move = 0;
      window.clearTimeout(openLater);
      offs.forEach((off) => off());
      if (opened && introRef.current) invoke("hide_claw_intro").catch(() => {});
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
          setClear({ sec, count: all.length, tries: cur.tries, stars: sec <= 15 ? 3 : sec <= 22 ? 2 : 1 });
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
          {goal.length >= 2 && (
            <div
              className={mission && GIFT_MS - (now - mission.start) <= 5000 ? "claw-led claw-mission hurry" : "claw-led claw-mission"}
              title={`첫 티키를 넣은 뒤 30초 안에 ${goal.length}마리 모두 출구에 넣기`}
            >
              미션 <b>{mission ? mission.got.length : 0}/{goal.length}</b>
              {mission ? ` · ${Math.max(0, Math.ceil((GIFT_MS - (now - mission.start)) / 1000))}초` : " · 30초"}
            </div>
          )}
          <div className="claw-led claw-wins">뽑은 티키 <b>{wins}</b></div>
          <button type="button" onClick={onExit}>그만하기</button>
        </div>
      </div>
      <div className="claw-rail" />
      <div className="claw-rig" aria-hidden="true">
        <div className="claw-cable" />
        <div className="claw-carriage" />
        <svg className="claw-head" viewBox="0 0 60 44">
          <g className="prong prong-l"><path d="M26 10C12 16 8 30 16 42" /></g>
          <g className="prong prong-r"><path d="M34 10C48 16 52 30 44 42" /></g>
          <rect x="18" y="2" width="24" height="12" rx="5" className="claw-hub" />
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
      {clear && (
        <div className="mission-clear" role="dialog" aria-label="미션 성공">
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
            <button type="button" onClick={() => closePopupRef.current()}>확인 <small>(스페이스)</small></button>
          </div>
        </div>
      )}

    </div>
  );
}
