import { mon, type MatchData } from "./chain";
import type { PlayerState, ServerState } from "./store";

const STATUS_TR: Record<string, string> = { pre: "Başlamadı", live: "Canlı", paused: "Durdu", ended: "Bitti" };

export function Scoreboard({
  match,
  server,
  connected,
  pool,
  large,
}: {
  match: MatchData;
  server?: ServerState;
  connected: boolean;
  pool?: bigint;
  large?: boolean;
}) {
  const st = server?.status || "pre";
  return (
    <header className={`score ${large ? "large" : ""}`}>
      <div className="team home" style={{ color: match.home.color }}>
        {match.home.short}
      </div>
      <div className="mid">
        <div className="nums">
          {server?.score.home ?? 0} <span>–</span> {server?.score.away ?? 0}
        </div>
        <div className={`status s-${st}`}>
          {st === "live" && <i className="dot" />}
          {STATUS_TR[st]} {st !== "pre" && `· ${server?.minute ?? 0}'`}
          {!connected && " · bağlantı yok"}
        </div>
      </div>
      <div className="team away" style={{ color: match.away.color }}>
        {match.away.short}
      </div>
      {pool !== undefined && <div className="pool">Ödül havuzu {mon(pool, 2)} MON</div>}
    </header>
  );
}

export function Sparkline({ points, color, w = 72, h = 28 }: { points: number[]; color: string; w?: number; h?: number }) {
  const pts = points.length > 1 ? points : [points[0] ?? 0, points[0] ?? 0];
  const lo = Math.min(...pts);
  const hi = Math.max(...pts);
  const span = hi - lo || 1;
  const d = pts
    .map((v, i) => `${i === 0 ? "M" : "L"}${((i / (pts.length - 1)) * w).toFixed(1)} ${(h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)}`)
    .join("");
  return (
    <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <path d={d} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" />
    </svg>
  );
}

export function changePct(p: PlayerState) {
  if (p.openPrice === 0n) return 0;
  return (Number(p.price - p.openPrice) / Number(p.openPrice)) * 100;
}
