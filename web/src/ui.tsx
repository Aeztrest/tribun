import type { PlayerState } from "./store";

/** Price change over the last 3 minutes (what a viewer can feel), from the trade history. */
export function changePct(p: PlayerState) {
  const since = Date.now() - 180_000;
  const ref = p.history.find((h) => h.t >= since) ?? p.history[p.history.length - 1];
  const base = Number(ref.price);
  return base ? ((Number(p.price) - base) / base) * 100 : 0;
}
