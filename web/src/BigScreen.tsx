import { useEffect, useMemo, useRef, useState } from "react";
import { KIND_TR, mon, short } from "./chain";
import { useStore, type ChainEvent, type Store } from "./store";
import { changePct } from "./ui";
import { countEvents, CountUp, EventChips, Flash, Jersey, Pitch, Qr, Scorebug, Spark } from "./components";
import { cardFx, enableSound, goalFx, isSoundOn } from "./fx";
import { Badge, Button, Card, CardHeader, Change, cx, LiveDot } from "./ui/kit";

const WINDOW = 60;
const ROW = 52;
const n = (wei: bigint) => Number(wei) / 1e18;

export function BigScreen({ store }: { store: Store }) {
  const s = useStore(store, (x) => x);
  const { match } = store.ctx.config;
  const [now, setNow] = useState(Date.now());
  const [sound, setSound] = useState(isSoundOn());
  // As many market rows as fit the screen (projectors differ), between 5 and 10.
  const boardRef = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(10);
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRows(Math.max(5, Math.min(10, Math.floor(el.clientHeight / ROW)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const buckets = Array.from({ length: WINDOW }, () => ({ bot: 0, human: 0 }));
  for (const t of s.trades) {
    const age = Math.floor((now - t.t) / 1000);
    if (age >= 0 && age < WINDOW) buckets[WINDOW - 1 - age][t.bot ? "bot" : "human"]++;
  }
  const tps = buckets.slice(-5).reduce((a, b) => a + b.bot + b.human, 0) / 5;
  const peak = Math.max(4, ...buckets.map((b) => b.bot + b.human));
  const humans = new Set(s.trades.filter((t) => !t.bot).map((t) => t.trader.toLowerCase())).size;
  const events = countEvents(s.server?.feed);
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
        .slice(0, rows),
    [s.players, match.players, rows],
  );
  const rankOf = new Map(board.map((b, i) => [b.p.id, i]));
  // Share of total market value (supply × price) per player, for the bar under each name.
  const capOf = (id: number) => Number(s.players[id]?.supply ?? 0n) * Number(s.players[id]?.price ?? 0n);
  const totalCap = match.players.reduce((a, p) => a + capOf(p.id), 0) || 1;
  const nameOf = (id: number) => match.players.find((p) => p.id === id)?.name || `#${id}`;

  const lastGoal = s.chainEvents.find((e) => e.kind === "Goal");
  const showGoal = lastGoal && now - lastGoal.t < 14_000;
  const lastCard = s.chainEvents.find((e) => e.kind === "RedCard" || e.kind === "YellowCard");
  useEffect(() => {
    if (lastGoal && Date.now() - lastGoal.t < 3000) goalFx(match[match.players.find((p) => p.id === lastGoal.playerId)!.team].color);
  }, [lastGoal?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (lastCard && Date.now() - lastCard.t < 3000) cardFx();
  }, [lastCard?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const joinUrl = `${location.origin}/`;
  const ticker = s.trades.slice(0, 16);

  return (
    <div className="relative flex h-dvh flex-col gap-4 overflow-hidden p-5 pb-0">
      {/* Header */}
      <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-6">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-lg bg-accent text-lg font-black text-white">T</div>
          <div>
            <div className="text-2xl font-black tracking-tight">Tribün</div>
            <div className="hidden whitespace-nowrap text-xs font-medium text-ink-2 2xl:block">Canlı maç borsası · Monad</div>
          </div>
        </div>
        <div className="w-[380px] 2xl:w-[520px]">
          <Scorebug match={match} server={s.server} store={store} size="lg" />
        </div>
        <div className="flex items-center justify-end gap-2">
          {(
            [
              ["İşlem / sn", tps.toFixed(1), "text-up"],
              ["Oracle onayı", medianMs !== null ? `${medianMs} ms` : "–", "", "hidden xl:block"],
              ["Katılımcı", String(humans), "", "hidden xl:block"],
              ["Ödül havuzu", <><CountUp value={n(s.pool ?? 0n)} digits={2} /> MON</>, "text-gold"],
            ] as [string, React.ReactNode, string, string?][]
          ).map(([k, v, c, show]) => (
            <div key={k} className={cx(show, "min-w-[92px] rounded-xl border border-line bg-surface px-3 py-2 2xl:min-w-[116px] 2xl:px-3.5")}>
              <div className="whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-ink-2">{k}</div>
              <div className={cx("whitespace-nowrap text-xl font-bold tabular-nums", c)}>{v}</div>
            </div>
          ))}
          {!sound && (
            <Button
              size="sm"
              variant="secondary"
              className="h-[58px] whitespace-nowrap"
              onClick={() => {
                enableSound();
                setSound(true);
              }}
            >
              Sesi aç
            </Button>
          )}
        </div>
      </header>

      {/* Main */}
      <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.5fr)_minmax(440px,1fr)] gap-4">
        <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-4">
          <Card className="flex min-h-0 items-center justify-center p-3">
            <div className="aspect-[113/76] h-full max-h-full max-w-full">
              <Pitch store={store} />
            </div>
          </Card>
          <div className="grid grid-cols-2 gap-4">
            <Card className="overflow-hidden">
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    Maç olayları {s.server?.status === "live" && <LiveDot />}
                  </span>
                }
                sub="Oracle her olayı zincire yazar"
              />
              <ol className="divide-y divide-line">
                {(s.server?.feed ?? []).slice(0, 4).map((f, i) => (
                  <li key={`${f.minute}-${f.kind}-${f.player}-${i}`} className="flex items-center gap-3 px-4 py-2 text-sm">
                    <span className="w-9 font-bold tabular-nums text-ink-2">{f.minute}'</span>
                    <Badge tone={f.kind === "Goal" ? "gold" : f.kind === "RedCard" ? "down" : f.kind === "Save" || f.kind === "Assist" ? "accent" : "neutral"}>
                      {KIND_TR[f.kind]}
                    </Badge>
                    <span className="flex-1 truncate font-medium" lang="en">
                      {f.playerName}
                    </span>
                    {f.ms !== undefined && <span className="text-xs font-semibold text-up">{f.ms} ms</span>}
                  </li>
                ))}
                {!s.server?.feed.length && <li className="px-4 py-6 text-center text-sm text-ink-2">Maç başlayınca olaylar burada akar</li>}
              </ol>
            </Card>
            <Card className="flex flex-col overflow-hidden">
              <CardHeader
                title="İşlem hacmi"
                sub={`Saniye başına işlem · son 60 sn · toplam ${s.trades.length.toLocaleString("tr-TR")} işlem`}
                right={
                  <div className="flex gap-3 whitespace-nowrap text-[11px] text-zinc-400">
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-sm bg-up" />
                      kullanıcı · {humans}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-sm bg-accent/50" />
                      bot
                    </span>
                  </div>
                }
              />
              <svg viewBox="0 0 600 120" preserveAspectRatio="none" className="h-full min-h-[110px] w-full flex-1 px-3 py-2">
                {buckets.map((b, i) => {
                  const hb = (b.bot / peak) * 110;
                  const hh = (b.human / peak) * 110;
                  return (
                    <g key={i}>
                      <rect x={i * 10 + 1} y={120 - hb} width="8" height={hb} fill="#2563eb80" rx="1.5" />
                      <rect x={i * 10 + 1} y={120 - hb - hh} width="8" height={hh} fill="#3db468" rx="1.5" />
                    </g>
                  );
                })}
                {goals.map((g) => {
                  const x = 600 - ((now - g.t) / 1000) * 10;
                  return <line key={g.key} x1={x} x2={x} y1="0" y2="120" stroke="#fbbf24" strokeWidth="2" strokeDasharray="4 4" />;
                })}
              </svg>
            </Card>
          </div>
        </div>

        <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-4">
          <Card className="flex min-h-0 flex-col overflow-hidden">
            <CardHeader title="Borsa" sub={`En değerli ${rows} oyuncu · fiyat hisse başına MON`} right={<Badge tone="up">3 dk değişim</Badge>} />
            <div ref={boardRef} className="relative mx-3 my-3 min-h-0 flex-1">
              {match.players.map((p) => {
                const r = rankOf.get(p.id);
                const st = s.players[p.id];
                if (r === undefined || !st) return null;
                const pct = changePct(st);
                return (
                  <div
                    key={p.id}
                    className="absolute inset-x-0 grid h-[46px] grid-cols-[24px_32px_1fr_84px_68px] 2xl:grid-cols-[24px_32px_1fr_64px_84px_68px] items-center gap-3 rounded-xl px-3 transition-transform duration-700 ease-[cubic-bezier(.3,1.2,.4,1)] odd:bg-white/[0.025]"
                    style={{ transform: `translateY(${r * ROW}px)` }}
                  >
                    <span className="text-center text-sm font-bold tabular-nums text-ink-2">{r + 1}</span>
                    <Jersey player={p} match={match} size={30} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[15px] font-semibold" lang="en">
                          {p.name}
                        </span>
                        <EventChips c={events[p.id]} />
                      </span>
                      <span className="mt-1 flex items-center gap-2">
                        <span className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-surface-2 2xl:w-24">
                          <span className="block h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.min(100, (capOf(p.id) / totalCap) * 400)}%` }} />
                        </span>
                        <span className="truncate whitespace-nowrap text-[11px] text-ink-2">
                          {((capOf(p.id) / totalCap) * 100).toFixed(1)}% pay · {st.supply.toString()} hisse
                        </span>
                      </span>
                    </span>
                    <Spark points={st.history.map((h) => Number(h.price))} color={pct >= 0 ? "#3db468" : "#f26d70"} w={64} h={24} fill={false} className="hidden 2xl:block" />
                    <Flash value={st.price} className="text-right text-lg font-bold">
                      {mon(st.price, 4)}
                    </Flash>
                    <Change pct={pct} className="text-right" />
                  </div>
                );
              })}
            </div>
          </Card>
          <Card className="grid grid-cols-[auto_1fr] gap-5 p-4">
            <div className="flex flex-col items-center gap-2">
              <Qr url={joinUrl} size={124} />
              <div className="text-center text-xs text-ink-2">Ücretsiz 0,2 MON</div>
            </div>
            <div className="min-w-0">
              <div className="text-xl font-bold tracking-tight">Telefonundan katıl</div>
              <div className="truncate text-base font-semibold text-blue-300">{joinUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}</div>
              <ol className="mt-3 space-y-1.5 text-sm">
                {[
                  ["Oyuncu hissesi al", "fiyat talep arttıkça yükselir"],
                  ["Gol olsun", "havuzun %5'i hissedarlara, saniyeler içinde"],
                  ["Geç kalan kazanamaz", `golden ${store.ctx.config.snapshotDelay * 0.4} sn önceki hisse sayılır`],
                ].map(([a, b], i) => (
                  <li key={a} className="flex gap-2.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-white">{i + 1}</span>
                    <span className="min-w-0 truncate">
                      <b className="font-semibold">{a}</b> <span className="hidden text-ink-2 2xl:inline">· {b}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <div className="mt-3 flex items-end justify-between gap-3 text-xs">
                <span>
                  <span className="whitespace-nowrap text-ink-2">Dağıtılan temettü </span>
                  <span className="font-semibold text-gold">{mon(paid, 3)} MON</span>
                </span>
                {match.credit && <span className="text-right text-ink-2">{match.credit}</span>}
              </div>
            </div>
          </Card>
        </div>
      </main>

      {/* Ticker */}
      <footer className="-mx-5 flex h-11 items-center overflow-hidden border-t border-line bg-black">
        <span className="z-10 flex h-full shrink-0 items-center gap-2 bg-accent px-4 text-xs font-bold uppercase tracking-wider text-white">
          <LiveDot /> Canlı işlemler
        </span>
        <div className="relative flex-1 overflow-hidden">
          <div className="flex w-max animate-ticker gap-8 pl-6">
            {[...ticker, ...ticker].map((t, i) => (
              <span key={`${t.key}-${i}`} className={cx("whitespace-nowrap text-sm", t.mine ? "text-gold" : "text-zinc-400")}>
                <span className={t.isBuy ? "text-up" : "text-down"}>{t.isBuy ? "▲" : "▼"}</span> {t.bot ? "bot" : short(t.trader)} {t.isBuy ? "aldı" : "sattı"}{" "}
                <b className="text-zinc-100">{t.amount}×</b> <span lang="en">{nameOf(t.playerId)}</span>
              </span>
            ))}
            {!ticker.length && <span className="text-sm text-ink-2">Maç başlayınca işlemler burada akar</span>}
          </div>
        </div>
      </footer>

      {showGoal && lastGoal && <TvGoal store={store} ev={lastGoal} now={now} />}
    </div>
  );
}

function TvGoal({ store, ev, now }: { store: Store; ev: ChainEvent; now: number }) {
  const { match, snapshotDelay } = store.ctx.config;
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
    <div className="absolute inset-0 z-30 flex items-center bg-page/90 p-12 backdrop-blur-xl animate-fade-in">
      <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(60% 80% at 20% 40%, ${color}55, transparent)` }} />
      <div className="relative grid w-full grid-cols-[1fr_1.15fr] items-center gap-12">
        <div>
          <Badge tone="gold" className="text-sm">
            {ev.minute}' · {match[player.team].name}
          </Badge>
          <div className="mt-4 font-display text-[200px] leading-[0.8] tracking-wide animate-slam">GOL</div>
          <div className="mt-6 flex items-center gap-5">
            <Jersey player={player} match={match} size={96} />
            <div className="text-6xl font-black tracking-tight" lang="en">
              {player.name}
            </div>
          </div>
          <div className="mt-8 flex items-end gap-6">
            <div>
              <div className="text-sm font-semibold uppercase tracking-wider text-zinc-400">Hissedarlara dağıtılan</div>
              <div className="text-6xl font-bold tabular-nums text-gold">
                <CountUp value={n(ev.dividend)} digits={4} ms={1200} /> <span className="text-3xl text-gold/70">MON</span>
              </div>
            </div>
            {item?.ms !== undefined && (
              <div className="mb-2 rounded-xl bg-up/10 px-4 py-2 ring-1 ring-inset ring-up/25">
                <div className="text-xs text-up/80">zincirde</div>
                <div className="text-2xl font-bold text-up">{item.ms} ms</div>
              </div>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Card className="overflow-hidden bg-surface/90">
            <CardHeader title="Kazananlar" sub={`Golden ${snapshotDelay} blok önce hissesi olanlar · ${earners.length}`} />
            <div className="space-y-1.5 p-3">
              {earners.slice(0, 8).map((e, i) => (
                <div
                  key={e.address}
                  className={cx("flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2 font-mono text-[15px] animate-row-in", e.mine && "ring-1 ring-gold")}
                  style={{ animationDelay: `${i * 90}ms` }}
                >
                  <span className="text-zinc-300">
                    {e.bot ? "bot " : ""}
                    {short(e.address)}
                  </span>
                  <span className="font-semibold text-gold">+{mon(e.share, 4)}</span>
                </div>
              ))}
              {!earners.length && (
                <div className="px-2 py-6 text-center text-sm text-ink-2">
                  {ev.dividend === 0n ? "Golden önce kimsede hisse yoktu: havuz bir sonraki gole kaldı" : "hesaplanıyor…"}
                </div>
              )}
            </div>
          </Card>
          <Card className="overflow-hidden bg-surface/90">
            <CardHeader title="Golden sonra alanlar" sub="Bu golden pay: 0 MON" />
            <div className="space-y-1.5 p-3">
              {lateWallets.slice(0, 8).map((t, i) => (
                <div key={t.key} className="flex items-center justify-between rounded-lg bg-down/[0.07] px-3 py-2 font-mono text-[15px] animate-row-in" style={{ animationDelay: `${i * 90}ms` }}>
                  <span className="text-zinc-300">
                    {t.bot ? "bot " : ""}
                    {short(t.trader)}
                  </span>
                  <span className="font-semibold text-down">0</span>
                </div>
              ))}
              {!lateWallets.length && <div className="px-2 py-6 text-center text-sm text-ink-2">{age < 4000 ? "geç kalanlar geliyor…" : "kimse geç kalmadı"}</div>}
            </div>
            <div className="border-t border-line px-4 py-3 text-xs leading-relaxed text-zinc-400">
              Golü ekranda görüp hemen alan kazanamaz: temettü {snapshotDelay} blok (~{snapshotDelay * 0.4} sn) önceki bakiyeye göre dağıtılır.
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
