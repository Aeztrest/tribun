import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import type { MatchData, Player } from "./chain";
import { mon } from "./chain";
import { ballAt, displayClock, eventAt, H, liveClock, matchEnd, phaseAt, playersAt, shirtNumber, trackBall, trackMen, W } from "./pitch";
import { useStore, type ServerState, type Store } from "./store";

// ---- Jersey avatar ----------------------------------------------------------------------

export function Jersey({ player, match, size = 40 }: { player: Player; match: MatchData; size?: number }) {
  const color = match[player.team].color;
  const num = shirtNumber(player, match);
  const gk = player.pos === "GK";
  const body = gk ? "#e9b949" : color;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" className="jersey" aria-hidden>
      <path
        d="M13 4 L8 6 L2 12 L6 18 L10 15 L10 36 L30 36 L30 15 L34 18 L38 12 L32 6 L27 4 Q20 9 13 4 Z"
        fill={body}
        stroke="#00000055"
        strokeWidth="1"
      />
      <path d="M13 4 Q20 9 27 4" fill="none" stroke="#ffffffaa" strokeWidth="1.5" />
      <text x="20" y="29" textAnchor="middle" fontSize="13" fontWeight="800" fill={gk ? "#1a1200" : "#fff"} fontFamily="Bebas Neue, sans-serif">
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
      const e = 1 - Math.pow(1 - p, 3);
      setV(a + (target - a) * e);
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

/** Wraps a value and flashes green/red when it changes. */
export function Flash({ value, children }: { value: bigint | number; children: React.ReactNode }) {
  const prev = useRef(value);
  const [cls, setCls] = useState("");
  useEffect(() => {
    if (value === prev.current) return;
    setCls(value > prev.current ? "flash-up" : "flash-down");
    prev.current = value;
    const t = setTimeout(() => setCls(""), 700);
    return () => clearTimeout(t);
  }, [value]);
  return <span className={`flash ${cls}`}>{children}</span>;
}

// ---- Sparkline ----------------------------------------------------------------------------

export function Spark({ points, color, w = 80, h = 30, fill = true }: { points: number[]; color: string; w?: number; h?: number; fill?: boolean }) {
  const pts = points.length > 1 ? points : [points[0] ?? 0, points[0] ?? 0];
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const span = hi - lo || 1;
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * w, h - 3 - ((v - lo) / span) * (h - 6)] as const);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const id = `g${color.replace("#", "")}${w}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="spark" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.35" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={`${d}L${w} ${h}L0 ${h}Z`} fill={`url(#${id})`} />}
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// ---- Scorebug ----------------------------------------------------------------------------

export function Scorebug({ match, server, store, big }: { match: MatchData; server?: ServerState; store: Store; big?: boolean }) {
  const base = useStore(store, (s) => s.clockBase);
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  // Always the current time: a stale timestamp with a fresh clock base would show the clock going back.
  const clock = displayClock(Math.min(liveClock(base, performance.now()), matchEnd(match)), match);
  const mm = Math.floor(clock / 60);
  const ss = Math.floor(clock % 60);
  const st = server?.status || "pre";
  const label = st === "live" ? "CANLI" : st === "paused" ? "DURDU" : st === "ended" ? "MAÇ SONU" : "BAŞLAMADI";
  return (
    <div className={`bug ${big ? "big" : ""}`}>
      <div className="bug-team" style={{ ["--c" as any]: match.home.color }}>
        <span className="chip" />
        {match.home.short}
      </div>
      <div className="bug-score">
        <span>{server?.score.home ?? 0}</span>
        <i>-</i>
        <span>{server?.score.away ?? 0}</span>
      </div>
      <div className="bug-team away" style={{ ["--c" as any]: match.away.color }}>
        {match.away.short}
        <span className="chip" />
      </div>
      <div className={`bug-clock s-${st}`}>
        {st === "live" && <b className="live-dot" />}
        {st === "pre" ? label : `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`}
        {st !== "pre" && st !== "live" && <em>{label}</em>}
      </div>
      {st === "ended" && match.result && <div className="bug-result">{match.result}</div>}
    </div>
  );
}

// ---- Live pitch ---------------------------------------------------------------------------

const KIND_LABEL: Record<string, string> = { Goal: "GOL!", Save: "KURTARIŞ", YellowCard: "SARI KART", RedCard: "KIRMIZI KART" };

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

  if (!frame) return <div className="pitch-box" />;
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
    <div className="pitch-box">
      {showLabel && (
        <div className={`pitch-label k-${latest!.kind}`}>
          {KIND_LABEL[latest!.kind]} <span lang="en">{latest!.playerName}</span>
        </div>
      )}
    <svg className="pitch" viewBox={`${-pad} ${-pad} ${W + pad * 2} ${H + pad * 2}`} style={height ? { height } : undefined} role="img" aria-label="Canlı maç">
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
    QRCode.toDataURL(url, { margin: 1, width: size * 2, color: { dark: "#0b0f1a", light: "#ffffff" } }).then(setSrc);
  }, [url, size]);
  return src ? <img src={src} width={size} height={size} alt={`QR: ${url}`} className="qr" /> : null;
}

export const fmtMon = mon;
