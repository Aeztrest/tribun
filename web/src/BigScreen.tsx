import { useEffect, useRef, useState } from "react";
import { useStore, yesCents, type Market, type Store } from "./store";
import { Qr, Scorebug } from "./components";
import {
  AiLog,
  Countdown,
  getSyncText,
  KIND,
  Leaderboard,
  localVideoName,
  setLocalVideo,
  setSyncText,
  useStandings,
  useTick,
  VideoStage,
} from "./live";
import { mon, short } from "./chain";
import { chime, coin, enableSound, goalFx, isSoundOn } from "./fx";
import { Badge, Button, Card, CardHeader, cx } from "./ui/kit";

// Projector view: the match (video or live pitch) with the market that is open right now laid
// over it, the AI analyst's log, the open markets and the leaderboard. Phones join by QR.

export function BigScreen({ store }: { store: Store }) {
  const { match } = store.ctx.config;
  const server = useStore(store, (s) => s.server);
  const [sound, setSound] = useState(isSoundOn());
  const [videoPanel, setVideoPanel] = useState(false);
  const rows = useStandings(store);
  const joinUrl = import.meta.env.VITE_PUBLIC_URL || `${location.origin}/`;
  const markets = server?.markets ?? [];
  const open = markets.filter((m) => m.phase === "open").reverse();
  const active = markets.filter((m) => m.phase === "open" || m.phase === "locked").reverse();
  const result = useLatestResult(markets);

  useBigSounds(store, markets);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key.toLowerCase() === "v" && !(e.target instanceof HTMLInputElement) && setVideoPanel((v) => !v);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-dvh flex-col gap-3 overflow-hidden p-4 2xl:gap-4 2xl:p-6">
      <header className="flex items-center gap-4">
        <div className="flex size-10 items-center justify-center rounded-xl bg-accent text-lg font-black text-white">T</div>
        <div>
          <div className="text-xl font-bold leading-tight">Tribün Live</div>
          <div className="hidden text-xs text-ink-2 2xl:block">Yapay zekâ anı yakalar, tribün saniyeler içinde tahmin eder · Monad</div>
        </div>
        <Badge tone="monad" className="whitespace-nowrap">replay demo</Badge>
        <div className="mx-auto w-[min(520px,40vw)]">
          <Scorebug match={match} server={server} store={store} />
        </div>
        {!sound && (
          <Button
            variant="secondary"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => {
              enableSound();
              setSound(true);
            }}
          >
            Sesi aç
          </Button>
        )}
        <div className="flex items-center gap-3">
          <Qr url={joinUrl} size={64} />
          <div className="hidden text-sm xl:block">
            <div className="text-ink-2">Telefonla katıl</div>
            <div className="font-semibold text-blue-300">{joinUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}</div>
          </div>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_380px] gap-3 2xl:grid-cols-[minmax(0,1fr)_460px] 2xl:gap-4">
        <div className="flex min-h-0 flex-col gap-3">
          <VideoStage
            store={store}
            className="min-h-0 flex-1"
            overlay={
              <>
                {open[0] ? <OpenBanner store={store} m={open[0]} /> : result ? <ResultBanner m={result} /> : null}
                {!open[0] && !result && <AnalystChip store={store} />}
              </>
            }
          />
          <BetTicker store={store} />
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          <Card className="min-h-0 shrink-0">
            <CardHeader title="Sonuç bekleyenler" sub={active.length > (open[0] ? 1 : 0) ? "Kilitlendi, an geliyor" : "Açık tahmin videonun üstünde"} />
            <div className="space-y-2 p-3">
              {active
                .filter((m) => m.chainId !== open[0]?.chainId)
                .slice(0, 3)
                .map((m) => (
                  <LockedRow key={m.chainId} store={store} m={m} />
                ))}
              {active.length <= (open[0] ? 1 : 0) && <div className="py-1 text-center text-sm text-ink-2">Şu an bekleyen tahmin yok.</div>}
            </div>
          </Card>
          <Card className="min-h-0 flex-1 overflow-hidden">
            <CardHeader title="AI analist" sub="Gördüğü, açtığı, kilitlediği ve sonuçlandırdığı her şey" />
            <div className="p-3">
              <AiLog store={store} limit={9} big />
            </div>
          </Card>
          <Card className="shrink-0">
            <CardHeader title="Sıralama" sub="Kâr / zarar · MON" />
            <div className="px-4 py-1">
              <Leaderboard store={store} rows={rows} limit={innerHeight > 1000 ? 5 : 4} big />
            </div>
          </Card>
        </div>
      </div>

      {videoPanel && <VideoPanel store={store} onClose={() => setVideoPanel(false)} />}
    </div>
  );
}

/** A market waiting for its result (or a second open one), in one line. */
function LockedRow({ store, m }: { store: Store; m: Market }) {
  const pool = useStore(store, (s) => s.pools[m.chainId]);
  const yc = yesCents(pool, m.prior);
  return (
    <div className="flex items-center gap-3 rounded-lg bg-surface-2/70 px-3 py-2 text-sm">
      <span className="h-6 w-1 shrink-0 rounded-full" style={{ background: store.ctx.config.match[m.team].color }} />
      <span className="min-w-0 flex-1 truncate">{m.question}</span>
      <span className="shrink-0 tabular-nums text-up">{yc}¢</span>
      <span className={cx("shrink-0 text-xs font-semibold", m.phase === "open" ? "text-rose-300" : "text-gold")}>{m.phase === "open" ? "Açık" : "Kilitli"}</span>
    </div>
  );
}

/** The market that is open right now, over the video. */
function OpenBanner({ store, m }: { store: Store; m: Market }) {
  const pool = useStore(store, (s) => s.pools[m.chainId]);
  const team = store.ctx.config.match[m.team];
  const yc = yesCents(pool, m.prior);
  return (
    <div className="absolute inset-x-4 bottom-4 animate-pop-in rounded-2xl border border-white/10 bg-black/75 p-5 backdrop-blur-md 2xl:inset-x-6 2xl:bottom-6">
      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-sky-300">
        <span className="flex size-6 items-center justify-center rounded-md bg-monad/30 text-[10px] text-violet-100">AI</span>
        Fırsat yakalandı · {KIND[m.kind].label}
        <span className="h-3 w-1 rounded-full" style={{ background: team.color }} />
        {team.short}
      </div>
      <div className="mt-2 flex items-end gap-6">
        <div className="min-w-0 flex-1">
          <div className="text-3xl font-bold leading-tight text-white 2xl:text-4xl">{m.question}</div>
          <div className="mt-1.5 text-base text-zinc-300">{m.analysis}</div>
        </div>
        <div className="flex shrink-0 gap-3">
          <div className="w-32 rounded-xl bg-up/20 py-3 text-center">
            <div className="text-sm font-semibold text-up">Evet</div>
            <div className="font-display text-5xl leading-none tabular-nums text-white">{yc}¢</div>
          </div>
          <div className="w-32 rounded-xl bg-down/20 py-3 text-center">
            <div className="text-sm font-semibold text-down">Hayır</div>
            <div className="font-display text-5xl leading-none tabular-nums text-white">{100 - yc}¢</div>
          </div>
        </div>
      </div>
      <div className="mt-4 flex items-center gap-4">
        <div className="flex-1">
          <Countdown store={store} m={m} big />
        </div>
        <div className="text-sm tabular-nums text-zinc-300">
          {pool?.bettors.size ?? 0} kişi · {mon(pool ? pool.yes + pool.no : 0n, 3)} MON
          {m.ms !== undefined && <span className="ml-2 text-violet-300">zincirde {m.ms} ms</span>}
        </div>
      </div>
    </div>
  );
}

function ResultBanner({ m }: { m: Market }) {
  return (
    <div
      className={cx(
        "absolute inset-x-4 bottom-4 flex animate-slam items-center gap-5 rounded-2xl p-5 backdrop-blur-md 2xl:inset-x-6 2xl:bottom-6",
        m.outcome ? "bg-up/85" : "bg-down/85",
      )}
    >
      <div className="font-display text-7xl leading-none text-white">{m.outcome ? "EVET" : "HAYIR"}</div>
      <div className="min-w-0 text-xl font-semibold text-white/90">{m.question}</div>
    </div>
  );
}

function AnalystChip({ store }: { store: Store }) {
  const st = useStore(store, (s) => s.server);
  useTick(1000);
  if (!st || st.status !== "live") return null;
  return (
    <div className="absolute bottom-4 left-4 flex items-center gap-2 rounded-full bg-black/70 px-3.5 py-2 text-sm text-zinc-200 backdrop-blur">
      <span className="relative flex size-2">
        <span className="absolute inset-0 rounded-full bg-sky-400 animate-live" />
      </span>
      Analist izliyor{st.nextIn !== null && st.nextIn < 60 ? " · fırsat yaklaşıyor" : ""}
    </div>
  );
}

/** A resolved market stays on screen for a few seconds. */
function useLatestResult(markets: Market[]) {
  const [shown, setShown] = useState<Market | null>(null);
  const seen = useRef<Set<string>>(new Set());
  const first = useRef(true);
  useEffect(() => {
    const fresh = markets.filter((m) => m.phase === "resolved" && !seen.current.has(m.chainId));
    fresh.forEach((m) => seen.current.add(m.chainId));
    if (first.current) {
      first.current = false;
      return;
    }
    if (fresh.length) setShown(fresh[fresh.length - 1]);
  }, [markets]);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), 4500);
    return () => clearTimeout(t);
  }, [shown]);
  return shown;
}

function useBigSounds(store: Store, markets: Market[]) {
  const seen = useRef<Map<string, string>>(new Map());
  const first = useRef(true);
  const goals = useStore(store, (s) => s.server?.events.filter((e) => e.kind === "Goal").length ?? 0);
  const lastGoals = useRef(goals);
  useEffect(() => {
    for (const m of markets) {
      const before = seen.current.get(m.chainId);
      seen.current.set(m.chainId, m.phase);
      if (first.current || before === m.phase || !isSoundOn()) continue;
      if (m.phase === "open") chime();
      if (m.phase === "resolved" && m.outcome) coin();
    }
    first.current = false;
  }, [markets]);
  useEffect(() => {
    if (goals > lastGoals.current) {
      const g = store.state.server?.events.find((e) => e.kind === "Goal");
      if (g) goalFx(store.ctx.config.match[g.team].color);
    }
    lastGoals.current = goals;
  }, [goals, store]);
}

function BetTicker({ store }: { store: Store }) {
  const bets = useStore(store, (s) => s.bets);
  const markets = useStore(store, (s) => s.server?.markets ?? []);
  const q = (id: string) => markets.find((m) => m.chainId === id);
  const recent = bets.slice(0, 14);
  return (
    <div className="flex h-11 shrink-0 items-center gap-3 overflow-hidden rounded-xl border border-line bg-surface px-3">
      <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-ink-2">Canlı işlemler</span>
      <div className="flex min-w-0 gap-2 overflow-hidden">
        {recent.length ? (
          recent.map((b) => (
            <span key={b.key} className="flex shrink-0 animate-row-in items-center gap-1.5 rounded-md bg-surface-2 px-2 py-1 text-xs tabular-nums">
              <span className={b.mine ? "font-semibold text-blue-300" : "text-zinc-400"}>{b.bot ? "bot" : short(b.user)}</span>
              <span className={b.yes ? "font-semibold text-up" : "font-semibold text-down"}>{b.yes ? "Evet" : "Hayır"}</span>
              <span>{mon(b.amount, 3)}</span>
              {q(b.id) && <span className="max-w-40 truncate text-ink-2">{KIND[q(b.id)!.kind].label}</span>}
            </span>
          ))
        ) : (
          <span className="text-xs text-ink-2">Tahmin açılınca işlemler burada akar.</span>
        )}
      </div>
    </div>
  );
}

/** Presenter only (press V): pick a local video file and line it up with the replay. */
function VideoPanel({ store, onClose }: { store: Store; onClose: () => void }) {
  const cfg = store.ctx.config.video;
  const [sync, setSync] = useState(getSyncText(cfg?.sync));
  const [name, setName] = useState(localVideoName());
  return (
    <div className="fixed bottom-6 left-6 z-50 w-[440px] rounded-xl border border-line bg-surface p-4 shadow-2xl" role="dialog" aria-label="Video ayarı">
      <div className="flex items-center justify-between">
        <div className="text-sm font-semibold">Maç videosu (yalnızca bu bilgisayarda)</div>
        <button onClick={onClose} className="text-ink-2 hover:text-white" aria-label="Kapat">
          ✕
        </button>
      </div>
      <p className="mt-1 text-xs text-ink-2">
        Hakkına sahip olduğun bir kaydı seç. Dosya yüklenmez, tarayıcıda oynar. Video yoksa canlı saha gösterilir.
      </p>
      <label className="mt-3 block text-xs font-semibold text-ink-2">
        Dosya
        <input
          type="file"
          accept="video/*"
          className="mt-1 block w-full text-xs file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-1.5 file:text-zinc-100"
          onChange={(e) => {
            setLocalVideo(e.target.files?.[0] ?? null);
            setName(localVideoName());
          }}
        />
      </label>
      {name && <div className="mt-1 text-xs text-up">Seçili: {name}</div>}
      <label className="mt-3 block text-xs font-semibold text-ink-2">
        Devrelerin videodaki başlangıcı (devre:saniye veya devre:dk.sn)
        <input
          value={sync}
          onChange={(e) => setSync(e.target.value)}
          onBlur={() => setSyncText(sync)}
          placeholder="1:5.12,2:57.40,3:111.05,4:128.30,5:142.10"
          className="mt-1 w-full rounded-md bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none ring-1 ring-line focus:ring-accent"
        />
      </label>
      <div className="mt-2 text-[11px] text-ink-2">1–4: devreler ve uzatmalar, 5: penaltılar.</div>
    </div>
  );
}
