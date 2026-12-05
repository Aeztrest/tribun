import { useEffect, useState } from "react";
import { KIND_TR, mon } from "./chain";
import { useStore, type Store } from "./store";
import { Scoreboard, changePct } from "./ui";

const WINDOW = 60; // seconds shown in the burst chart

export function BigScreen({ store }: { store: Store }) {
  const s = useStore(store, (x) => x);
  const { match } = store.ctx.config;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const buckets = Array.from({ length: WINDOW }, () => ({ bot: 0, human: 0 }));
  for (const t of s.trades) {
    const age = Math.floor((now - t.t) / 1000);
    if (age >= 0 && age < WINDOW) buckets[WINDOW - 1 - age][t.bot ? "bot" : "human"]++;
  }
  const last5 = buckets.slice(-5).reduce((a, b) => a + b.bot + b.human, 0) / 5;
  const total60 = buckets.reduce((a, b) => a + b.bot + b.human, 0);
  const peak = Math.max(4, ...buckets.map((b) => b.bot + b.human));
  const goals = s.chainEvents.filter((e) => e.kind === "Goal" && now - e.t < WINDOW * 1000);
  const lastDividend = s.chainEvents.find((e) => e.dividend > 0n);
  const nameOf = (id: number) => match.players.find((p) => p.id === id)?.name || `#${id}`;

  const movers = match.players
    .map((p) => ({ p, st: s.players[p.id] }))
    .filter((x) => x.st)
    .map((x) => ({ ...x, pct: changePct(x.st) }))
    .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
    .slice(0, 6);

  const W = 900;
  const H = 260;
  const bw = W / WINDOW;

  return (
    <div className="bigscreen">
      <Scoreboard match={match} server={s.server} connected={s.connected} pool={s.pool} large />

      <div className="tiles">
        <div className="tile accent">
          <div className="label">İşlem / sn (son 5 sn)</div>
          <div className="value">{last5.toFixed(1)}</div>
        </div>
        <div className="tile">
          <div className="label">Son 60 sn işlem</div>
          <div className="value">{total60}</div>
        </div>
        <div className="tile">
          <div className="label">Blok</div>
          <div className="value">#{s.block.toLocaleString("tr-TR")}</div>
        </div>
        <div className="tile">
          <div className="label">Son temettü</div>
          <div className="value small">
            {lastDividend ? `${mon(lastDividend.dividend, 3)} MON · ${nameOf(lastDividend.playerId)}` : "–"}
          </div>
        </div>
      </div>

      <div className="chart">
        <div className="chart-title">Golden sonra herkes aynı anda alıyor: saniye başına işlem, son 60 saniye</div>
        <svg viewBox={`0 0 ${W} ${H + 30}`} width="100%">
          {[0.25, 0.5, 0.75, 1].map((f) => (
            <line key={f} x1="0" x2={W} y1={H - f * H} y2={H - f * H} stroke="#ffffff14" />
          ))}
          {buckets.map((b, i) => {
            const hb = (b.bot / peak) * H;
            const hh = (b.human / peak) * H;
            return (
              <g key={i}>
                <rect x={i * bw + 1} y={H - hb} width={bw - 2} height={hb} fill="#4fd18b66" />
                <rect x={i * bw + 1} y={H - hb - hh} width={bw - 2} height={hh} fill="#4fd18b" />
              </g>
            );
          })}
          {goals.map((g) => {
            const x = W - ((now - g.t) / 1000) * bw;
            return (
              <g key={g.key}>
                <line x1={x} x2={x} y1="0" y2={H} stroke="#ffd24a" strokeDasharray="4 4" />
                <text x={x + 6} y="16" fill="#ffd24a" fontSize="14" fontWeight="700">
                  GOL {nameOf(g.playerId)}
                </text>
              </g>
            );
          })}
          <line x1="0" x2={W} y1={H} y2={H} stroke="#ffffff40" />
          <text x="0" y={H + 22} fill="#ffffff80" fontSize="13">−60 sn</text>
          <text x={W} y={H + 22} fill="#ffffff80" fontSize="13" textAnchor="end">şimdi</text>
          <text x={W / 2} y={H + 22} fill="#ffffff80" fontSize="13" textAnchor="middle">
            koyu: kullanıcı · açık: simülasyon botu
          </text>
        </svg>
      </div>

      <div className="cols">
        <div className="panel">
          <div className="panel-title">En çok hareket eden hisseler</div>
          {movers.map(({ p, st, pct }) => (
            <div className="mover" key={p.id}>
              <span className="bar" style={{ background: match[p.team].color }} />
              <span className="n">{p.name}</span>
              <span className="price">{mon(st.price, 4)}</span>
              <span className={pct >= 0 ? "up" : "down"}>
                {pct >= 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%
              </span>
            </div>
          ))}
        </div>
        <div className="panel">
          <div className="panel-title">Maç akışı (zincirde)</div>
          {(s.server?.feed || []).slice(0, 7).map((f, i) => (
            <div className={`fitem k-${f.kind}`} key={i}>
              <span className="min">{f.minute}'</span>
              <span className="kind">{KIND_TR[f.kind] || f.kind}</span>
              <span className="who">{f.playerName}</span>
              <span className="div">
                {f.dividend && f.dividend !== "0" ? `+${Number(f.dividend).toFixed(3)} MON` : ""}
                {f.ms !== undefined ? ` · ${f.ms} ms` : ""}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="foot">
        {store.ctx.config.chainName} · {match.title} · {match.note}
      </div>
    </div>
  );
}
