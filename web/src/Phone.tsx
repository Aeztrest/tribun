import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorText, mon, short } from "./chain";
import { useStore, type Market, type Store } from "./store";
import { Pitch, Scorebug } from "./components";
import { AnalystStatus, Leaderboard, MarketCard, StakePicker, STAKES, signed, useStandings } from "./live";
import { chime, coin, enableSound, isSoundOn, pop, thud } from "./fx";
import { Badge, Button, Card, cx, Empty, Tabs } from "./ui/kit";

type Toast = { text: string; tone: "ok" | "err"; ms?: number };
type Tab = "live" | "results" | "board";

export function Phone({ store }: { store: Store }) {
  const { match, explorer } = store.ctx.config;
  const server = useStore(store, (s) => s.server);
  const balance = useStore(store, (s) => s.monBalance);
  const [stake, setStake] = useState(() => STAKES[Number(localStorage.getItem("tribun.stake") ?? 1)] ?? STAKES[1]);
  const [tab, setTab] = useState<Tab>("live");
  const [toast, setToast] = useState<Toast | null>(null);
  const [funding, setFunding] = useState(false);
  const [onboarded, setOnboarded] = useState(() => localStorage.getItem("tribun.live.onboarded") === "1");
  const [showPitch, setShowPitch] = useState(true);
  const standings = useStandings(store);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const markets = server?.markets ?? [];
  const live = markets.filter((m) => m.phase === "open" || m.phase === "locked").reverse();
  const done = markets.filter((m) => m.phase === "resolved" || m.phase === "void").reverse();

  useMarketSounds(store, markets, setToast);

  async function fund() {
    setFunding(true);
    try {
      const res = await fetch(api("/fund"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: store.ctx.account.address }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      await store.refreshWallet();
      setToast({ text: `${body.amount} MON cüzdanına yüklendi`, tone: "ok" });
    } catch (e) {
      setToast({ text: errorText(e), tone: "err" });
    } finally {
      setFunding(false);
    }
  }

  async function start() {
    enableSound();
    localStorage.setItem("tribun.live.onboarded", "1");
    setOnboarded(true);
    if ((balance ?? 0n) < STAKES[1]) await fund();
  }

  async function bet(m: Market, yes: boolean) {
    if ((balance ?? 0n) < stake) return setToast({ text: "Bakiye yetersiz. Cüzdanı doldur.", tone: "err" });
    pop();
    navigator.vibrate?.(15);
    try {
      const r = await store.bet(m, yes, stake);
      setToast({ text: `${mon(stake, 2)} MON · ${yes ? "Evet" : "Hayır"}`, tone: "ok", ms: r.ms });
    } catch (e) {
      setToast({ text: errorText(e), tone: "err" });
    }
  }

  const pickStake = (v: bigint) => {
    setStake(v);
    localStorage.setItem("tribun.stake", String(STAKES.indexOf(v)));
  };
  const low = balance !== undefined && balance < STAKES[0];

  return (
    <div className="mx-auto min-h-dvh max-w-md pb-28">
      <header className="sticky top-0 z-30 border-b border-line bg-page/90 px-3 pb-2 pt-[calc(8px+env(safe-area-inset-top))] backdrop-blur">
        <div className="flex items-center gap-2">
          <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-sm font-black text-white">T</div>
          <div className="leading-tight">
            <div className="text-sm font-bold">Tribün Live</div>
            <div className="text-[10px] text-ink-2">Anlık futbol tahminleri · Monad</div>
          </div>
          <Badge className="ml-1" tone="monad">
            replay demo
          </Badge>
          <button
            onClick={() => (low ? void fund() : void store.refreshWallet())}
            className="ml-auto rounded-lg bg-surface px-2.5 py-1 text-right ring-1 ring-inset ring-line"
            aria-label="Bakiye"
          >
            <div className="text-[10px] text-ink-2">{low ? (funding ? "Yükleniyor…" : "Doldur") : "Bakiye"}</div>
            <div className="text-sm font-semibold tabular-nums">{mon(balance, 3)}</div>
          </button>
        </div>
        <div className="mt-2">
          <Scorebug match={match} server={server} store={store} size="sm" />
        </div>
      </header>

      <main className="space-y-3 px-3 pt-3">
        <Card className="overflow-hidden">
          <button className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold text-ink-2" onClick={() => setShowPitch((v) => !v)} aria-expanded={showPitch}>
            <span>Canlı saha</span>
            <span>{showPitch ? "Gizle ▴" : "Göster ▾"}</span>
          </button>
          {showPitch && (
            <div className="px-2 pb-2">
              <Pitch store={store} />
            </div>
          )}
        </Card>

        <div className="flex items-center justify-between gap-2">
          <AnalystStatus store={store} className="min-w-0" />
          <StakePicker value={stake} onChange={pickStake} />
        </div>

        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: "live", label: `Canlı${live.length ? ` · ${live.length}` : ""}` },
            { value: "results", label: "Sonuçlar" },
            { value: "board", label: "Sıralama" },
          ]}
        />

        {tab === "live" && (
          <div className="space-y-3">
            {live.length ? (
              live.map((m) => <MarketCard key={m.chainId} store={store} m={m} stake={stake} onBet={bet} />)
            ) : (
              <WaitingCard store={store} />
            )}
          </div>
        )}
        {tab === "results" && (
          <div className="space-y-2.5">
            <MySummary rows={standings} />
            {done.length ? done.map((m) => <MarketCard key={m.chainId} store={store} m={m} />) : <Empty title="Henüz sonuçlanan tahmin yok" />}
          </div>
        )}
        {tab === "board" && (
          <Card className="px-4 py-2">
            <Leaderboard store={store} rows={standings} limit={20} />
          </Card>
        )}

        <HowItWorks />
        <div className="pb-4 text-center text-[10px] leading-relaxed text-ink-2">
          Testnet MON, gerçek para değildir. Maç, StatsBomb açık verisinden canlıymış gibi oynatılır; analistin tespitleri bu veriden üretilir.
          <br />
          Cüzdan: {short(store.ctx.account.address)}
          {explorer && (
            <>
              {" · "}
              <a className="underline" href={`${explorer}/address/${store.ctx.account.address}`} target="_blank" rel="noreferrer">
                gezginde gör
              </a>
            </>
          )}
        </div>
      </main>

      {toast && (
        <div
          role={toast.tone === "err" ? "alert" : "status"}
          className="fixed inset-x-3 bottom-6 z-[60] mx-auto flex max-w-md animate-pop-in items-center gap-3 rounded-xl border border-line bg-surface-2/95 px-4 py-3 text-sm shadow-2xl backdrop-blur"
        >
          <span aria-hidden className={cx("flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-black text-white", toast.tone === "ok" ? "bg-up" : "bg-down")}>
            {toast.tone === "ok" ? "✓" : "!"}
          </span>
          <span className="flex-1 font-medium">{toast.text}</span>
          {toast.ms !== undefined && <Badge tone="monad">{toast.ms} ms</Badge>}
        </div>
      )}
      {!onboarded && <Onboarding busy={funding} onStart={start} />}
    </div>
  );
}

/** Sounds and toasts for what happens to markets: a new one opens, mine resolves. */
function useMarketSounds(store: Store, markets: Market[], toast: (t: Toast) => void) {
  const seen = useRef<Map<string, Market["phase"]>>(new Map());
  const first = useRef(true);
  useEffect(() => {
    for (const m of markets) {
      const before = seen.current.get(m.chainId);
      seen.current.set(m.chainId, m.phase);
      if (first.current || before === m.phase) continue;
      if (m.phase === "open" && !before && isSoundOn()) {
        chime();
        navigator.vibrate?.([20, 40, 20]);
      }
      if (m.phase === "resolved" && before) {
        const s = store.state.stakes[m.chainId]?.[store.me];
        if (!s) continue;
        const pool = store.state.pools[m.chainId];
        const stake = m.outcome ? s.yes : s.no;
        const lost = s.yes + s.no;
        if (stake > 0n && pool) {
          const total = pool.yes + pool.no;
          const back = (stake * (total - (total * 200n) / 10_000n)) / (m.outcome ? pool.yes : pool.no);
          coin();
          toast({ text: `Bildin! ${signed(back - lost)} MON`, tone: "ok" });
        } else {
          thud();
          toast({ text: `Bu sefer olmadı (−${mon(lost, 3)} MON)`, tone: "err" });
        }
      }
    }
    first.current = false;
  }, [markets, store, toast]);
}

function WaitingCard({ store }: { store: Store }) {
  const st = useStore(store, (s) => s.server);
  const text =
    !st || st.status === "pre"
      ? "Maç başlayınca analist tehlikeli anları yakalayıp burada birkaç saniyelik tahminler açacak."
      : st.status === "ended"
        ? "Maç bitti. Sonuçlar ve sıralama yan sekmelerde."
        : "Analist maçı izliyor. Atak ceza sahasına girdiği, korner ya da penaltı çıktığı an burada bir tahmin açılır.";
  return (
    <Card className="flex items-center gap-3 p-4">
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-monad/15">
        <span className="absolute inset-0 rounded-full border border-monad/40 animate-ring" />
        <span className="text-xs font-black text-violet-200">AI</span>
      </span>
      <div className="text-sm text-zinc-300">{text}</div>
    </Card>
  );
}

function MySummary({ rows }: { rows: ReturnType<typeof useStandings> }) {
  const me = rows.find((r) => r.mine);
  const rank = rows.findIndex((r) => r.mine) + 1;
  if (!me) return null;
  return (
    <Card className="grid grid-cols-3 gap-2 p-3 text-center">
      <div>
        <div className="text-[11px] text-ink-2">Kâr / zarar</div>
        <div className={cx("text-lg font-bold tabular-nums", me.pnl >= 0n ? "text-up" : "text-down")}>{signed(me.pnl)}</div>
      </div>
      <div>
        <div className="text-[11px] text-ink-2">Bilinen</div>
        <div className="text-lg font-bold tabular-nums">
          {me.wins}/{me.bets}
        </div>
      </div>
      <div>
        <div className="text-[11px] text-ink-2">Sıra</div>
        <div className="text-lg font-bold tabular-nums">
          {rank}/{rows.length}
        </div>
      </div>
    </Card>
  );
}

function HowItWorks() {
  const steps = useMemo(
    () => [
      ["Analist fırsatı yakalar", "Atak ceza sahasına girer, korner ya da penaltı çıkar: birkaç saniyelik bir Evet/Hayır tahmini açılır."],
      ["Sen tek dokunuşla oynarsın", "Fiyat kalabalığın düşüncesidir: Evet 30¢ ise herkes %30 ihtimal veriyor demektir."],
      ["Sonuç maçtan gelir", "Tahmin, an gelmeden zincirde kilitlenir. Doğru bilenler havuzu paylaşır; kazanç cüzdanına kendiliğinden düşer."],
    ],
    [],
  );
  return (
    <Card className="p-4">
      <div className="mb-3 text-sm font-semibold">Nasıl çalışır?</div>
      <ol className="space-y-3">
        {steps.map(([t, d], i) => (
          <li key={t} className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-bold text-blue-300">{i + 1}</span>
            <div>
              <div className="text-sm font-semibold">{t}</div>
              <div className="text-xs text-ink-2">{d}</div>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Onboarding({ busy, onStart }: { busy: boolean; onStart: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm animate-fade-in" role="dialog" aria-modal="true" aria-label="Hoş geldin">
      <div className="w-full max-w-md rounded-t-2xl border-t border-line bg-surface px-5 pb-[calc(24px+env(safe-area-inset-bottom))] pt-5 animate-sheet-up">
        <div className="flex items-center gap-2">
          <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-base font-black text-white">T</div>
          <div className="text-lg font-bold">Tribün Live</div>
        </div>
        <p className="mt-3 text-sm text-zinc-300">
          Maç canlı akıyor. Yapay zekâ analist tehlikeli bir an gördüğünde birkaç saniyelik bir tahmin açar: <b>"Bu atak şutla bitecek mi?"</b>
        </p>
        <ul className="mt-3 space-y-1.5 text-sm text-ink-2">
          <li>• Evet ya da Hayır'a dokun, işlem Monad'da anında onaylanır.</li>
          <li>• Doğru bilenler havuzu paylaşır, kazanç kendiliğinden gelir.</li>
          <li>• Testnet MON ile oynanır; cüzdanına 0,2 MON yüklüyoruz.</li>
        </ul>
        <Button variant="primary" size="lg" block className="mt-5" disabled={busy} onClick={onStart}>
          {busy ? "Cüzdan dolduruluyor…" : "Başla"}
        </Button>
      </div>
    </div>
  );
}
