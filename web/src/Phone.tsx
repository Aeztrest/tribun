import { useEffect, useMemo, useState } from "react";
import { api, errorText, KIND_TR, mon, short, writeTimed, type Player } from "./chain";
import { buyTotal, sellPayout, useStore, type Store } from "./store";
import { changePct } from "./ui";
import { CountUp, Flash, Jersey, Pitch, Scorebug, Spark } from "./components";
import { cardFx, coin, enableSound, goalFx } from "./fx";

type Toast = { text: string; tone: "ok" | "err"; ms?: number };
type Filter = "all" | "home" | "away" | "mine";

const n = (wei: bigint) => Number(wei) / 1e18;

export function Phone({ store }: { store: Store }) {
  const { ctx } = store;
  const { match, snapshotDelay } = ctx.config;
  const s = useStore(store, (x) => x);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Player | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [showPitch, setShowPitch] = useState(true);
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem("tribun.onboarded") === "1");

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Hot = several buys in the last 20 seconds.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const heat = useMemo(() => {
    const m: Record<number, number> = {};
    for (const t of s.trades) if (t.isBuy && now - t.t < 20_000) m[t.playerId] = (m[t.playerId] || 0) + t.amount;
    return m;
  }, [s.trades, now]);

  const lastBuyBlock = useMemo(() => {
    const m: Record<number, number> = {};
    for (const t of s.trades) if (t.mine && t.isBuy && !(t.playerId in m)) m[t.playerId] = t.block;
    return m;
  }, [s.trades]);

  const totalClaimable = Object.values(s.claimable).reduce((a, b) => a + b, 0n);
  const holdingsValue = match.players.reduce((a, p) => a + sellPayout(s.players[p.id]?.supply || 0n, s.balances[p.id] || 0n), 0n);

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
      setToast({ text: `${body.amount} MON cüzdanında`, tone: "ok" });
    } catch (e) {
      setToast({ text: errorText(e), tone: "err" });
    } finally {
      setBusy(null);
    }
  }

  async function start() {
    enableSound();
    localStorage.setItem("tribun.onboarded", "1");
    setOnboarded(true);
    if ((s.monBalance ?? 0n) < 5n * 10n ** 16n) await fund();
  }

  async function trade(p: Player, amount: number, isBuy: boolean) {
    const st = s.players[p.id];
    if (!st || amount <= 0) return;
    setBusy(`${p.id}`);
    try {
      let r;
      if (isBuy) {
        const max = (buyTotal(st.supply, BigInt(amount)) * 103n) / 100n;
        r = await writeTimed(ctx, "buy", [BigInt(p.id), BigInt(amount), max], max);
      } else {
        const min = (sellPayout(st.supply, BigInt(amount)) * 97n) / 100n;
        r = await writeTimed(ctx, "sell", [BigInt(p.id), BigInt(amount), min]);
      }
      await store.ingest(r.receipt.logs);
      void store.refreshWallet();
      setToast({ text: `${amount} × ${p.name} ${isBuy ? "alındı" : "satıldı"}`, tone: "ok", ms: r.ms });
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
      coin();
      setToast({ text: `+${mon(totalClaimable, 4)} MON temettü cüzdanında`, tone: "ok", ms: r.ms });
    } catch (e) {
      setToast({ text: errorText(e), tone: "err" });
    } finally {
      setBusy(null);
    }
  }

  const list = match.players
    .filter((p) =>
      filter === "all" ? true : filter === "mine" ? (s.balances[p.id] || 0n) > 0n || (s.claimable[p.id] || 0n) > 0n : p.team === filter,
    )
    .sort((a, b) => Number((s.players[b.id]?.price || 0n) - (s.players[a.id]?.price || 0n)));

  return (
    <div className="app">
      <header className="top">
        <Scorebug match={match} server={s.server} store={store} />
        <button className="pitch-toggle" onClick={() => setShowPitch((v) => !v)}>
          {showPitch ? "Sahayı gizle" : "Maçı izle"}
        </button>
      </header>

      {showPitch && (
        <div className="pitch-wrap">
          <Pitch store={store} />
        </div>
      )}

      <section className="wallet-card">
        <div className="wc-row">
          <div>
            <div className="wc-label">Cüzdanın · {short(ctx.account.address)}</div>
            <div className="wc-balance">
              <CountUp value={n(s.monBalance ?? 0n)} digits={3} /> <small>MON</small>
            </div>
          </div>
          <div className="wc-right">
            <div className="wc-label">Hisselerin</div>
            <div className="wc-hold">
              <CountUp value={n(holdingsValue)} digits={3} /> <small>MON</small>
            </div>
          </div>
        </div>
        {(s.monBalance ?? 0n) < 2n * 10n ** 16n ? (
          <button className="btn-gold wide" disabled={busy !== null} onClick={fund}>
            {busy === "fund" ? "Yükleniyor…" : "Ücretsiz 0,2 MON al"}
          </button>
        ) : (
          <button className={`btn-gold wide ${totalClaimable > 0n ? "glow" : ""}`} disabled={busy !== null || totalClaimable === 0n} onClick={claim}>
            {busy === "claim" ? "Toplanıyor…" : totalClaimable > 0n ? <>Temettüyü topla · +<CountUp value={n(totalClaimable)} digits={4} /> MON</> : "Gol olunca temettü burada birikir"}
          </button>
        )}
        <div className="wc-pool">
          Ödül havuzu <b><CountUp value={n(s.pool ?? 0n)} digits={2} /> MON</b> · her golde %5'i golcünün hissedarlarına
        </div>
      </section>

      <nav className="chips">
        {(
          [
            ["all", "Tümü"],
            ["home", match.home.name],
            ["away", match.away.name],
            ["mine", "Kadrom"],
          ] as [Filter, string][]
        ).map(([k, label]) => (
          <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </nav>

      <div className="market">
        {list.map((p) => {
          const st = s.players[p.id];
          if (!st) return null;
          const pct = changePct(st);
          const held = s.balances[p.id] || 0n;
          const hot = (heat[p.id] || 0) >= 4;
          return (
            <button key={p.id} className={`mrow ${hot ? "hot" : ""}`} onClick={() => setOpen(p)}>
              <Jersey player={p} match={match} size={42} />
              <div className="mrow-mid">
                <div className="mrow-name">
                  {p.name} {hot && <span className="badge-hot">SICAK</span>}
                </div>
                <div className="mrow-sub">
                  {p.pos} · {match[p.team].short}
                  {held > 0n && <span className="held"> · {held.toString()} hisse</span>}
                </div>
              </div>
              <Spark points={st.history.map((h) => Number(h.price))} color={pct >= 0 ? "#3ee08f" : "#ff5d5d"} w={56} h={26} fill={false} />
              <div className="mrow-price">
                <Flash value={st.price}>{mon(st.price, 4)}</Flash>
                <span className={`pct ${pct >= 0 ? "up" : "down"}`}>
                  {pct >= 0 ? "+" : ""}
                  {pct.toFixed(1)}%
                </span>
              </div>
            </button>
          );
        })}
        {!list.length && <p className="empty">Henüz hissen yok. Bir oyuncuya dokun ve al.</p>}
      </div>

      <p className="foot-note">
        {match.title}{match.credit ? ` · ${match.credit}` : ""}. Temettü, olayın zincire yazıldığı bloktan {snapshotDelay} blok (~{snapshotDelay * 0.4} sn) önceki
        hissedarlara dağıtılır. Monad Testnet · testnet MON, gerçek para değil.
      </p>

      {open && (
        <Sheet
          store={store}
          player={open}
          busy={busy !== null}
          waitBlocks={lastBuyBlock[open.id] !== undefined ? lastBuyBlock[open.id] + snapshotDelay - s.block : 0}
          onClose={() => setOpen(null)}
          onTrade={trade}
        />
      )}

      {s.moment && <Moment store={store} onBuy={(p) => trade(p, 5, true)} />}

      {toast && (
        <div className={`toast ${toast.tone}`}>
          {toast.text}
          {toast.ms !== undefined && <span className="toast-ms">⚡ {toast.ms} ms</span>}
        </div>
      )}

      {!onboarded && <Onboarding store={store} busy={busy === "fund"} onStart={start} />}
    </div>
  );
}

function Onboarding({ store, busy, onStart }: { store: Store; busy: boolean; onStart: () => void }) {
  const { match } = store.ctx.config;
  return (
    <div className="onboard">
      <div className="ob-logo">TRİBÜN</div>
      <div className="ob-tag">Maçı izle. Oyuncuya yatırım yap. Gol olunca kazan.</div>
      <div className="ob-match">
        <span style={{ color: match.home.color }}>{match.home.name}</span> vs <span style={{ color: match.away.color }}>{match.away.name}</span>
      </div>
      <ol className="ob-steps">
        <li>
          <b>Oyuncu hissesi al.</b> Fiyatı talep belirler: herkes alırsa yükselir.
        </li>
        <li>
          <b>Gol olsun.</b> Ödül havuzunun %5'i, golden önce hissesi olanlara saniyeler içinde dağıtılır.
        </li>
        <li>
          <b>Topla ya da sat.</b> Her şey Monad üzerinde, onay bir saniyenin altında.
        </li>
      </ol>
      <button className="btn-primary huge" disabled={busy} onClick={onStart}>
        {busy ? "Cüzdanın hazırlanıyor…" : "Başla · ücretsiz 0,2 MON"}
      </button>
      <div className="ob-small">Testnet: gerçek para yok. Ses ve titreşim gol anı için açılır.</div>
    </div>
  );
}

function Sheet({
  store,
  player,
  busy,
  waitBlocks,
  onClose,
  onTrade,
}: {
  store: Store;
  player: Player;
  busy: boolean;
  waitBlocks: number;
  onClose: () => void;
  onTrade: (p: Player, n: number, isBuy: boolean) => Promise<void>;
}) {
  const { match } = store.ctx.config;
  const st = useStore(store, (x) => x.players[player.id]);
  const held = useStore(store, (x) => x.balances[player.id] || 0n);
  const owed = useStore(store, (x) => x.claimable[player.id] || 0n);
  const [amount, setAmount] = useState(5);
  if (!st) return null;
  const pct = changePct(st);
  const cost = buyTotal(st.supply, BigInt(amount));
  const sellAll = sellPayout(st.supply, held);
  const color = match[player.team].color;
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} style={{ ["--c" as any]: color }}>
        <div className="sheet-grab" />
        <div className="sheet-head">
          <Jersey player={player} match={match} size={64} />
          <div>
            <div className="sheet-name" lang="en">{player.name}</div>
            <div className="sheet-sub">
              {player.pos} · {match[player.team].name}
            </div>
          </div>
          <div className="sheet-price">
            <Flash value={st.price}>{mon(st.price, 4)}</Flash>
            <small>MON / hisse</small>
            <span className={`pct ${pct >= 0 ? "up" : "down"}`}>
              {pct >= 0 ? "+" : ""}
              {pct.toFixed(1)}%
            </span>
          </div>
        </div>
        <div className="sheet-chart">
          <Spark points={st.history.map((h) => Number(h.price))} color={color} w={340} h={90} />
        </div>
        <div className="sheet-stats">
          <div>
            <span>Toplam hisse</span>
            <b>{st.supply.toString()}</b>
          </div>
          <div>
            <span>Sende</span>
            <b>{held.toString()}</b>
          </div>
          <div>
            <span>Bekleyen temettü</span>
            <b className="gold">{mon(owed, 4)}</b>
          </div>
        </div>
        {held > 0n && waitBlocks > 0 && (
          <div className="warm-bar">
            <div className="warm-fill" style={{ width: `${(1 - waitBlocks / store.ctx.config.snapshotDelay) * 100}%` }} />
            <span>Yeni hisselerin {Math.ceil(waitBlocks * 0.4)} sn sonra temettüye dahil olur</span>
          </div>
        )}
        <div className="amounts">
          {[1, 5, 10, 25].map((v) => (
            <button key={v} className={amount === v ? "on" : ""} onClick={() => setAmount(v)}>
              {v}
            </button>
          ))}
        </div>
        <button className="btn-primary huge" disabled={busy} onClick={() => onTrade(player, amount, true)}>
          {busy ? "Gönderiliyor…" : `${amount} hisse al · ${mon(cost, 4)} MON`}
        </button>
        {held > 0n && (
          <button className="btn-sell" disabled={busy} onClick={() => onTrade(player, Number(held), false)}>
            Hepsini sat · {mon(sellAll, 4)} MON
          </button>
        )}
      </div>
    </div>
  );
}

function Moment({ store, onBuy }: { store: Store; onBuy: (p: Player) => Promise<void> }) {
  const moment = useStore(store, (x) => x.moment)!;
  const { match } = store.ctx.config;
  const player = match.players.find((p) => p.id === moment.feed.player)!;
  const color = match[player.team].color;
  const isGoal = moment.feed.kind === "Goal";
  const ev = moment.chain;
  const [buying, setBuying] = useState(false);

  useEffect(() => {
    if (isGoal) goalFx(color);
    else cardFx();
    const t = setTimeout(() => store.dismissMoment(), isGoal ? 9000 : 4000);
    return () => clearTimeout(t);
  }, [moment.shownAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (ev?.myShare && ev.myShare > 0n) coin();
  }, [ev?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isGoal) {
    return (
      <div className={`card-banner ${moment.feed.kind === "RedCard" ? "red" : "yellow"}`} onClick={() => store.dismissMoment()}>
        <span className="card-icon" />
        <div>
          <b>
            {moment.feed.minute}' {KIND_TR[moment.feed.kind]}
          </b>
          <div>
            {player.name} · {match[player.team].name}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="takeover" style={{ ["--c" as any]: color }} onClick={() => store.dismissMoment()}>
      <div className="to-rays" />
      <div className="to-word">GOOOL!</div>
      <Jersey player={player} match={match} size={110} />
      <div className="to-name" lang="en">{player.name}</div>
      <div className="to-sub">
        {moment.feed.minute}' · {match[player.team].name}
      </div>
      <div className="to-panel">
        {!ev && <div className="pulse">Temettü zincire yazılıyor…</div>}
        {ev && ev.dividend === 0n && (
          <div className="to-late">Golden önce kimsenin {player.name} hissesi yoktu: ödül havuzu bir sonraki gole kaldı.</div>
        )}
        {ev && ev.dividend > 0n && (
          <>
            <div className="to-dist">
              Hissedarlara <b>{mon(ev.dividend, 4)} MON</b> dağıtıldı
              {moment.feed.ms !== undefined && <span className="to-ms"> ⚡ {moment.feed.ms} ms</span>}
            </div>
            {ev.myShare && ev.myShare > 0n ? (
              <div className="to-mine">
                +<CountUp value={n(ev.myShare)} digits={5} ms={1400} /> MON
                <small>senin payın</small>
              </div>
            ) : ev.myHeldNow && ev.myHeldNow > 0n ? (
              <div className="to-late">Hisseni golden hemen önce aldın: bu golün temettüsü golden en az 10 sn önce hissesi olanlara.</div>
            ) : (
              <div className="to-late">Bu golden pay almadın. Bir sonrakine hazır ol.</div>
            )}
          </>
        )}
      </div>
      <button
        className="btn-primary huge"
        disabled={buying}
        onClick={(e) => {
          e.stopPropagation();
          setBuying(true);
          void onBuy(player).finally(() => store.dismissMoment());
        }}
      >
        {buying ? "Alınıyor…" : `${player.name} · 5 hisse al`}
      </button>
    </div>
  );
}
