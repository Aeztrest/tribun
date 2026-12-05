import { useEffect, useMemo, useState } from "react";
import { mon, short } from "./chain";
import { useStore, type ChainEvent, type Store } from "./store";
import { changePct } from "./ui";
import { CountUp, Flash, Jersey, Pitch, Qr, Scorebug, Spark } from "./components";
import { enableSound, goalFx, cardFx, isSoundOn } from "./fx";

const WINDOW = 60;
const ROW = 56;
const n = (wei: bigint) => Number(wei) / 1e18;

export function BigScreen({ store }: { store: Store }) {
  const s = useStore(store, (x) => x);
  const { match } = store.ctx.config;
  const [now, setNow] = useState(Date.now());
  const [sound, setSound] = useState(isSoundOn());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  // Burst chart buckets
  const buckets = Array.from({ length: WINDOW }, () => ({ bot: 0, human: 0 }));
  for (const t of s.trades) {
    const age = Math.floor((now - t.t) / 1000);
    if (age >= 0 && age < WINDOW) buckets[WINDOW - 1 - age][t.bot ? "bot" : "human"]++;
  }
  const tps = buckets.slice(-5).reduce((a, b) => a + b.bot + b.human, 0) / 5;
  const peak = Math.max(4, ...buckets.map((b) => b.bot + b.human));
  const goals = s.chainEvents.filter((e) => e.kind === "Goal" && now - e.t < WINDOW * 1000);
  const oracleMs = (s.server?.feed || []).map((f) => f.ms).filter((x): x is number => typeof x === "number");
  const medianMs = oracleMs.length ? [...oracleMs].sort((a, b) => a - b)[Math.floor(oracleMs.length / 2)] : null;
  const paid = s.chainEvents.reduce((a, e) => a + e.dividend, 0n);

  const board = useMemo(
    () =>
      match.players
        .map((p) => ({ p, st: s.players[p.id] }))
        .filter((x) => x.st)
        .sort((a, b) => Number(b.st.price - a.st.price))
        .slice(0, 10),
    [s.players, match.players],
  );
  const rankOf = new Map(board.map((b, i) => [b.p.id, i]));
  const nameOf = (id: number) => match.players.find((p) => p.id === id)?.name || `#${id}`;

  // Goal takeover on the TV: shown for the latest goal event for ~14 s.
  const lastGoal = s.chainEvents.find((e) => e.kind === "Goal");
  const showGoal = lastGoal && now - lastGoal.t < 14_000;
  const lastCard = s.chainEvents.find((e) => e.kind === "RedCard" || e.kind === "YellowCard");
  useEffect(() => {
    if (!lastGoal) return;
    if (Date.now() - lastGoal.t < 3000) goalFx(match[match.players.find((p) => p.id === lastGoal.playerId)!.team].color);
  }, [lastGoal?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (lastCard && Date.now() - lastCard.t < 3000) cardFx();
  }, [lastCard?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const joinUrl = `${location.origin}/`;

  return (
    <div className="tv">
      <div className="tv-top">
        <Scorebug match={match} server={s.server} store={store} big />
        <div className="tv-brand">
          <b>TRİBÜN</b>
          <span>canlı maç borsası</span>
        </div>
        <div className="tv-stats">
          <div>
            <span>İŞLEM / SN</span>
            <b className="accent">{tps.toFixed(1)}</b>
          </div>
          <div>
            <span>ONAY (ORACLE)</span>
            <b>{medianMs !== null ? `${medianMs} ms` : "–"}</b>
          </div>
          <div>
            <span>BLOK</span>
            <b>#{s.block.toLocaleString("tr-TR")}</b>
          </div>
          <div>
            <span>ÖDÜL HAVUZU</span>
            <b className="gold">
              <CountUp value={n(s.pool ?? 0n)} digits={2} /> MON
            </b>
          </div>
        </div>
        {!sound && (
          <button
            className="sound-btn"
            onClick={() => {
              enableSound();
              setSound(true);
            }}
          >
            Sesi aç
          </button>
        )}
      </div>

      <div className="tv-main">
        <div className="tv-left">
          <div className="tv-pitch">
            <Pitch store={store} />
          </div>
          <div className="tv-chart">
            <div className="tv-chart-title">
              Saniye başına işlem · son 60 sn <span className="legend-human">kullanıcı</span>
              <span className="legend-bot">simülasyon botu</span>
            </div>
            <svg viewBox="0 0 600 110" preserveAspectRatio="none" className="burst">
              {buckets.map((b, i) => {
                const hb = (b.bot / peak) * 100;
                const hh = (b.human / peak) * 100;
                return (
                  <g key={i}>
                    <rect x={i * 10 + 1} y={110 - hb} width="8" height={hb} fill="#836ef966" rx="1.5" />
                    <rect x={i * 10 + 1} y={110 - hb - hh} width="8" height={hh} fill="#3ee08f" rx="1.5" />
                  </g>
                );
              })}
              {goals.map((g) => {
                const x = 600 - ((now - g.t) / 1000) * 10;
                return <line key={g.key} x1={x} x2={x} y1="0" y2="110" stroke="#ffd24a" strokeWidth="2" strokeDasharray="5 4" />;
              })}
            </svg>
          </div>
        </div>

        <div className="tv-right">
          <div className="board-title">
            BORSA <span>en değerli 10 oyuncu</span>
          </div>
          <div className="board" style={{ height: ROW * 10 }}>
            {match.players.map((p) => {
              const r = rankOf.get(p.id);
              const st = s.players[p.id];
              if (r === undefined || !st) return null;
              const pct = changePct(st);
              return (
                <div key={p.id} className="brow" style={{ transform: `translateY(${r * ROW}px)` }}>
                  <span className="brank">{r + 1}</span>
                  <Jersey player={p} match={match} size={38} />
                  <span className="bname">
                    {p.name}
                    <small>
                      {p.pos} · {match[p.team].short} · {st.supply.toString()} hisse
                    </small>
                  </span>
                  <Spark points={st.history.map((h) => Number(h.price))} color={pct >= 0 ? "#3ee08f" : "#ff5d5d"} w={70} h={28} fill={false} />
                  <span className="bprice">
                    <Flash value={st.price}>{mon(st.price, 4)}</Flash>
                  </span>
                  <span className={`pct ${pct >= 0 ? "up" : "down"}`}>
                    {pct >= 0 ? "+" : ""}
                    {pct.toFixed(1)}%
                  </span>
                </div>
              );
            })}
          </div>
          <div className="join">
            <Qr url={joinUrl} size={132} />
            <div>
              <b>Telefonundan katıl</b>
              <span>{joinUrl.replace(/^https?:\/\//, "")}</span>
              <small>Ücretsiz 0,2 testnet MON · cüzdan kurulumu yok</small>
              <small className="gold">Bugüne kadar dağıtılan temettü: {mon(paid, 3)} MON</small>
              {match.credit && <small>{match.title} · {match.credit}</small>}
            </div>
          </div>
        </div>
      </div>

      <div className="ticker">
        <span className="ticker-label">CANLI İŞLEMLER</span>
        <div className="ticker-items">
          {s.trades.slice(0, 14).map((t) => (
            <span key={t.key} className={`tick ${t.isBuy ? "buy" : "sell"} ${t.mine ? "mine" : ""}`}>
              {t.bot ? "bot" : short(t.trader)} {t.isBuy ? "aldı" : "sattı"} <b>{t.amount}×</b> {nameOf(t.playerId)}
            </span>
          ))}
          {!s.trades.length && <span className="tick">Maç başlayınca işlemler burada akar</span>}
        </div>
      </div>

      {showGoal && lastGoal && <TvGoal store={store} ev={lastGoal} now={now} />}
    </div>
  );
}

function TvGoal({ store, ev, now }: { store: Store; ev: ChainEvent; now: number }) {
  const { match } = store.ctx.config;
  const trades = useStore(store, (x) => x.trades);
  const feed = useStore(store, (x) => x.server?.feed);
  const player = match.players.find((p) => p.id === ev.playerId)!;
  const color = match[player.team].color;
  const item = feed?.find((f) => f.player === ev.playerId && f.kind === "Goal" && f.minute === ev.minute);
  // Bought after the snapshot block: these wallets get nothing from this goal.
  const late = trades.filter((t) => t.playerId === ev.playerId && t.isBuy && t.block > ev.snapshotBlock && t.t >= ev.t - 20_000);
  const lateWallets = [...new Map(late.map((t) => [t.trader.toLowerCase(), t])).values()];
  const earners = ev.earners || [];
  const age = now - ev.t;

  return (
    <div className="tv-goal" style={{ ["--c" as any]: color }}>
      <div className="to-rays" />
      <div className="tvg-left">
        <div className="tvg-word">GOL!</div>
        <div className="tvg-who">
          <Jersey player={player} match={match} size={120} />
          <div>
            <div className="tvg-name" lang="en">{player.name}</div>
            <div className="tvg-sub">
              {ev.minute}' · {match[player.team].name}
            </div>
          </div>
        </div>
        <div className="tvg-dist">
          <CountUp value={n(ev.dividend)} digits={4} ms={1200} /> MON
          <small>
            {earners.length} hissedara dağıtıldı{item?.ms !== undefined ? ` · ⚡ ${item.ms} ms` : ""}
          </small>
        </div>
      </div>
      <div className="tvg-cols">
        <div className="tvg-col">
          <div className="tvg-col-title">KAZANANLAR · golden 10 sn önce hissesi olanlar</div>
          {earners.slice(0, 7).map((e, i) => (
            <div key={e.address} className={`tvg-row win ${e.mine ? "mine" : ""}`} style={{ animationDelay: `${i * 120}ms` }}>
              <span>{e.bot ? "bot " : ""}{short(e.address)}</span>
              <b>+{mon(e.share, 4)}</b>
            </div>
          ))}
          {!earners.length && (
            <div className="tvg-row dim">{ev.dividend === 0n ? "Golden önce kimsede hisse yoktu: havuz bir sonraki gole kaldı" : "hesaplanıyor…"}</div>
          )}
        </div>
        <div className="tvg-col">
          <div className="tvg-col-title">GOLDEN SONRA ALANLAR · 0 MON</div>
          {lateWallets.slice(0, 7).map((t, i) => (
            <div key={t.key} className="tvg-row lose" style={{ animationDelay: `${i * 120}ms` }}>
              <span>{t.bot ? "bot " : ""}{short(t.trader)}</span>
              <b>0</b>
            </div>
          ))}
          {!lateWallets.length && <div className="tvg-row dim">{age < 4000 ? "geç kalanlar geliyor…" : "kimse geç kalmadı"}</div>}
          <div className="tvg-rule">Golü ekranda görüp hemen alan kazanamaz: temettü {store.ctx.config.snapshotDelay} blok önceki bakiyeye göre.</div>
        </div>
      </div>
    </div>
  );
}
