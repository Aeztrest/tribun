import type { MatchData, Player } from "./chain";

// A deterministic 2D match: given the game clock (seconds) and the match's event list, where
// are the ball and the 22 players? Every screen computes the same picture from the same clock,
// so the phone and the big screen show the same attack building up before each goal.

export const W = 105;
export const H = 68;

type Pt = { x: number; y: number };

const SHIRT = [1, 2, 3, 4, 5, 6, 8, 10, 7, 9, 11];
// Base shape for the home side (attacking to the right): GK, 4 DF, 3 MF, 3 FW.
const BASE: Pt[] = [
  { x: 5, y: 34 },
  { x: 22, y: 10 },
  { x: 19, y: 26 },
  { x: 19, y: 42 },
  { x: 22, y: 58 },
  { x: 40, y: 18 },
  { x: 37, y: 34 },
  { x: 40, y: 50 },
  { x: 60, y: 14 },
  { x: 63, y: 34 },
  { x: 60, y: 54 },
];

export function shirtNumber(p: Player, match: MatchData) {
  if (p.number) return p.number;
  const idx = match.players.filter((q) => q.team === p.team).findIndex((q) => q.id === p.id);
  return SHIRT[idx] ?? idx + 1;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

function wander(t: number): Pt {
  return {
    x: 52.5 + 22 * Math.sin(t / 97) + 10 * Math.sin(t / 37 + 1.3),
    y: 34 + 17 * Math.sin(t / 61 + 2.1) + 7 * Math.sin(t / 23 + 0.4),
  };
}

export type Phase =
  | { kind: "play" }
  | { kind: "attack"; team: "home" | "away"; player: number; assist?: number; p: number; outcome: "Goal" | "Save" }
  | { kind: "goal"; team: "home" | "away"; player: number; since: number }
  | { kind: "save"; keeper: number; since: number };

const BUILD_UP = 150; // game seconds of attack before a goal or a save
const CELEBRATE = 75; // game seconds the ball stays in the net before kick-off

type Key = { at: number; kind: "Goal" | "Save"; player: number; assist?: number; team: "home" | "away" };

function keyEvents(match: MatchData): Key[] {
  const team = (id: number) => match.players.find((p) => p.id === id)!.team;
  const out: Key[] = [];
  for (const e of match.events) {
    if (e.kind !== "Goal" && e.kind !== "Save") continue;
    const assist = e.kind === "Goal" ? match.events.find((a) => a.kind === "Assist" && a.minute === e.minute)?.player : undefined;
    // For a save the attacking side is the keeper's opponent.
    const t = team(e.player);
    out.push({ at: e.minute * 60, kind: e.kind, player: e.player, assist, team: e.kind === "Save" ? (t === "home" ? "away" : "home") : t });
  }
  return out.sort((a, b) => a.at - b.at);
}

const cache = new WeakMap<MatchData, Key[]>();
const keysOf = (m: MatchData) => {
  let k = cache.get(m);
  if (!k) cache.set(m, (k = keyEvents(m)));
  return k;
};

export function phaseAt(t: number, match: MatchData): Phase {
  for (const k of keysOf(match)) {
    if (t >= k.at - BUILD_UP && t < k.at) {
      return { kind: "attack", team: k.team, player: k.player, assist: k.assist, p: (t - (k.at - BUILD_UP)) / BUILD_UP, outcome: k.kind };
    }
    if (k.kind === "Goal" && t >= k.at && t < k.at + CELEBRATE) return { kind: "goal", team: k.team, player: k.player, since: t - k.at };
    if (k.kind === "Save" && t >= k.at && t < k.at + 20) {
      const keeper = match.events.find((e) => e.kind === "Save" && e.minute * 60 === k.at)!.player;
      return { kind: "save", keeper, since: t - k.at };
    }
  }
  return { kind: "play" };
}

export function ballAt(t: number, match: MatchData): Pt {
  const ph = phaseAt(t, match);
  if (ph.kind === "attack") {
    // Stage 1: carry the ball from midfield to the edge of the box. Stage 2: the shot.
    const start = wander(t - ph.p * BUILD_UP);
    const edgeX = ph.team === "home" ? W - 18 : 18;
    const endX = ph.outcome === "Goal" ? (ph.team === "home" ? W + 1.6 : -1.6) : ph.team === "home" ? W - 4 : 4;
    if (ph.p < 0.85) {
      const u = ease(ph.p / 0.85);
      const wiggle = 10 * Math.sin(t / 11) * (1 - u);
      return { x: lerp(start.x, edgeX, u), y: clamp(lerp(start.y, 34, u) + wiggle, 3, H - 3) };
    }
    const u = ease((ph.p - 0.85) / 0.15);
    return { x: lerp(edgeX, endX, u), y: lerp(34, ph.outcome === "Goal" ? 31.5 : 35, u) };
  }
  if (ph.kind === "goal") return { x: ph.team === "home" ? W + 1.6 : -1.6, y: 33 + Math.sin(ph.since / 6) };
  if (ph.kind === "save") {
    const keeper = match.players.find((p) => p.id === ph.keeper)!;
    return { x: keeper.team === "home" ? 6 : W - 6, y: 34 };
  }
  return wander(t);
}

export function playersAt(t: number, match: MatchData, ball: Pt): { p: Player; x: number; y: number; num: number }[] {
  const ph = phaseAt(t, match);
  const out: { p: Player; x: number; y: number; num: number }[] = [];
  for (const team of ["home", "away"] as const) {
    const squad = match.players.filter((p) => p.team === team);
    const dir = team === "home" ? 1 : -1;
    squad.forEach((p, i) => {
      const b = BASE[i];
      let x = team === "home" ? b.x : W - b.x;
      let y = b.y;
      // The whole side slides with the ball, keepers less.
      const pull = i === 0 ? 0.08 : 0.38;
      x += (ball.x - W / 2) * pull;
      y += (ball.y - H / 2) * (i === 0 ? 0.25 : 0.22);
      // Small idle movement so nobody is frozen.
      x += 1.6 * Math.sin(t / 17 + p.id * 1.7);
      y += 1.4 * Math.cos(t / 13 + p.id * 2.3);
      // The attacking side pushes up during a build-up.
      if (ph.kind === "attack" && ph.team === team && i > 0) x += dir * 10 * ease(ph.p);
      // Scorer and assister run onto the ball.
      if (ph.kind === "attack" && (p.id === ph.player || p.id === ph.assist) && ph.outcome === "Goal") {
        const lead = p.id === ph.player ? ease(Math.min(1, ph.p * 1.15)) : ease(Math.min(1, ph.p * 1.6)) * 0.8;
        x = lerp(x, ball.x - dir * (p.id === ph.player ? 1.2 : 6), lead);
        y = lerp(y, ball.y + (p.id === ph.player ? 0.8 : 5), lead);
      }
      // Keeper steps toward the ball's line late in an attack on his goal.
      if (i === 0 && ph.kind === "attack" && ph.team !== team) y = lerp(y, ball.y, 0.6 * ph.p);
      if (ph.kind === "goal" && ph.player === p.id) {
        x = team === "home" ? W - 8 : 8;
        y = 30 + 3 * Math.sin(ph.since / 4);
      }
      out.push({ p, x: clamp(x, 1, W - 1), y: clamp(y, 1, H - 1), num: shirtNumber(p, match) });
    });
  }
  return out;
}

/** Smoothly advancing game clock from the last server tick. */
export function liveClock(base: { clock: number; at: number; speed: number; rate?: number; live: boolean }, now: number) {
  if (!base.live) return base.clock;
  return base.clock + ((now - base.at) / 1000) * (base.rate ?? base.speed);
}

// ---- Real match replay -------------------------------------------------------------------
// A track (from tools/import_statsbomb.py) holds where the ball and each player were at every
// recorded event. Between events the ball is interpolated; a player follows their own recorded
// touches when there are some nearby and otherwise drifts back to their formation slot.

export type Track = {
  ball: [number, number, number, number][]; // t, x, y, player on the ball (0: none)
  men: Record<string, [number, number, number][]>; // per player: t, x, y
  slots: Record<string, [number, number, number, number][]>; // per player: from, to, x, y
};

export const eventAt = (e: { at?: number; minute: number }) => e.at ?? e.minute * 60;
export const matchEnd = (m: MatchData) => m.duration ?? 94 * 60;

/** Replay timeline seconds to the broadcast clock in seconds (extra time starts at 90:00). */
export function displayClock(t: number, m: MatchData) {
  const ps = m.periods ?? [{ start: 0, minute: 0 }];
  let p = ps[0];
  for (const x of ps) if (t >= x.start) p = x;
  return p.minute * 60 + (t - p.start);
}

function lastAtOrBefore<T extends number[]>(arr: T[], t: number) {
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid][0] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export function trackBall(tr: Track, t: number): Pt & { holder: number } {
  const b = tr.ball;
  const i = lastAtOrBefore(b, t);
  if (i < 0) return { x: W / 2, y: H / 2, holder: 0 };
  if (i >= b.length - 1) return { x: b[i][1], y: b[i][2], holder: 0 };
  const a = b[i];
  const c = b[i + 1];
  const gap = c[0] - a[0];
  // Long gaps (a stoppage) keep the ball still, then it travels to the next touch over up to 3 s.
  const move = Math.min(gap, 3);
  const u = gap <= 0 ? 1 : ease(clamp((t - (c[0] - move)) / move, 0, 1));
  return { x: lerp(a[1], c[1], u), y: lerp(a[2], c[2], u), holder: a[3] };
}

export function trackMen(tr: Track, t: number, match: MatchData, ball: Pt) {
  const out: { p: Player; x: number; y: number; num: number }[] = [];
  for (const p of match.players) {
    const span = tr.slots[p.id]?.find((s) => t >= s[0] && t < s[1]);
    if (!span) continue; // on the bench, substituted off
    const gk = p.pos === "GK";
    const bx = span[2] + (ball.x - W / 2) * (gk ? 0.08 : 0.35);
    const by = span[3] + (ball.y - H / 2) * (gk ? 0.2 : 0.25);
    let x = bx;
    let y = by;
    const own = tr.men[p.id];
    if (own?.length) {
      const j = lastAtOrBefore(own, t);
      const prev = j >= 0 ? own[j] : undefined;
      const next = own[j + 1];
      if (prev && next && next[0] - prev[0] < 12) {
        const u = (t - prev[0]) / Math.max(0.1, next[0] - prev[0]);
        x = lerp(prev[1], next[1], u);
        y = lerp(prev[2], next[2], u);
      } else {
        // Far from both touches: pulled toward each by how close it is in time, the rest by the
        // formation slot. Continuous in t (no switch-over at the midpoint).
        const wp = prev ? clamp(1 - (t - prev[0]) / 8, 0, 1) : 0;
        const wn = next ? clamp(1 - (next[0] - t) / 8, 0, 1) : 0;
        const wb = 1 - Math.max(wp, wn);
        const sum = wb + wp + wn || 1;
        x = (bx * wb + (prev ? prev[1] * wp : 0) + (next ? next[1] * wn : 0)) / sum;
        y = (by * wb + (prev ? prev[2] * wp : 0) + (next ? next[2] * wn : 0)) / sum;
      }
    }
    x += 0.6 * Math.sin(t / 3 + p.id);
    y += 0.6 * Math.cos(t / 4 + p.id * 1.3);
    out.push({ p, x: clamp(x, 0.5, W - 0.5), y: clamp(y, 0.5, H - 0.5), num: shirtNumber(p, match) });
  }
  return out;
}
