// 인형뽑기: a claw on a rail along the top of the screen picks up the Tickies walking along the
// bottom. Hold ← → to steer it, Space to send it down; it closes, lifts, and if the Ticky
// hangs on all the way up it's carried to the 출구 on the left and dropped in. A Ticky can slip
// out on the way up, or even on the way over to the 출구, like a real machine.
// A caught Ticky wears the 선물 상자 옷 for a while (App: GIFT_MS), then its own clothes again.
// The board takes the bottom half of the screen (BOARD_SHARE; the rail runs across the middle),
// so the drop is long enough to feel like a machine but still quick to time. While it's on, the Tickies' window
// grows to fit it and catches the mouse (scale.ts, clickThrough.ts), and the Tickies keep out of
// the 출구 (a prize waits in it a moment, then walks out).
// roam.ts moves the claw every frame (it knows where everyone is) and writes it to the
// .claw-game element as CSS variables; ClawGame.tsx draws it and handles the keys.

export type ClawPhase = "aim" | "drop" | "close" | "lift" | "carry" | "open";

/** shared between ClawGame (input) and roam.ts (moving it) */
export const claw = {
  on: false,
  phase: "aim" as ClawPhase,
  x: 200,          // centre, px from the window's left
  move: 0 as -1 | 0 | 1, // ← / → held down
  tip: 0,          // the claw's tip, px from the board's top
  closed: 0,       // 0 open … 1 shut
  until: 0,        // end of a timed phase (performance.now ms)
  holding: null as string | null, // symbol of the Ticky in its grip
  grabTip: 0,      // tip height when it took hold (how far up it's been lifted = grabTip - tip)
  slipAt: Infinity, // lifted this far (px), it slips out
  dropAtX: -Infinity, // carried over to here (px; the 출구 is on the left), it falls out
  slipUntil: 0,    // slipping out of the grip: the prongs loosen and it slides down until then
  slide: 0,        // how far it has slid down the prongs, px
  prize: null as string | null,   // dropped in the 출구: cheer once it lands
  drop: false,     // Space asked it to go down
};

export const CLAW = {
  TOP: 140,        // above the rail: the Claw Machine sign, messages, 그만하기, px — App.css --top
  REST: 236,       // the tip when it's up, px from the board's top (a short cable below the rail)
  BOARD_SHARE: 0.5, // below the machine's top, the board takes this share of the screen's height
  BOARD_DROP: 110, // … but the claw always has at least this far to go down to a Ticky, px
  MOVE: 460,       // sideways, px/s
  DOWN: 700,       // going down, px/s
  UP: 380,         // coming up, px/s
  CLOSE_MS: 380,
  OPEN_MS: 420,
  ZONE: 0.28,      // the claw has to come down this close to a Ticky's middle (share of its width)
  GRIP: 0.8,       // it gets hold of a Ticky it closes on this often
  SLIP: 0.25,      // … loses it on the way up this often
  JOLT: 0.1,       // … loses it when the claw jolts to a stop at the top this often
  CARRY_SLIP: 0.15, // … and drops it on the way over to the 출구 this often
  SLIP_MS: 420,    // a slip is seen: the prongs loosen, the Ticky slides, then falls
  CHUTE_W: 130,    // the 출구 on the left, px wide
};

/** where the 출구 is: the claw lets go above its middle */
export const chuteX = () => 16 + CLAW.CHUTE_W / 2;
/** the 출구's right side: Tickies walk only to the right of it while the game is on */
export const chuteEdge = () => 16 + CLAW.CHUTE_W + 10;
export const PRIZE_STAY = 2500; // ms a prize waits in the 출구 before walking out
/** a caught Ticky wears the 선물 상자 옷 this long (App) — and the 미션 has this long from the first catch */
export const GIFT_MS = 30_000;

/** what a round ended in; roam.ts sends it on window as "ticky:claw" */
export type ClawResult = { type: "won" | "slip" | "miss"; symbol?: string };

