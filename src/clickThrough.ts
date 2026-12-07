// Click-through: tell the Rust side where the interactive parts are, so the transparent
// rest of the window lets clicks fall through to whatever is behind it.
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";

export const inTauri = () => "__TAURI_INTERNALS__" in window;

const SELECTOR = ".pet:not([data-away]), .card, .menu, .ticker, .ticker-row, .toolbar, .panel, .onboard, .tip";
const PAD = 4; // a little slack around each part so the edge isn't fiddly

export function useClickThroughRegions() {
  useEffect(() => {
    if (!inTauri()) return;
    let last = "";
    const send = () => {
      // while a Ticky is carried or flying, the whole window catches the mouse so the drag never drops
      // (and while 인형뽑기 is on: the claw follows the mouse anywhere)
      const grabbing = document.querySelector('.pet[data-held="1"], .pet[data-air="1"], .ticker[data-dragging], .claw-game, .runner-game');
      const rects = grabbing
        ? [[0, 0, window.innerWidth, window.innerHeight]]
        : [...document.querySelectorAll(SELECTOR)].map((el) => {
            const r = el.getBoundingClientRect();
            return [r.left - PAD, r.top - PAD, r.width + PAD * 2, r.height + PAD * 2].map(Math.round);
          });
      const key = JSON.stringify(rects);
      if (key === last) return;
      last = key;
      invoke("set_hit_regions", { rects }).catch(() => { /* app not ready yet; next tick retries */ last = ""; });
    };
    send();
    // layout changes with hover cards, panels, adding/removing stocks and the size setting
    const id = setInterval(send, 150);
    window.addEventListener("ticky:regions", send); // a pick-up can't wait for the next tick
    return () => { clearInterval(id); window.removeEventListener("ticky:regions", send); };
  }, []);
}
