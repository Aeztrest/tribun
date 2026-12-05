import { useEffect, useMemo, useState } from "react";
import { api, errorText, KIND_TR, mon, short, writeTimed, type Player } from "./chain";
import { buyTotal, sellPayout, useStore, type Store } from "./store";
import { changePct } from "./ui";
import { countEvents, CountUp, EventChips, Flash, Jersey, onPitch, Pitch, Scorebug, Spark, useMatchTime } from "./components";
import { cardFx, coin, enableSound, goalFx } from "./fx";
import { Badge, Button, Card, CardHeader, Change, cx, Empty, LiveDot, Sheet, Stat, Tabs } from "./ui/kit";

type Toast = { text: string; tone: "ok" | "err"; ms?: number };
type Tab = "market" | "portfolio" | "feed";
type Filter = "all" | "home" | "away" | "mine";
type Side = "buy" | "sell";

const n = (wei: bigint) => Number(wei) / 1e18;

export function Phone({ store }: { store: Store }) {
  const { ctx } = store;
  const { match } = ctx.config;
  const s = useStore(store, (x) => x);
  const [tab, setTab] = useState<Tab>("market");
  const [open, setOpen] = useState<{ p: Player; side: Side } | null>(null);
  // The trade sheet takes a history entry, so the phone's back button closes it instead of leaving.
  const openSheet = (p: Player, side: Side) => {
    if (!history.state?.sheet) history.pushState({ sheet: true }, "");
    setOpen({ p, side });
  };
  const closeSheet = () => {
    if (history.state?.sheet) history.back();
    else setOpen(null);
  };
  useEffect(() => {
    const onPop = () => setOpen(null);
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem("tribun.onboarded") === "1");

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const totalClaimable = Object.values(s.claimable).reduce((a, b) => a + b, 0n);
  const holdingsValue = match.players.reduce((a, p) => a + sellPayout(s.players[p.id]?.supply || 0n, s.balances[p.id] || 0n), 0n);
  const holdingCount = match.players.filter((p) => (s.balances[p.id] || 0n) > 0n).length;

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
      setToast({ text: `${body.amount} MON cüzdanına yüklendi`, tone: "ok" });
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
      setToast({ text: `+${mon(totalClaimable, 4)} MON temettü toplandı`, tone: "ok", ms: r.ms });
    } catch (e) {
      setToast({ text: errorText(e), tone: "err" });
    } finally {
      setBusy(null);
    }
  }

  const lowBalance = (s.monBalance ?? 0n) < 2n * 10n ** 16n;

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-page/85 px-3 pb-3 pt-3 backdrop-blur-xl">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-[15px] font-black tracking-tight">Tribün</span>
            <Badge tone="monad">Monad Testnet</Badge>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-ink-2">
            <span className={cx("size-1.5 rounded-full", s.connected ? "bg-up" : "bg-zinc-600")} />
            {s.connected ? "Bağlı" : "Bağlanıyor"}
          </div>
        </div>
        <Scorebug match={match} server={s.server} store={store} size="sm" />
      </header>

      <main className="flex-1 space-y-3 px-3 pb-28 pt-3">
        {tab === "market" && (
          <Market
            store={store}
            busy={busy}
            lowBalance={lowBalance}
            totalClaimable={totalClaimable}
            holdingsValue={holdingsValue}
            onFund={fund}
            onClaim={claim}
            onOpen={openSheet}
          />
        )}
        {tab === "portfolio" && (
          <Portfolio store={store} busy={busy} holdingsValue={holdingsValue} totalClaimable={totalClaimable} onClaim={claim} onOpen={(p) => openSheet(p, "sell")} />
        )}
        {tab === "feed" && <Feed store={store} />}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-page/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl">
        <div className="mx-auto grid max-w-md grid-cols-3">
          {(
            [
              ["market", "Piyasa", "M3 17l5-5 4 4 8-8M15 8h5v5"],
              ["portfolio", holdingCount ? `Portföy · ${holdingCount}` : "Portföy", "M4 7h16v12H4zM8 7V5h8v2"],
              ["feed", "Akış", "M4 6h16M4 12h10M4 18h13"],
            ] as [Tab, string, string][]
          ).map(([k, label, d]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={cx("relative flex flex-col items-center gap-1 py-2.5 text-[11px] font-semibold", tab === k ? "text-zinc-50" : "text-ink-2")}
            >
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d={d} />
              </svg>
              {label}
              {k === "portfolio" && totalClaimable > 0n && <span className="absolute right-[30%] top-2 size-2 rounded-full bg-gold" />}
            </button>
          ))}
        </div>
      </nav>

      {open && <TradeSheet key={`${open.p.id}-${open.side}`} store={store} player={open.p} side={open.side} busy={busy !== null} onClose={closeSheet} onTrade={trade} />}
      {s.moment && <Moment store={store} onBuy={(p) => trade(p, 5, true)} />}
      {toast && (
        <div role={toast.tone === "err" ? "alert" : "status"} className="fixed inset-x-3 bottom-24 z-[60] mx-auto flex max-w-md animate-pop-in items-center gap-3 rounded-xl border border-line bg-surface-2/95 px-4 py-3 text-sm shadow-2xl backdrop-blur">
          <span aria-hidden className={cx("flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-black text-white", toast.tone === "ok" ? "bg-up" : "bg-down")}>
            {toast.tone === "ok" ? "✓" : "!"}
          </span>
          <span className="flex-1 font-medium">{toast.text}</span>
          {toast.ms !== undefined && <Badge tone="up">{toast.ms} ms</Badge>}
        </div>
      )}
      {!onboarded && <Onboarding store={store} busy={busy === "fund"} onStart={start} />}
    </div>
  );
}

// ---- Market tab -----------------------------------------------------------------------------

function Market({
  store,
  busy,
  lowBalance,
  totalClaimable,
  holdingsValue,
  onFund,
  onClaim,
  onOpen,
}: {
  store: Store;
  busy: string | null;
  lowBalance: boolean;
  totalClaimable: bigint;
  holdingsValue: bigint;
  onFund: () => void;
  onClaim: () => void;
  onOpen: (p: Player, side: Side) => void;
}) {
  const { match } = store.ctx.config;
  const s = useStore(store, (x) => x);
  const t = useMatchTime(store);
  const [filter, setFilter] = useState<Filter>("all");
  const [showPitch, setShowPitch] = useState(true);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  const { heat, volume, total } = useMemo(() => {
    const heat: Record<number, number> = {};
    const volume: Record<number, bigint> = {};
    let total = 0n;
    for (const tr of s.trades) {
      if (tr.isBuy && now - tr.t < 20_000) heat[tr.playerId] = (heat[tr.playerId] || 0) + tr.amount;
      volume[tr.playerId] = (volume[tr.playerId] || 0n) + tr.value;
      total += tr.value;
    }
    return { heat, volume, total };
  }, [s.trades, now]);

  const events = countEvents(s.server?.feed);
  const list = match.players
    .filter((p) => filter === "all" || (filter === "mine" ? (s.balances[p.id] || 0n) > 0n : p.team === filter))
    .map((p) => ({ p, st: s.players[p.id], live: onPitch(store.track, p.id, t) }))
    .filter((x) => x.st)
    .sort((a, b) => Number(b.live) - Number(a.live) || Number(b.st.price - a.st.price));

  return (
    <>
      <Card className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ background: `radial-gradient(120% 90% at 0% 0%, ${match.home.color}40, transparent 55%), radial-gradient(120% 90% at 100% 0%, ${match.away.color}55, transparent 55%)` }}
        />
        <div className="relative p-4 pb-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-300">{match.title}</span>
            {s.server?.status === "live" ? (
              <Badge tone="live">
                <LiveDot /> Canlı
              </Badge>
            ) : (
              <Badge>{{ pre: "Başlamadı", paused: "Durdu", ended: "Bitti", live: "" }[s.server?.status ?? "pre"]}</Badge>
            )}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {(
              [
                ["Hacim", <CountUp value={n(total)} digits={2} />, "MON"],
                ["Ödül havuzu", <CountUp value={n(s.pool ?? 0n)} digits={2} />, "MON"],
                ["İşlem", s.trades.length.toLocaleString("tr-TR"), "zincirde"],
              ] as [string, React.ReactNode, string][]
            ).map(([k, v, u], i) => (
              <div key={k} className="rounded-lg bg-black/25 px-2.5 py-2 ring-1 ring-inset ring-white/10 backdrop-blur">
                <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-300">{k}</div>
                <div className={cx("mt-0.5 whitespace-nowrap text-lg font-bold tabular-nums leading-tight", i === 1 && "text-gold")}>{v}</div>
                <div className="text-[10px] text-zinc-400">{u}</div>
              </div>
            ))}
          </div>
        </div>
        <button
          className="relative flex w-full items-center justify-between border-t border-white/10 px-4 py-2 text-xs font-semibold text-zinc-300 hover:text-white"
          onClick={() => setShowPitch((v) => !v)}
          aria-expanded={showPitch}
        >
          <span>Canlı saha</span>
          <span>{showPitch ? "Gizle ▴" : "Göster ▾"}</span>
        </button>
        {showPitch && (
          <div className="relative px-2 pb-2">
            <Pitch store={store} />
            {match.credit && <div className="mt-1.5 text-right text-[10px] text-ink-2">{match.credit}</div>}
          </div>
        )}
      </Card>

      <Card className="flex items-center gap-3 p-3">
        <div className="flex-1">
          <div className="text-xs text-ink-2">Bakiye</div>
          <div className="whitespace-nowrap text-lg font-semibold tabular-nums">
            <CountUp value={n(s.monBalance ?? 0n)} digits={3} /> <span className="text-xs text-ink-2">MON</span>
          </div>
        </div>
        <div className="flex-1">
          <div className="text-xs text-ink-2">Hisseler</div>
          <div className="text-lg font-semibold tabular-nums">
            <CountUp value={n(holdingsValue)} digits={3} />
          </div>
        </div>
        {lowBalance ? (
          <Button variant="primary" disabled={busy !== null} onClick={onFund}>
            {busy === "fund" ? "Yükleniyor…" : "0,2 MON al"}
          </Button>
        ) : totalClaimable > 0n ? (
          <Button variant="gold" disabled={busy !== null} onClick={onClaim}>
            {busy === "claim" ? "…" : `+${mon(totalClaimable, 4)} topla`}
          </Button>
        ) : (
          <div className="text-right">
            <div className="text-xs text-ink-2">Ödül havuzu</div>
            <div className="text-lg font-semibold tabular-nums text-gold">
              <CountUp value={n(s.pool ?? 0n)} digits={2} />
            </div>
          </div>
        )}
      </Card>

      <Movers store={store} onOpen={onOpen} />

      <Tabs
        value={filter}
        onChange={setFilter}
        className="px-1"
        options={[
          { value: "all", label: "Tümü" },
          { value: "home", label: match.home.name },
          { value: "away", label: match.away.name },
          { value: "mine", label: "Hisselerim" },
        ]}
      />

      <div className="space-y-2">
        {list.map(({ p, st, live }) => {
          const pct = changePct(st);
          const held = s.balances[p.id] || 0n;
          const hot = (heat[p.id] || 0) >= 4;
          return (
            <Card
              key={p.id}
              className={cx("relative overflow-hidden p-3 transition hover:border-[#3a4a60]", !live && "bg-surface/50", hot && "border-gold/50 shadow-[0_0_24px_-8px] shadow-gold/50")}
            >
              <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: match[p.team].color, opacity: live ? 1 : 0.35 }} />
              <button className="flex w-full items-center gap-3 text-left" onClick={() => onOpen(p, "buy")}>
                <span className={cx(!live && "opacity-40")}>
                  <Jersey player={p} match={match} size={40} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[15px] font-semibold" lang="en">
                      {p.name}
                    </span>
                    {hot && <Badge tone="gold">Sıcak</Badge>}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-ink-2">
                    <span className="truncate">
                      {p.pos} · {match[p.team].short}{live ? "" : " · yedek"}
                    </span>
                    <EventChips c={events[p.id]} />
                  </div>
                </div>
                <Spark
                  points={st.history.slice(-40).map((h) => Number(h.price))}
                  color={pct >= 0 ? "#3db468" : "#f26d70"}
                  w={56}
                  h={30}
                  className="hidden min-[360px]:block"
                />
                <div className="text-right">
                  <Flash value={st.price} className="block text-xl font-bold leading-tight">
                    {mon(st.price, 4)}
                  </Flash>
                  <Change pct={pct} className="text-[11px]" />
                </div>
              </button>
              <div className="mt-3 flex items-center gap-2">
                <div className="flex-1 text-[11px] text-ink-2">
                  {mon(volume[p.id] || 0n, 3)} MON hacim
                  {held > 0n && <span className="ml-1.5 font-semibold text-blue-300">· {held.toString()} hisse sende</span>}
                </div>
                <Button size="sm" variant="buySoft" className="w-20" onClick={() => onOpen(p, "buy")}>
                  Al
                </Button>
                <Button size="sm" variant="sellSoft" className="w-20" disabled={held === 0n} onClick={() => onOpen(p, "sell")}>
                  Sat
                </Button>
              </div>
            </Card>
          );
        })}
        {!list.length && <Empty title="Burada oyuncu yok">{filter === "mine" ? "Henüz hissen yok. Bir oyuncu seçip al." : null}</Empty>}
      </div>
      <HowItWorks store={store} />
    </>
  );
}

/** Biggest 3-minute movers, as a sideways strip of mini market cards. */
function Movers({ store, onOpen }: { store: Store; onOpen: (p: Player, side: Side) => void }) {
  const { match } = store.ctx.config;
  const players = useStore(store, (x) => x.players);
  const top = match.players
    .map((p) => ({ p, st: players[p.id] }))
    .filter((x) => x.st && changePct(x.st) !== 0)
    .sort((a, b) => Math.abs(changePct(b.st)) - Math.abs(changePct(a.st)))
    .slice(0, 6);
  if (!top.length) return null;
  return (
    <section aria-label="Yükselenler ve düşenler">
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="text-sm font-bold">Hareketliler</h2>
        <span className="text-[11px] text-ink-2">son 3 dk</span>
      </div>
      <div className="-mx-3 flex snap-x gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]">
        {top.map(({ p, st }) => {
          const pct = changePct(st);
          const up = pct >= 0;
          return (
            <button
              key={p.id}
              onClick={() => onOpen(p, "buy")}
              className={cx(
                "w-[136px] shrink-0 snap-start rounded-xl border bg-surface p-2.5 text-left transition hover:brightness-110",
                up ? "border-up/30 bg-gradient-to-b from-up/10 to-surface" : "border-down/30 bg-gradient-to-b from-down/10 to-surface",
              )}
            >
              <div className="flex items-center gap-1.5">
                <Jersey player={p} match={match} size={22} />
                <span className="truncate text-xs font-semibold" lang="en">
                  {p.name.split(" ").slice(-1)[0]}
                </span>
              </div>
              <Spark points={st.history.slice(-30).map((h) => Number(h.price))} color={up ? "#3db468" : "#f26d70"} w={112} h={30} className="mt-1.5" />
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-sm font-bold tabular-nums">{mon(st.price, 4)}</span>
                <Change pct={pct} className="text-[11px]" />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Short rules plus a link to the contract, so it is clear everything runs on chain. */
function HowItWorks({ store }: { store: Store }) {
  const { snapshotDelay, explorer, address, chainName } = store.ctx.config;
  const rows: [string, string][] = [
    ["Fiyat", "Her alımda yükselir, her satışta düşer (bonding curve). %3 ücret ödül havuzuna gider."],
    ["Temettü", "Ödül havuzundan: gol %5 · asist %3 · kurtarış %1. Olayı yapan oyuncunun hissedarlarına, hisseleri oranında."],
    ["10 sn kuralı", `Pay, olaydan ${snapshotDelay} blok (~${snapshotDelay * 0.4} sn) önceki bakiyeye göre. Golü görüp sonra alan kazanamaz.`],
  ];
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Nasıl çalışır" sub={`${chainName} · testnet MON, gerçek para değildir`} />
      <dl className="divide-y divide-line">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[92px_1fr] gap-3 px-4 py-2.5 text-xs">
            <dt className="font-semibold text-zinc-200">{k}</dt>
            <dd className="leading-relaxed text-ink-2">{v}</dd>
          </div>
        ))}
      </dl>
      {explorer && (
        <a
          href={`${explorer}/address/${address}`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-blue-300 hover:bg-white/[0.03]"
        >
          <span>Kontratı explorer'da gör</span>
          <span className="font-mono text-ink-2">
            {address.slice(0, 6)}…{address.slice(-4)} ↗
          </span>
        </a>
      )}
    </Card>
  );
}

// ---- Portfolio tab --------------------------------------------------------------------------

function Portfolio({
  store,
  busy,
  holdingsValue,
  totalClaimable,
  onClaim,
  onOpen,
}: {
  store: Store;
  busy: string | null;
  holdingsValue: bigint;
  totalClaimable: bigint;
  onClaim: () => void;
  onOpen: (p: Player) => void;
}) {
  const { match } = store.ctx.config;
  const s = useStore(store, (x) => x);
  const rows = match.players.filter((p) => (s.balances[p.id] || 0n) > 0n || (s.claimable[p.id] || 0n) > 0n);
  const earned = s.chainEvents.filter((e) => (e.myShare ?? 0n) > 0n);
  const earnedTotal = earned.reduce((a, e) => a + (e.myShare ?? 0n), 0n);
  const nameOf = (id: number) => match.players.find((p) => p.id === id)?.name ?? `#${id}`;

  return (
    <>
      <Card className="p-4">
        <div className="text-[11px] font-medium uppercase tracking-wider text-ink-2">Toplam değer</div>
        <div className="mt-1 text-4xl font-bold tabular-nums tracking-tight">
          <CountUp value={n(holdingsValue + (s.monBalance ?? 0n))} digits={3} /> <span className="text-lg text-ink-2">MON</span>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3">
          <Stat label="Nakit" value={mon(s.monBalance, 3)} />
          <Stat label="Hisseler" value={mon(holdingsValue, 3)} />
          <Stat label="Kazanılan" value={<span className="text-gold">{mon(earnedTotal, 4)}</span>} />
        </div>
        {totalClaimable > 0n && (
          <Button variant="gold" size="lg" block className="mt-4" disabled={busy !== null} onClick={onClaim}>
            {busy === "claim" ? "Toplanıyor…" : `Temettüyü topla · +${mon(totalClaimable, 4)} MON`}
          </Button>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Hisselerin" sub={`${rows.length} oyuncu`} />
        {!rows.length && <Empty title="Henüz hissen yok">Piyasa sekmesinden bir oyuncuya dokunup hisse al.</Empty>}
        <div className="divide-y divide-line">
          {rows.map((p) => {
            const st = s.players[p.id];
            const held = s.balances[p.id] || 0n;
            const owed = s.claimable[p.id] || 0n;
            return (
              <button key={p.id} onClick={() => onOpen(p)} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-white/[0.03]">
                <Jersey player={p} match={match} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold" lang="en">
                    {p.name}
                  </div>
                  <div className="text-[11px] text-ink-2">
                    {held.toString()} hisse · {mon(st?.price, 4)} MON
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-semibold tabular-nums">{mon(sellPayout(st?.supply || 0n, held), 4)}</div>
                  {owed > 0n && <div className="text-[11px] font-semibold text-gold">+{mon(owed, 4)} temettü</div>}
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Temettü geçmişi" sub="Pay aldığın olaylar" />
        {!earned.length && <Empty title="Henüz temettü yok">Hissesi olduğun oyuncu gol atınca burada görünür.</Empty>}
        <div className="divide-y divide-line">
          {earned.map((e) => (
            <div key={e.key} className="flex items-center justify-between px-4 py-2.5 text-sm">
              <span>
                <span className="text-ink-2">{e.minute}'</span> {KIND_TR[e.kind]} · <span lang="en">{nameOf(e.playerId)}</span>
              </span>
              <span className="font-semibold tabular-nums text-gold">+{mon(e.myShare, 5)}</span>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

// ---- Feed tab -------------------------------------------------------------------------------

const KIND_TONE: Record<string, "gold" | "down" | "neutral" | "accent"> = { Goal: "gold", RedCard: "down", YellowCard: "neutral", Save: "accent", Assist: "accent" };

function Feed({ store }: { store: Store }) {
  const { match, explorer } = store.ctx.config;
  const feed = useStore(store, (x) => x.server?.feed ?? []);
  const trades = useStore(store, (x) => x.trades);
  const nameOf = (id: number) => match.players.find((p) => p.id === id)?.name ?? `#${id}`;
  return (
    <>
      <Card className="overflow-hidden">
        <CardHeader title="Maç olayları" sub="Her olay oracle tarafından zincire yazılır" />
        {!feed.length && <Empty title="Henüz olay yok">Maç başlayınca goller, kartlar ve kurtarışlar burada akar.</Empty>}
        <ol className="divide-y divide-line">
          {feed.map((f, i) => (
            <li key={`${f.minute}-${f.kind}-${f.player}-${i}`} className="flex items-center gap-3 px-4 py-3">
              <span className="w-9 text-sm font-bold tabular-nums text-zinc-400">{f.minute}'</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Badge tone={KIND_TONE[f.kind] ?? "neutral"}>{KIND_TR[f.kind]}</Badge>
                  <span className="truncate text-sm font-semibold" lang="en">
                    {f.playerName}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-ink-2">
                  {match[f.team].name}
                  {f.dividend && Number(f.dividend) > 0 && <span className="text-gold"> · {Number(f.dividend).toFixed(4)} MON dağıtıldı</span>}
                </div>
              </div>
              <div className="text-right text-[11px]">
                {f.error ? (
                  <Badge tone="down">hata</Badge>
                ) : f.txHash ? (
                  <>
                    {f.ms !== undefined && <div className="font-semibold text-up">{f.ms} ms</div>}
                    {explorer ? (
                      <a
                        className="text-ink-2 underline decoration-zinc-700 underline-offset-2 hover:text-zinc-300"
                        href={`${explorer}/tx/${f.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        işlem
                      </a>
                    ) : (
                      <span className="text-zinc-600">{short(f.txHash)}</span>
                    )}
                  </>
                ) : (
                  <span className="text-ink-2">yazılıyor…</span>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Son işlemler" sub="Tüm cüzdanlar" />
        {!trades.length && <Empty title="Henüz işlem yok" />}
        <div className="divide-y divide-line">
          {trades.slice(0, 25).map((tr) => (
            <div key={tr.key} className={cx("flex items-center justify-between px-4 py-2 text-xs", tr.mine && "bg-accent/10")}>
              <span className="text-zinc-400">
                <span className={tr.isBuy ? "text-up" : "text-down"}>{tr.isBuy ? "Alış" : "Satış"}</span> · {tr.mine ? "sen" : tr.bot ? "bot" : short(tr.trader)}
              </span>
              <span>
                {tr.amount}× <span lang="en">{nameOf(tr.playerId)}</span>
              </span>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

// ---- Onboarding -----------------------------------------------------------------------------

function Onboarding({ store, busy, onStart }: { store: Store; busy: boolean; onStart: () => void }) {
  const { match } = store.ctx.config;
  const steps = [
    ["Oyuncu hissesi al", "Fiyatı talep belirler: herkes alırsa yükselir, satarsa düşer."],
    ["Gol olsun", "Ödül havuzunun %5'i, golden önce hissesi olanlara saniyeler içinde dağıtılır."],
    ["Topla ya da sat", "Her işlem Monad üzerinde, onay bir saniyenin altında."],
  ];
  return (
    <div className="fixed inset-0 z-[100] overflow-y-auto bg-page">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(60%_100%_at_50%_0%,#2563eb44,transparent)]" />
      <div className="relative mx-auto flex min-h-dvh max-w-md flex-col px-6 pb-8 pt-14">
        <Badge tone="monad" className="self-start">
          Monad Testnet · canlı demo
        </Badge>
        <h1 className="mt-4 text-4xl font-black leading-[1.05] tracking-tight">
          Maçı izle.
          <br />
          Oyuncuya yatırım yap.
          <br />
          <span className="text-accent">Gol olunca kazan.</span>
        </h1>
        <Card className="mt-8 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-2">{match.title}</div>
          <div className="mt-2 flex items-center justify-between text-lg font-bold">
            <span className="flex items-center gap-2">
              <span className="h-5 w-1 rounded-full" style={{ background: match.home.color }} />
              {match.home.name}
            </span>
            <span className="text-sm text-zinc-600">vs</span>
            <span className="flex items-center gap-2">
              {match.away.name}
              <span className="h-5 w-1 rounded-full" style={{ background: match.away.color }} />
            </span>
          </div>
        </Card>
        <ol className="mt-6 space-y-4">
          {steps.map(([title, body], i) => (
            <li key={title} className="flex gap-3">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white/5 text-xs font-bold ring-1 ring-white/10">{i + 1}</span>
              <div>
                <div className="text-sm font-semibold">{title}</div>
                <div className="text-sm text-zinc-400">{body}</div>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-auto pt-10">
          <Button variant="primary" size="lg" block disabled={busy} onClick={onStart}>
            {busy ? "Cüzdanın hazırlanıyor…" : "Başla · ücretsiz 0,2 MON"}
          </Button>
          <p className="mt-3 text-center text-xs text-ink-2">Cüzdan kurulumu yok. Testnet MON, gerçek para değildir.</p>
        </div>
      </div>
    </div>
  );
}

// ---- Trade sheet (order panel) -------------------------------------------------------------

const GOAL_BPS = 500n; // share of the prize pool paid to a scorer's holders (contract: dividendBps)
const RANGES = [
  { value: "5", label: "5 dk", ms: 5 * 60_000 },
  { value: "15", label: "15 dk", ms: 15 * 60_000 },
  { value: "all", label: "Tümü", ms: Infinity },
] as const;

function TradeSheet({
  store,
  player,
  side: initialSide,
  busy,
  onClose,
  onTrade,
}: {
  store: Store;
  player: Player;
  side: Side;
  busy: boolean;
  onClose: () => void;
  onTrade: (p: Player, n: number, isBuy: boolean) => Promise<void>;
}) {
  const { match, snapshotDelay } = store.ctx.config;
  const st = useStore(store, (x) => x.players[player.id]);
  const held = useStore(store, (x) => x.balances[player.id] || 0n);
  const owed = useStore(store, (x) => x.claimable[player.id] || 0n);
  const pool = useStore(store, (x) => x.pool ?? 0n);
  const cash = useStore(store, (x) => x.monBalance ?? 0n);
  const block = useStore(store, (x) => x.block);
  const lastBuy = useStore(store, (x) => x.trades.find((t) => t.mine && t.isBuy && t.playerId === player.id)?.block);
  const t = useMatchTime(store);
  const [side, setSide] = useState<Side>(initialSide);
  const [amount, setAmount] = useState(initialSide === "sell" ? Number(held) || 1 : 5);
  const [range, setRange] = useState<(typeof RANGES)[number]["value"]>("all");
  if (!st) return null;
  const pct = changePct(st);
  const color = match[player.team].color;
  const waitBlocks = lastBuy !== undefined ? lastBuy + snapshotDelay - block : 0;
  const live = onPitch(store.track, player.id, t);
  const isBuy = side === "buy";
  const qty = BigInt(Math.max(0, isBuy ? amount : Math.min(amount, Number(held))));
  const total = isBuy ? buyTotal(st.supply, qty) : sellPayout(st.supply, qty);
  const avg = qty > 0n ? total / qty : 0n;
  // If this player scores next: the dividend split over holders at the snapshot.
  const ifGoal = qty > 0n ? (((pool * GOAL_BPS) / 10_000n) * (held + qty)) / (st.supply + qty) : 0n;
  const since = Date.now() - RANGES.find((r) => r.value === range)!.ms;
  const pts = st.history.filter((h) => h.t >= since).map((h) => Number(h.price));
  const tooMuch = isBuy && total > cash;
  const add = (v: number) => setAmount((a) => Math.max(1, a + v));

  return (
    <Sheet onClose={onClose} accent={color} label={`${player.name} al / sat`}>
      <div className="flex items-center gap-3">
        <Jersey player={player} match={match} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-lg font-bold" lang="en">
            {player.name}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-ink-2">
            {player.pos} · {match[player.team].name}
            {live ? <Badge tone="up">Sahada</Badge> : <Badge>Yedek</Badge>}
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-end justify-between">
        <div>
          <Flash value={st.price} className="text-3xl font-bold">
            {mon(st.price, 4)}
          </Flash>
          <span className="ml-1 text-sm text-ink-2">MON</span>
          <div>
            <Change pct={pct} /> <span className="text-[11px] text-ink-2">son 3 dk</span>
          </div>
        </div>
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <button
              key={r.value}
              onClick={() => setRange(r.value)}
              className={cx("rounded-md px-2 py-1 text-[11px] font-semibold", range === r.value ? "bg-surface-2 text-white" : "text-ink-2 hover:text-zinc-200")}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2">
        <Spark points={pts.length ? pts : [Number(st.price)]} color={pct >= 0 ? "#3db468" : "#f26d70"} w={360} h={88} className="h-[88px] w-full" />
      </div>

      <Tabs
        value={side}
        onChange={(v) => {
          setSide(v);
          if (v === "sell") setAmount(Number(held) || 1);
        }}
        className="mt-3"
        options={[
          { value: "buy", label: "Al", tone: "up" },
          { value: "sell", label: `Sat${held > 0n ? ` · ${held} sende` : ""}`, tone: "down" },
        ]}
      />

      <div className="mt-3 flex items-center gap-2">
        <div className="flex flex-1 items-center rounded-lg border border-line bg-page">
          <button aria-label="Bir hisse azalt" className="h-11 w-11 text-xl text-ink-2 hover:text-white" onClick={() => add(-1)}>
            −
          </button>
          <div className="flex-1 text-center">
            <div className="text-xl font-bold tabular-nums">{isBuy ? amount : Number(qty)}</div>
            <div className="-mt-0.5 text-[10px] text-ink-2">hisse</div>
          </div>
          <button aria-label="Bir hisse artır" className="h-11 w-11 text-xl text-ink-2 hover:text-white" onClick={() => add(1)}>
            +
          </button>
        </div>
      </div>
      <div className="mt-2 flex gap-1.5">
        {(isBuy ? [1, 5, 10, 25] : []).map((v) => (
          <button key={v} onClick={() => add(v)} className="flex-1 rounded-md bg-surface-2 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-[#2a3749]">
            +{v}
          </button>
        ))}
        {!isBuy &&
          [0.25, 0.5, 1].map((f) => (
            <button
              key={f}
              onClick={() => setAmount(Math.max(1, Math.round(Number(held) * f)))}
              className="flex-1 rounded-md bg-surface-2 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-[#2a3749]"
            >
              {f === 1 ? "Hepsi" : `%${f * 100}`}
            </button>
          ))}
      </div>

      <dl className="mt-4 space-y-1.5 text-sm">
        <div className="flex justify-between">
          <dt className="text-ink-2">Ortalama fiyat</dt>
          <dd className="tabular-nums">{mon(avg, 4)} MON</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-ink-2">{isBuy ? "Toplam (%3 ücret dahil)" : "Alacağın"}</dt>
          <dd className="font-semibold tabular-nums">{mon(total, 4)} MON</dd>
        </div>
        {isBuy ? (
          <div className="flex justify-between">
            <dt className="text-ink-2">Bir sonraki golünde temettü</dt>
            <dd className="font-semibold tabular-nums text-up">≈ {mon(ifGoal, 4)} MON</dd>
          </div>
        ) : (
          owed > 0n && (
            <div className="flex justify-between">
              <dt className="text-ink-2">Bekleyen temettü</dt>
              <dd className="font-semibold tabular-nums text-gold">{mon(owed, 4)} MON</dd>
            </div>
          )
        )}
      </dl>

      {held > 0n && waitBlocks > 0 && (
        <div className="relative mt-3 h-8 overflow-hidden rounded-md bg-surface-2 text-center text-xs leading-8 text-zinc-300">
          <div className="absolute inset-y-0 left-0 bg-accent/30 transition-[width] duration-500" style={{ width: `${(1 - waitBlocks / snapshotDelay) * 100}%` }} />
          <span className="relative">Yeni hisselerin {Math.ceil(waitBlocks * 0.4)} sn sonra temettüye dahil olur</span>
        </div>
      )}

      <Button
        variant={isBuy ? "buy" : "sell"}
        size="lg"
        block
        className="mt-4"
        disabled={busy || qty === 0n || tooMuch}
        onClick={() => onTrade(player, Number(qty), isBuy)}
      >
        {busy ? "Gönderiliyor…" : tooMuch ? "Bakiye yetersiz" : `${isBuy ? "Al" : "Sat"} · ${qty} hisse`}
      </Button>
      <p className="mt-2 text-center text-[11px] text-ink-2">Fiyat alım-satıma göre bonding curve ile belirlenir · %3 ücret ödül havuzuna gider</p>
    </Sheet>
  );
}

// ---- Goal / card moment ---------------------------------------------------------------------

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
    const red = moment.feed.kind === "RedCard";
    return (
      <div
        className="fixed inset-x-3 top-3 z-[70] mx-auto flex max-w-md animate-pop-in items-center gap-3 rounded-2xl border border-line bg-surface-2/95 p-3 shadow-2xl backdrop-blur"
        onClick={() => store.dismissMoment()}
      >
        <span className={cx("h-8 w-6 -rotate-6 rounded", red ? "bg-red-600" : "bg-yellow-400")} />
        <div className="text-sm">
          <div className="font-semibold">
            {moment.feed.minute}' {KIND_TR[moment.feed.kind]}
          </div>
          <div className="text-zinc-400" lang="en">
            {player.name} · {match[player.team].name}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/80 backdrop-blur-md animate-fade-in sm:items-center" onClick={() => store.dismissMoment()}>
      <div className="w-full max-w-md overflow-hidden rounded-t-3xl border border-line bg-surface-2 shadow-2xl animate-sheet-up sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="relative px-6 pb-6 pt-8 text-center" style={{ background: `linear-gradient(180deg, ${color}66, transparent)` }}>
          <div className="font-display text-7xl leading-none tracking-wide animate-slam">GOL</div>
          <div className="mt-4 flex items-center justify-center gap-3">
            <Jersey player={player} match={match} size={56} />
            <div className="text-left">
              <div className="text-2xl font-bold" lang="en">
                {player.name}
              </div>
              <div className="text-sm text-zinc-300">
                {moment.feed.minute}' · {match[player.team].name}
              </div>
            </div>
          </div>
        </div>
        <div className="space-y-3 px-6 pb-6">
          <div className="rounded-2xl bg-black/30 p-4 ring-1 ring-inset ring-white/5">
            {!ev && <div className="animate-pulse text-center text-sm text-zinc-400">Temettü zincire yazılıyor…</div>}
            {ev && ev.dividend === 0n && (
              <div className="text-center text-sm text-zinc-300">
                Golden önce kimsenin <span lang="en">{player.name}</span> hissesi yoktu. Havuz bir sonraki gole kaldı.
              </div>
            )}
            {ev && ev.dividend > 0n && (
              <>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-zinc-400">Hissedarlara dağıtılan</span>
                  <span className="font-semibold tabular-nums">{mon(ev.dividend, 4)} MON</span>
                </div>
                {moment.feed.ms !== undefined && (
                  <div className="mt-1 flex items-center justify-between text-sm">
                    <span className="text-zinc-400">Zincirde onay</span>
                    <span className="font-semibold text-up">{moment.feed.ms} ms</span>
                  </div>
                )}
                <div className="mt-3 border-t border-line pt-3 text-center">
                  {ev.myShare && ev.myShare > 0n ? (
                    <>
                      <div className="text-xs uppercase tracking-wider text-ink-2">Senin payın</div>
                      <div className="text-4xl font-bold tabular-nums text-gold">
                        +<CountUp value={n(ev.myShare)} digits={5} ms={1400} />
                      </div>
                    </>
                  ) : ev.myHeldNow && ev.myHeldNow > 0n ? (
                    <div className="text-sm text-rose-300">Hisseni golden hemen önce aldın: temettü golden en az 10 sn önce hissesi olanlara gider.</div>
                  ) : (
                    <div className="text-sm text-zinc-400">Bu golden pay almadın. Bir sonrakine hazır ol.</div>
                  )}
                </div>
              </>
            )}
          </div>
          <Button
            variant="primary"
            size="lg"
            block
            disabled={buying}
            onClick={() => {
              setBuying(true);
              void onBuy(player).finally(() => store.dismissMoment());
            }}
          >
            {buying ? "Alınıyor…" : `${player.name} · 5 hisse al`}
          </Button>
          <Button variant="ghost" block onClick={() => store.dismissMoment()}>
            Kapat
          </Button>
        </div>
      </div>
    </div>
  );
}
