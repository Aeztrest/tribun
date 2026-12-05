import { useEffect, useMemo, useState } from "react";
import { api, errorText, KIND_TR, mon, short, writeTimed, type Player } from "./chain";
import { buyTotal, sellPayout, useStore, type Store } from "./store";
import { Scoreboard, Sparkline, changePct } from "./ui";

type Toast = { text: string; tone: "ok" | "err" };

export function Phone({ store }: { store: Store }) {
  const { ctx } = store;
  const { match, snapshotDelay } = ctx.config;
  const s = useStore(store, (x) => x);
  const [tab, setTab] = useState<"players" | "mine" | "feed">("players");
  const [team, setTeam] = useState<"home" | "away">("home");
  const [busy, setBusy] = useState<number | "claim" | "fund" | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const lastBuyBlock = useMemo(() => {
    const m: Record<number, number> = {};
    for (const t of s.trades) if (t.mine && t.isBuy && !(t.playerId in m)) m[t.playerId] = t.block;
    return m;
  }, [s.trades]);

  const totalClaimable = Object.values(s.claimable).reduce((a, b) => a + b, 0n);
  const lowBalance = s.monBalance !== undefined && s.monBalance < 10n ** 17n;

  async function trade(p: Player, n: number, isBuy: boolean) {
    const st = s.players[p.id];
    if (!st) return;
    setBusy(p.id);
    try {
      let r;
      if (isBuy) {
        const max = (buyTotal(st.supply, BigInt(n)) * 103n) / 100n;
        r = await writeTimed(ctx, "buy", [BigInt(p.id), BigInt(n), max], max);
      } else {
        const min = (sellPayout(st.supply, BigInt(n)) * 97n) / 100n;
        r = await writeTimed(ctx, "sell", [BigInt(p.id), BigInt(n), min]);
      }
      await store.ingest(r.receipt.logs);
      void store.refreshWallet();
      setToast({ text: `${p.name}: ${n} hisse ${isBuy ? "alındı" : "satıldı"} · onay ${r.ms} ms`, tone: "ok" });
    } catch (e) {
      setToast({ text: errorText(e), tone: "err" });
    } finally {
      setBusy(null);
    }
  }

  async function claim() {
    const ids = Object.entries(s.claimable).filter(([, v]) => v > 0n).map(([k]) => BigInt(k));
    if (!ids.length) return;
    setBusy("claim");
    try {
      const r = await writeTimed(ctx, "claim", [ids]);
      await store.ingest(r.receipt.logs);
      void store.refreshWallet();
      setToast({ text: `${mon(totalClaimable, 4)} MON temettü cüzdanında · ${r.ms} ms`, tone: "ok" });
    } catch (e) {
      setToast({ text: errorText(e), tone: "err" });
    } finally {
      setBusy(null);
    }
  }

  async function fund() {
    setBusy("fund");
    try {
      const res = await fetch(api("/fund"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: ctx.account.address }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      await store.refreshWallet();
      setToast({ text: `${body.amount} MON yüklendi`, tone: "ok" });
    } catch (e) {
      setToast({ text: errorText(e), tone: "err" });
    } finally {
      setBusy(null);
    }
  }

  const row = (p: Player) => {
    const st = s.players[p.id];
    if (!st) return null;
    const held = s.balances[p.id] || 0n;
    const pct = changePct(st);
    const waitBlocks = lastBuyBlock[p.id] !== undefined ? lastBuyBlock[p.id] + snapshotDelay - s.block : 0;
    const color = match[p.team].color;
    return (
      <div className="prow" key={p.id} style={{ borderLeftColor: color }}>
        <div className="prow-main">
          <div className="pname">
            <span className="pos">{p.pos}</span> {p.name}
          </div>
          <div className="pmeta">
            <b>{mon(st.price, 4)}</b> MON
            <span className={pct >= 0 ? "up" : "down"}>
              {pct >= 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%
            </span>
            {held > 0n && <span className="held">{held.toString()} hisse</span>}
            {held > 0n && waitBlocks > 0 && (
              <span className="warm" title="Yeni aldığın hisseler bu kadar blok sonra temettüye dahil olur">
                ⏳ {Math.ceil(waitBlocks * 0.4)} sn
              </span>
            )}
          </div>
        </div>
        <Sparkline points={st.history.map((h) => Number(h.price))} color={color} />
        <div className="pbtns">
          <button disabled={busy !== null} onClick={() => trade(p, 1, true)}>+1</button>
          <button disabled={busy !== null} onClick={() => trade(p, 5, true)}>+5</button>
          <button className="sell" disabled={busy !== null || held === 0n} onClick={() => trade(p, Number(held), false)}>
            Sat
          </button>
        </div>
      </div>
    );
  };

  const mine = match.players.filter((p) => (s.balances[p.id] || 0n) > 0n || (s.claimable[p.id] || 0n) > 0n);
  const portfolioValue = mine.reduce((a, p) => a + sellPayout(s.players[p.id]?.supply || 0n, s.balances[p.id] || 0n), 0n);

  return (
    <div className="phone">
      <Scoreboard match={match} server={s.server} connected={s.connected} pool={s.pool} />

      <div className="wallet">
        <div>
          <div className="label">Cüzdan {short(ctx.account.address)}</div>
          <div className="big">{mon(s.monBalance, 3)} MON</div>
        </div>
        {lowBalance ? (
          <button className="primary" disabled={busy !== null} onClick={fund}>
            {busy === "fund" ? "Yükleniyor…" : "Cüzdanı doldur"}
          </button>
        ) : (
          <button className="primary" disabled={busy !== null || totalClaimable === 0n} onClick={claim}>
            {busy === "claim" ? "Alınıyor…" : `Temettü al · ${mon(totalClaimable, 4)}`}
          </button>
        )}
      </div>

      <nav className="tabs">
        <button className={tab === "players" ? "on" : ""} onClick={() => setTab("players")}>Oyuncular</button>
        <button className={tab === "mine" ? "on" : ""} onClick={() => setTab("mine")}>Portföyüm</button>
        <button className={tab === "feed" ? "on" : ""} onClick={() => setTab("feed")}>Akış</button>
      </nav>

      {tab === "players" && (
        <>
          <div className="teams">
            {(["home", "away"] as const).map((t) => (
              <button key={t} className={team === t ? "on" : ""} style={{ borderColor: match[t].color }} onClick={() => setTeam(t)}>
                {match[t].name}
              </button>
            ))}
          </div>
          <div className="plist">{match.players.filter((p) => p.team === team).map(row)}</div>
        </>
      )}

      {tab === "mine" && (
        <div className="plist">
          <div className="summary">
            <div>
              <div className="label">Hisselerin satış değeri</div>
              <div className="big">{mon(portfolioValue, 4)} MON</div>
            </div>
            <div>
              <div className="label">Alınmamış temettü</div>
              <div className="big gold">{mon(totalClaimable, 4)} MON</div>
            </div>
          </div>
          {mine.length ? mine.map(row) : <p className="empty">Henüz hissen yok. Oyuncular sekmesinden al.</p>}
          <p className="hint">
            Temettü, olayın zincire yazıldığı bloktan {snapshotDelay} blok (yaklaşık {snapshotDelay * 0.4} saniye) önceki
            bakiyene göre dağıtılır. Golü görüp sonradan alan o golden pay alamaz.
          </p>
        </div>
      )}

      {tab === "feed" && (
        <div className="feed">
          {(s.server?.feed || []).map((f, i) => (
            <div className={`fitem k-${f.kind}`} key={i}>
              <span className="min">{f.minute}'</span>
              <span className="kind">{KIND_TR[f.kind] || f.kind}</span>
              <span className="who">{f.playerName}</span>
              <span className="div">{f.dividend && f.dividend !== "0" ? `+${Number(f.dividend).toFixed(4)} MON` : ""}</span>
            </div>
          ))}
          {!s.server?.feed.length && <p className="empty">Maç başlayınca olaylar burada akar.</p>}
        </div>
      )}

      {toast && <div className={`toast ${toast.tone}`}>{toast.text}</div>}
      {s.moment && <MomentOverlay store={store} />}
    </div>
  );
}

function MomentOverlay({ store }: { store: Store }) {
  const moment = useStore(store, (x) => x.moment)!;
  const { match } = store.ctx.config;
  const player = match.players.find((p) => p.id === moment.feed.player)!;
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => store.dismissMoment(), 7000);
    return () => clearTimeout(t);
  }, [moment.shownAt, store]);

  const ev = moment.chain;
  const isGoal = moment.feed.kind === "Goal";
  const color = match[player.team].color;

  async function buyNow() {
    setBusy(true);
    try {
      const st = store.state.players[player.id];
      const max = (buyTotal(st.supply, 5n) * 103n) / 100n;
      const r = await writeTimed(store.ctx, "buy", [BigInt(player.id), 5n, max], max);
      await store.ingest(r.receipt.logs);
    } catch {
      /* the list view shows errors; keep the moment clean */
    } finally {
      setBusy(false);
      store.dismissMoment();
    }
  }

  return (
    <div className="moment" style={{ background: `radial-gradient(circle at 50% 30%, ${color}ee, #0b1410 75%)` }} onClick={() => store.dismissMoment()}>
      <div className="moment-kind">{isGoal ? "GOL!" : KIND_TR[moment.feed.kind]}</div>
      <div className="moment-player">
        {moment.feed.minute}' {player.name}
      </div>
      <div className="moment-team">{match[player.team].name}</div>
      {isGoal && (
        <div className="moment-div">
          {!ev && <span className="pulse">Temettü zincire yazılıyor…</span>}
          {ev && (
            <>
              <div>
                Hisse sahiplerine <b>{mon(ev.dividend, 4)} MON</b> dağıtıldı
                {moment.feed.ms !== undefined && <span className="ms"> · {moment.feed.ms} ms</span>}
              </div>
              {ev.myShare && ev.myShare > 0n ? (
                <div className="mine">Senin payın: +{mon(ev.myShare, 5)} MON</div>
              ) : ev.myHeldNow && ev.myHeldNow > 0n ? (
                <div className="late">Hisseni golden hemen önce aldın: bu golden pay yok ({store.ctx.config.snapshotDelay} blok kuralı).</div>
              ) : (
                <div className="late">Bu oyuncunun hissesi sende yoktu.</div>
              )}
            </>
          )}
        </div>
      )}
      {isGoal && (
        <button
          className="primary"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            void buyNow();
          }}
        >
          {busy ? "Alınıyor…" : `${player.name} · 5 hisse al`}
        </button>
      )}
    </div>
  );
}
