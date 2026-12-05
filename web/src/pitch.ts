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
export function liveClock(base: { clock: number; at: number; speed: number; live: boolean }, now: number) {
  if (!base.live) return base.clock;
  return base.clock + ((now - base.at) / 1000) * base.speed;
}
