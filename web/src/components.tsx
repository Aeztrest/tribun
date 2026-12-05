import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import type { MatchData, Player } from "./chain";
import { ballAt, displayClock, eventAt, H, liveClock, matchEnd, phaseAt, playersAt, shirtNumber, trackBall, trackMen, W, type Track } from "./pitch";
import { useStore, type ServerState, type Store } from "./store";
import { cx, LiveDot } from "./ui/kit";

// ---- Jersey avatar ----------------------------------------------------------------------

export function Jersey({ player, match, size = 40 }: { player: Player; match: MatchData; size?: number }) {
  const color = match[player.team].color;
  const num = shirtNumber(player, match);
  const gk = player.pos === "GK";
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className="shrink-0" aria-hidden>
      <path
        d="M13 4 L8 6 L2 12 L6 18 L10 15 L10 36 L30 36 L30 15 L34 18 L38 12 L32 6 L27 4 Q20 9 13 4 Z"
        fill={gk ? "#e9b949" : color}
        stroke="#00000066"
        strokeWidth="1"
      />
      <path d="M13 4 Q20 9 27 4" fill="none" stroke="#ffffff99" strokeWidth="1.4" />
      <text x="20" y="29" textAnchor="middle" fontSize="13" fontWeight="800" fill={gk ? "#1a1200" : "#fff"} fontFamily="Inter Variable, sans-serif">
        {num}
      </text>
    </svg>
  );
}

// ---- Animated numbers ----------------------------------------------------------------------

export function useCountUp(target: number, ms = 900) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      setV(a + (target - a) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

export function CountUp({ value, digits = 3, ms }: { value: number; digits?: number; ms?: number }) {
  const v = useCountUp(value, ms);
  return <>{v.toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}</>;
}

/** Flashes green/red when the value changes. */
export function Flash({ value, children, className }: { value: bigint | number; children: React.ReactNode; className?: string }) {
  const prev = useRef(value);
  const [cls, setCls] = useState("");
  useEffect(() => {
    if (value === prev.current) return;
    setCls(value > prev.current ? "flash-up" : "flash-down");
    prev.current = value;
    const t = setTimeout(() => setCls(""), 700);
    return () => clearTimeout(t);
  }, [value]);
  return <span className={cx("flash tabular-nums", cls, className)}>{children}</span>;
}

// ---- Sparkline ----------------------------------------------------------------------------

export function Spark({ points, color, w = 80, h = 30, fill = true, className }: { points: number[]; color: string; w?: number; h?: number; fill?: boolean; className?: string }) {
  const pts = points.length > 1 ? points : [points[0] ?? 0, points[0] ?? 0];
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const span = hi - lo || 1;
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * w, h - 3 - ((v - lo) / span) * (h - 6)] as const);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const id = `g${color.replace("#", "")}${w}${h}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={cx("shrink-0", className)} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.3" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={`${d}L${w} ${h}L0 ${h}Z`} fill={`url(#${id})`} />}
      <path d={d} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// ---- Match time ---------------------------------------------------------------------------

/** Current replay time in timeline seconds, refreshed every `ms`. */
export function useMatchTime(store: Store, ms = 1000) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  const base = useStore(store, (s) => s.clockBase);
  return Math.min(liveClock(base, performance.now()), matchEnd(store.ctx.config.match));
}

/** Whether a player is on the pitch at time t (needs a track; otherwise everyone counts). */
export function onPitch(track: Track | null, id: number, t: number) {
  if (!track) return true;
  return Boolean(track.slots[id]?.some((s) => t >= s[0] && t < s[1]));
}

// ---- Scorebug ----------------------------------------------------------------------------

const STATUS = { pre: "Başlamadı", live: "Canlı", paused: "Durdu", ended: "Maç sonu" } as const;

export function Scorebug({ match, server, store, size = "md" }: { match: MatchData; server?: ServerState; store: Store; size?: "sm" | "md" | "lg" }) {
  const t = useMatchTime(store, 250);
  const clock = displayClock(t, match);
  const st = (server?.status || "pre") as keyof typeof STATUS;
  const clockText = st === "pre" ? STATUS.pre : `${String(Math.floor(clock / 60)).padStart(2, "0")}:${String(Math.floor(clock % 60)).padStart(2, "0")}`;
  if (size === "sm") {
    // One line: ▮ARG 2 – 0 FRA▮   ● 35:32
    return (
      <div className="flex items-center justify-between rounded-lg bg-surface px-3 py-2 ring-1 ring-inset ring-line">
        <div className="flex items-center gap-2.5 text-sm font-bold">
          <span className="h-4 w-1 rounded-full" style={{ background: match.home.color }} />
          {match.home.short}
          <span className="font-display text-2xl leading-none tracking-wider tabular-nums">
            {server?.score.home ?? 0}
            <span className="mx-1 text-ink-2">–</span>
            {server?.score.away ?? 0}
          </span>
          {match.away.short}
          <span className="h-4 w-1 rounded-full" style={{ background: match.away.color }} />
        </div>
        <div className={cx("flex items-center gap-1.5 text-xs font-semibold tabular-nums", st === "live" ? "text-rose-300" : "text-ink-2")}>
          {server?.slowmo && st === "live" && <span className="rounded bg-gold/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gold">Ağır çekim</span>}
          {st === "live" && <LiveDot />}
          {st === "ended" && match.result ? <span className="text-gold">{match.result}</span> : clockText}
          {st === "paused" && <span>· {STATUS[st]}</span>}
        </div>
      </div>
    );
  }
  const lg = size === "lg";
  const team = (side: "home" | "away") => (
    <div className={cx("flex min-w-0 items-center gap-2", side === "away" && "flex-row-reverse text-right")}>
      <span className={cx("shrink-0 rounded-full", lg ? "h-8 w-1.5" : "h-5 w-1")} style={{ background: match[side].color }} />
      <div className="min-w-0">
        <div className={cx("font-bold tracking-wide", lg ? "text-2xl" : "text-base")}>{match[side].short}</div>
        {lg && <div className="truncate text-xs text-ink-2">{match[side].name}</div>}
      </div>
    </div>
  );
  return (
    <div className={cx("rounded-2xl border border-line bg-surface", lg ? "px-5 py-3" : "px-3 py-2")}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        {team("home")}
        <div className="flex flex-col items-center">
          <div className={cx("font-display leading-none tabular-nums tracking-wider", lg ? "text-5xl" : "text-3xl")}>
            {server?.score.home ?? 0}
            <span className="mx-1.5 text-zinc-600">–</span>
            {server?.score.away ?? 0}
          </div>
          <div className={cx("mt-1 flex items-center gap-1.5 font-semibold tabular-nums", lg ? "text-sm" : "text-[11px]", st === "live" ? "text-rose-300" : "text-ink-2")}>
            {st === "live" && <LiveDot />}
            {st === "pre" ? STATUS.pre : `${String(Math.floor(clock / 60)).padStart(2, "0")}:${String(Math.floor(clock % 60)).padStart(2, "0")}`}
            {st !== "live" && st !== "pre" && <span className="text-ink-2">· {STATUS[st]}</span>}
          </div>
          {server?.slowmo && st === "live" && (
            <div className="mt-1 animate-pulse rounded bg-gold/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] text-gold">Ağır çekim · atak</div>
          )}
        </div>
        {team("away")}
      </div>
      {st === "ended" && match.result && (
        <div className={cx("mt-2 rounded-lg bg-gold/10 py-1 text-center font-semibold text-gold", lg ? "text-sm" : "text-xs")}>{match.result}</div>
      )}
    </div>
  );
}

// ---- Live pitch ---------------------------------------------------------------------------

const KIND_LABEL: Record<string, string> = { Goal: "GOL", Save: "Kurtarış", YellowCard: "Sarı kart", RedCard: "Kırmızı kart" };

export function Pitch({ store, height }: { store: Store; height?: number }) {
  const match = store.ctx.config.match;
  const feed = useStore(store, (s) => s.server?.feed);
  const tr = store.track;
  type Frame = { t: number; ball: { x: number; y: number; holder: number }; men: ReturnType<typeof playersAt> };
  const [frame, setFrame] = useState<Frame | null>(null);
  const shown = useRef<Map<number | "ball", { x: number; y: number }>>(new Map());
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastT = -1e9;
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const t = Math.min(liveClock(store.state.clockBase, now), matchEnd(match));
      const ballT = tr ? trackBall(tr, t) : { ...ballAt(t, match), holder: 0 };
      const menT = tr ? trackMen(tr, t, match, ballT) : playersAt(t, match, ballT);
      // Ease what is drawn toward where the data says things are: smooth at any replay speed.
      // A skip moves the clock a long way in one frame: then jump straight to the new picture.
      const skipped = Math.abs(t - lastT) > 20 + store.state.clockBase.speed * 0.5;
      lastT = t;
      const ease = (key: number | "ball", x: number, y: number, tau: number) => {
        const cur = shown.current.get(key);
        if (!cur || skipped) {
          shown.current.set(key, { x, y });
          return { x, y };
        }
        const k = 1 - Math.exp(-dt / tau);
        cur.x += (x - cur.x) * k;
        cur.y += (y - cur.y) * k;
        return cur;
      };
      const b = ease("ball", ballT.x, ballT.y, 0.14);
      setFrame({
        t,
        ball: { x: b.x, y: b.y, holder: ballT.holder },
        men: menT.map((m) => ({ ...m, ...ease(m.p.id, m.x, m.y, 0.18) })),
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [store, tr, match]);

  if (!frame) return <div className="aspect-[113/76] w-full rounded-xl bg-emerald-950/40" />;
  const { t, ball, men } = frame;
  const latest = feed?.[0];
  const sinceLatest = latest ? t - eventAt(latest) : Infinity;
  const showLabel = latest && sinceLatest >= 0 && sinceLatest < 70 && KIND_LABEL[latest.kind];
  // Goal: light up the net that was scored in (home attacks right on our pitch).
  const ph = tr
    ? latest?.kind === "Goal" && sinceLatest >= 0 && sinceLatest < 45
      ? ({ kind: "goal", team: latest.team, player: latest.player, since: sinceLatest } as const)
      : ({ kind: "play" } as const)
    : phaseAt(t, match);
  const pad = 4;

  return (
    <div className="relative">
      {showLabel && (
        <div className="pointer-events-none absolute left-1/2 top-[8%] z-10 -translate-x-1/2 animate-pop-in whitespace-nowrap rounded-lg bg-black/75 px-3 py-1.5 text-xs font-semibold text-white ring-1 ring-white/10 backdrop-blur sm:text-sm">
          <span className={latest!.kind === "Goal" ? "text-gold" : latest!.kind === "RedCard" ? "text-down" : latest!.kind === "YellowCard" ? "text-yellow-300" : "text-sky-300"}>
            {KIND_LABEL[latest!.kind]}
          </span>{" "}
          <span lang="en">{latest!.playerName}</span>
          <span className="ml-1.5 text-zinc-400">{latest!.minute}'</span>
        </div>
      )}
    <svg className="block h-auto w-full rounded-xl" viewBox={`${-pad} ${-pad} ${W + pad * 2} ${H + pad * 2}`} style={height ? { height } : undefined} role="img" aria-label="Canlı maç">
      <defs>
        <pattern id="stripes" width="15" height={H} patternUnits="userSpaceOnUse">
          <rect width="7.5" height={H} fill="#1f6b3a" />
          <rect x="7.5" width="7.5" height={H} fill="#226f3e" />
        </pattern>
        <radialGradient id="vignette" cx="50%" cy="50%" r="70%">
          <stop offset="60%" stopColor="#000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000" stopOpacity="0.45" />
        </radialGradient>
        <filter id="glow">
          <feGaussianBlur stdDeviation="0.8" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect x={-pad} y={-pad} width={W + pad * 2} height={H + pad * 2} fill="#17552d" rx="2" />
      <rect width={W} height={H} fill="url(#stripes)" />
      <g fill="none" stroke="#ffffffb0" strokeWidth="0.35">
        <rect width={W} height={H} />
        <line x1={W / 2} y1="0" x2={W / 2} y2={H} />
        <circle cx={W / 2} cy={H / 2} r="9.15" />
        <rect y={H / 2 - 20.15} width="16.5" height="40.3" />
        <rect x={W - 16.5} y={H / 2 - 20.15} width="16.5" height="40.3" />
        <rect y={H / 2 - 9.16} width="5.5" height="18.32" />
        <rect x={W - 5.5} y={H / 2 - 9.16} width="5.5" height="18.32" />
        <rect x="-2" y={H / 2 - 3.66} width="2" height="7.32" fill="#ffffff22" />
        <rect x={W} y={H / 2 - 3.66} width="2" height="7.32" fill="#ffffff22" />
      </g>
      <circle cx={W / 2} cy={H / 2} r="0.5" fill="#fff" />
      {ph.kind === "goal" && (
        <rect
          x={ph.team === "home" ? W - 16.5 : 0}
          y={H / 2 - 20.15}
          width="16.5"
          height="40.3"
          fill={match[ph.team].color}
          opacity={0.25 + 0.2 * Math.sin(t / 2)}
        />
      )}
      {men.map(({ p, x, y, num }) => {
        const color = p.pos === "GK" ? "#e9b949" : match[p.team].color;
        const hot = tr ? ball.holder === p.id : ph.kind === "attack" && ph.player === p.id && ph.outcome === "Goal";
        return (
          <g key={p.id} transform={`translate(${x} ${y})`}>
            {hot && <circle r="3.2" fill="none" stroke="#ffd24a" strokeWidth="0.4" opacity={0.5 + 0.5 * Math.sin(t / 3)} />}
            <circle r="1.9" fill={color} stroke="#0008" strokeWidth="0.3" />
            <text y="0.75" textAnchor="middle" fontSize="2.1" fontWeight="800" fill={p.pos === "GK" ? "#1a1200" : "#fff"} fontFamily="Bebas Neue, sans-serif">
              {num}
            </text>
          </g>
        );
      })}
      <g filter="url(#glow)">
        <circle cx={ball.x} cy={ball.y + 0.6} r="0.9" fill="#0005" />
        <circle cx={ball.x} cy={ball.y} r="0.95" fill="#fff" />
      </g>
      <rect x={-pad} y={-pad} width={W + pad * 2} height={H + pad * 2} fill="url(#vignette)" pointerEvents="none" />
    </svg>
    </div>
  );
}

// ---- QR ------------------------------------------------------------------------------------

export function Qr({ url, size = 160 }: { url: string; size?: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: size * 2, color: { dark: "#09090b", light: "#ffffff" } }).then(setSrc);
  }, [url, size]);
  return src ? <img src={src} width={size} height={size} alt={`QR: ${url}`} className="rounded-xl bg-white p-1.5" /> : null;
}

// ---- Per-player match events ----------------------------------------------------------------

export type EventCounts = Record<number, Partial<Record<"Goal" | "Assist" | "Save" | "YellowCard" | "RedCard", number>>>;

/** How many goals, assists, saves and cards each player has so far (from the server feed). */
export function countEvents(feed: { player: number; kind: string }[] | undefined): EventCounts {
  const out: EventCounts = {};
  for (const f of feed ?? []) {
    const k = f.kind as keyof EventCounts[number];
    if (!["Goal", "Assist", "Save", "YellowCard", "RedCard"].includes(k)) continue;
    (out[f.player] ??= {})[k] = ((out[f.player] ??= {})[k] ?? 0) + 1;
  }
  return out;
}

/** Compact chips: "2 gol · 1 asist" and card marks. Nothing when the player has no events. */
export function EventChips({ c, className }: { c?: EventCounts[number]; className?: string }) {
  if (!c) return null;
  const parts: [string, number | undefined, string][] = [
    ["gol", c.Goal, "text-gold"],
    ["asist", c.Assist, "text-blue-300"],
    ["kurtarış", c.Save, "text-sky-300"],
  ];
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold", className)}>
      {parts
        .filter(([, v]) => v)
        .map(([label, v, color]) => (
          <span key={label} className={color}>
            {v} {label}
          </span>
        ))}
      {Array.from({ length: c.YellowCard ?? 0 }).map((_, i) => (
        <span key={`y${i}`} className="inline-block h-3 w-2 rounded-[2px] bg-yellow-400" title="Sarı kart" />
      ))}
      {Array.from({ length: c.RedCard ?? 0 }).map((_, i) => (
        <span key={`r${i}`} className="inline-block h-3 w-2 rounded-[2px] bg-red-600" title="Kırmızı kart" />
      ))}
    </span>
  );
}

// ---- Price race (several players on one time axis) ------------------------------------------

export const RACE_COLORS = ["#60a5fa", "#f5b83d", "#3db468", "#c084fc", "#f26d70"];

/** Multi-line price chart with a glowing head and a label at the end of each line. */
export function PriceRace({
  series,
  windowMs = 5 * 60_000,
  className,
}: {
  series: { id: number; name: string; color: string; history: { t: number; price: bigint }[] }[];
  windowMs?: number;
  className?: string;
}) {
  // Drawn at the container's real pixel size so text stays crisp and readable.
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 200 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: Math.max(300, el.clientWidth), h: Math.max(120, el.clientHeight) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const W = size.w, H = size.h, R = 150; // R: room for labels on the right
  const now = Date.now();
  const from = now - windowMs;
  const lines = series.map((s) => {
    const pts = s.history.filter((h) => h.t >= from).map((h) => ({ t: h.t, v: Number(h.price) / 1e18 }));
    const last = s.history[s.history.length - 1];
    if (last && (!pts.length || pts[0].t > from)) pts.unshift({ t: from, v: Number((s.history.filter((h) => h.t < from).pop() ?? s.history[0]).price) / 1e18 });
    if (last) pts.push({ t: now, v: Number(last.price) / 1e18 });
    return { ...s, pts };
  });
  const all = lines.flatMap((l) => l.pts.map((p) => p.v));
  const lo = Math.min(...all, Infinity) * 0.97, hi = Math.max(...all, -Infinity) * 1.03;
  const span = hi - lo || 1;
  const X = (t: number) => ((t - from) / windowMs) * (W - R);
  const Y = (v: number) => 12 + (1 - (v - lo) / span) * (H - 30);
  // Spread end labels so they do not overlap.
  const ends = lines.map((l) => ({ id: l.id, y: Y(l.pts[l.pts.length - 1]?.v ?? lo) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 22);
  const labelY = Object.fromEntries(ends.map((e) => [e.id, Math.min(e.y, H - 10)]));
  return (
    <div ref={box} className={cx("relative w-full", className)}>
    <svg width={W} height={H} className="absolute inset-0" role="img" aria-label="En değerli oyuncuların fiyat grafiği">
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={W - R} y1={12 + f * (H - 30)} y2={12 + f * (H - 30)} stroke="#ffffff10" strokeDasharray="3 5" />
      ))}
      {[5, 4, 3, 2, 1].map((m) => (
        <text key={m} x={Math.max(14, X(now - m * 60_000))} y={H - 2} fontSize="11" fill="#8a99ad" textAnchor="middle">
          -{m} dk
        </text>
      ))}
      {lines.map((l) => {
        if (l.pts.length < 2) return null;
        const d = l.pts.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`).join("");
        const end = l.pts[l.pts.length - 1];
        return (
          <g key={l.id}>
            <path d={d} fill="none" stroke={l.color} strokeOpacity="0.25" strokeWidth="7" strokeLinejoin="round" />
            <path d={d} fill="none" stroke={l.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
            <circle cx={X(end.t)} cy={Y(end.v)} r="7" fill={l.color} opacity="0.25">
              <animate attributeName="r" values="4;10;4" dur="1.8s" repeatCount="indefinite" />
            </circle>
            <circle cx={X(end.t)} cy={Y(end.v)} r="4" fill={l.color} />
            <line x1={X(end.t) + 6} x2={W - R + 10} y1={Y(end.v)} y2={labelY[l.id]} stroke={l.color} strokeOpacity="0.4" />
            <text x={W - R + 14} y={labelY[l.id] + 4} fontSize="13" fontWeight="700" fill="#eef2f7" lang="en">
              {l.name.split(" ").slice(-1)[0].slice(0, 10)}
            </text>
            <text x={W - 2} y={labelY[l.id] + 4} fontSize="13" fontWeight="700" fill={l.color} textAnchor="end">
              {end.v.toFixed(4)}
            </text>
          </g>
        );
      })}
    </svg>
    </div>
  );
}
