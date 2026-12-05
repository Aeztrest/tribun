import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatEther, parseEther } from "viem";
import { mon, short } from "./chain";
import { potential, useStore, yesCents, type AiLine, type Market, type Pool, type Standing, type Store } from "./store";
import { Pitch } from "./components";
import { cx, LiveDot } from "./ui/kit";

// Shared pieces of Tribün Live: the market card, countdowns, the AI analyst's log, the
// leaderboard and the video stage. Phone, big screen and admin are built from these.

export const KIND: Record<Market["kind"], { label: string; icon: string }> = {
  attack: { label: "Atak", icon: "⚡" },
  corner: { label: "Korner", icon: "⚑" },
  freekick: { label: "Serbest vuruş", icon: "◎" },
  penalty: { label: "Penaltı", icon: "●" },
  shootout: { label: "Seri penaltı", icon: "●" },
  window: { label: "10 dakika", icon: "◷" },
};

/** Re-render every `ms`. */
export function useTick(ms = 200) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** Real seconds until the market locks, from the synced replay clock. */
export function secondsLeft(store: Store, m: Market) {
  const speed = store.state.clockBase.speed || 1;
  return Math.max(0, (m.lock - store.now()) / speed);
}

export const fmtMon = (wei: bigint, d = 3) => mon(wei, d);
const signed = (wei: bigint, d = 3) => `${wei >= 0n ? "+" : "−"}${mon(wei < 0n ? -wei : wei, d)}`;

export function Countdown({ store, m, big }: { store: Store; m: Market; big?: boolean }) {
  useTick(100);
  const left = secondsLeft(store, m);
  const total = Math.max(1, (m.lock - m.open) / (store.state.clockBase.speed || 1));
  const pct = Math.min(100, (left / total) * 100);
  const hot = left < 4;
  return (
    <div className="flex items-center gap-2">
      <div className={cx("relative flex-1 overflow-hidden rounded-full bg-white/10", big ? "h-2" : "h-1.5")}>
        <div
          className={cx("absolute inset-y-0 left-0 rounded-full transition-[width] duration-100 ease-linear", hot ? "bg-down" : "bg-accent")}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className={cx("w-10 text-right font-bold tabular-nums", big ? "text-lg" : "text-xs", hot ? "text-down" : "text-zinc-200")}>
        {left.toFixed(1)}s
      </span>
    </div>
  );
}

function teamOf(store: Store, m: Market) {
  return store.ctx.config.match[m.team];
}

export function playerName(store: Store, id: number | null) {
  if (id === null) return null;
  return store.ctx.config.match.players.find((p) => p.id === id)?.name ?? null;
}

/** One market: question, the analyst's reason, countdown, Yes/No prices and one-tap betting. */
export function MarketCard({
  store,
  m,
  stake,
  onBet,
  size = "md",
}: {
  store: Store;
  m: Market;
  stake?: bigint;
  onBet?: (m: Market, yes: boolean) => void;
  size?: "md" | "lg";
}) {
  const pool = useStore(store, (s) => s.pools[m.chainId]);
  const mine = useStore(store, (s) => s.stakes[m.chainId]?.[store.me]);
  const pending = useStore(store, (s) => s.pending[m.chainId]);
  const team = teamOf(store, m);
  const yc = yesCents(pool, m.prior);
  const lg = size === "lg";
  const open = m.phase === "open";
  const total = pool ? pool.yes + pool.no : 0n;
  const settled = m.phase === "resolved" || m.phase === "void";
  const myIn = mine ? mine.yes + mine.no : 0n;
  const myBack = !mine || !pool ? 0n : m.phase === "void" ? myIn : m.phase === "resolved" ? potentialBack(pool, m.outcome!, mine) : 0n;

  return (
    <div
      className={cx(
        "relative overflow-hidden rounded-xl border bg-surface transition",
        open ? "border-accent/50 shadow-[0_0_0_1px_#2563eb33,0_8px_30px_-12px_#2563eb66]" : "border-line",
        settled && "opacity-90",
        "animate-pop-in",
      )}
    >
      <span className="absolute inset-y-0 left-0 w-1" style={{ background: team.color }} />
      <div className={cx("pl-4", lg ? "p-5" : "p-3.5")}>
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-ink-2">
          <span aria-hidden>{KIND[m.kind].icon}</span>
          {KIND[m.kind].label}
          {m.minute !== null && <span className="tabular-nums">· {m.minute}'</span>}
          <span className="ml-auto flex items-center gap-1.5 normal-case tracking-normal">
            {open && (
              <span className="flex items-center gap-1 text-rose-300">
                <LiveDot /> Açık
              </span>
            )}
            {m.phase === "locked" && <span className="text-gold">Kilitli · sonuç bekleniyor</span>}
            {m.phase === "void" && <span>İptal · iade</span>}
          </span>
        </div>
        <div className={cx("mt-1.5 font-semibold leading-snug text-zinc-50", lg ? "text-2xl" : "text-[15px]")}>{m.question}</div>
        {(open || lg) && <div className={cx("mt-1 text-ink-2", lg ? "text-sm" : "text-xs")}>{m.analysis}</div>}

        {open && (
          <div className="mt-3">
            <Countdown store={store} m={m} big={lg} />
          </div>
        )}

        {m.phase === "resolved" ? (
          <div className={cx("mt-3 flex items-center gap-2 rounded-lg px-3 py-2 font-bold", m.outcome ? "bg-up/15 text-up" : "bg-down/15 text-down", lg ? "text-xl" : "text-sm")}>
            Sonuç: {m.outcome ? "EVET" : "HAYIR"}
            {myIn > 0n && (
              <span className={cx("ml-auto tabular-nums", myBack > myIn ? "text-up" : "text-ink-2")}>
                {myBack > 0n ? `${signed(myBack - myIn)} MON` : `−${fmtMon(myIn)} MON`}
              </span>
            )}
          </div>
        ) : (
          <div className={cx("mt-3 grid grid-cols-2 gap-2", lg && "gap-3")}>
            <SideButton
              yes
              cents={yc}
              lg={lg}
              disabled={!open || !onBet || Boolean(pending)}
              busy={pending?.yes === true}
              note={stake && pool && open ? `→ ${fmtMon(potential(pool, true, stake), 3)}` : undefined}
              onClick={() => onBet?.(m, true)}
            />
            <SideButton
              cents={100 - yc}
              lg={lg}
              disabled={!open || !onBet || Boolean(pending)}
              busy={pending?.yes === false}
              note={stake && pool && open ? `→ ${fmtMon(potential(pool, false, stake), 3)}` : undefined}
              onClick={() => onBet?.(m, false)}
            />
          </div>
        )}

        <div className={cx("mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap tabular-nums text-ink-2", lg ? "text-sm" : "text-[11px]")}>
          <span>Havuz {fmtMon(total, 3)} MON</span>
          <span>{pool?.bettors.size ?? 0} kişi</span>
          <span title="Analistin açılış olasılığı">AI %{Math.round(m.prior * 100)}</span>
          {m.ms !== undefined && open && <span className="text-violet-300">zincirde {m.ms} ms</span>}
          {myIn > 0n && !settled && (
            <span className="ml-auto font-semibold text-zinc-200">
              Sen: {mine!.yes > 0n && `Evet ${fmtMon(mine!.yes)}`}
              {mine!.yes > 0n && mine!.no > 0n && " · "}
              {mine!.no > 0n && `Hayır ${fmtMon(mine!.no)}`}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function potentialBack(pool: Pool, outcome: boolean, s: { yes: bigint; no: bigint }) {
  const stake = outcome ? s.yes : s.no;
  const total = pool.yes + pool.no;
  const win = outcome ? pool.yes : pool.no;
  if (!stake || !win) return 0n;
  return (stake * (total - (total * 200n) / 10_000n)) / win;
}

function SideButton({
  yes,
  cents,
  lg,
  disabled,
  busy,
  note,
  onClick,
}: {
  yes?: boolean;
  cents: number;
  lg?: boolean;
  disabled?: boolean;
  busy?: boolean;
  note?: string;
  onClick: () => void;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex flex-col items-center justify-center rounded-lg font-bold transition active:scale-[0.97] disabled:cursor-default disabled:opacity-60",
        lg ? "h-20 text-2xl" : "h-14 text-base",
        yes ? "bg-up/15 text-up enabled:hover:bg-up enabled:hover:text-white" : "bg-down/15 text-down enabled:hover:bg-down enabled:hover:text-white",
        busy && (yes ? "bg-up text-white" : "bg-down text-white"),
      )}
      aria-label={`${yes ? "Evet" : "Hayır"} ${cents} sent`}
    >
      <span>
        {busy ? "Gönderiliyor…" : yes ? "Evet" : "Hayır"} <span className="tabular-nums">{cents}¢</span>
      </span>
      {note && !busy && <span className={cx("font-semibold tabular-nums opacity-80", lg ? "text-sm" : "text-[10px]")}>kazanırsan {note.slice(2)}</span>}
    </button>
  );
}

/** Stake chips. */
export const STAKES = ["0.01", "0.02", "0.05", "0.1"].map((x) => parseEther(x));
export function StakePicker({ value, onChange }: { value: bigint; onChange: (v: bigint) => void }) {
  return (
    <div className="flex gap-1.5" role="radiogroup" aria-label="Tutar">
      {STAKES.map((v) => (
        <button
          key={String(v)}
          role="radio"
          aria-checked={v === value}
          onClick={() => onChange(v)}
          className={cx(
            "rounded-md px-2.5 py-1 text-xs font-semibold tabular-nums transition",
            v === value ? "bg-accent text-white" : "bg-surface-2 text-ink-2 hover:text-zinc-100",
          )}
        >
          {formatEther(v).replace(".", ",")}
        </button>
      ))}
    </div>
  );
}

// ---- AI analyst log ------------------------------------------------------------------------

const AI_TONE: Record<AiLine["kind"], string> = {
  detect: "text-sky-300",
  lock: "text-gold",
  result: "text-zinc-100",
  event: "text-up",
  info: "text-ink-2",
};
const AI_TAG: Record<AiLine["kind"], string> = { detect: "Fırsat", lock: "Kilit", result: "Sonuç", event: "Olay", info: "Bilgi" };

export function AiLog({ store, limit = 8, big }: { store: Store; limit?: number; big?: boolean }) {
  const lines = useStore(store, (s) => s.server?.ai ?? []);
  const match = store.ctx.config.match;
  return (
    <ol className="space-y-2" aria-live="polite">
      {lines.slice(0, limit).map((l) => (
        <li key={`${l.t}-${l.text}`} className={cx("flex gap-2.5 animate-row-in", big ? "text-sm" : "text-xs")}>
          <span className="w-10 shrink-0 pt-0.5 text-right font-mono text-[10px] tabular-nums text-zinc-500">{clock(l.clock, match)}</span>
          <span className={cx("w-12 shrink-0 font-semibold", AI_TONE[l.kind])}>{AI_TAG[l.kind]}</span>
          <span className="min-w-0 text-zinc-300">{l.text}</span>
        </li>
      ))}
    </ol>
  );
}

function clock(t: number, match: Store["ctx"]["config"]["match"]) {
  const ps = match.periods ?? [{ start: 0, minute: 0 }];
  const p = [...ps].reverse().find((x) => t >= x.start) ?? ps[0];
  const s = p.minute * 60 + (t - p.start);
  return `${Math.floor(s / 60)}'`;
}

/** "AI analyst" header line: what it is doing right now. */
export function AnalystStatus({ store, className }: { store: Store; className?: string }) {
  const st = useStore(store, (s) => s.server);
  const open = st?.markets.filter((m) => m.phase === "open").length ?? 0;
  const text =
    !st || st.status === "pre"
      ? "Maç başlamadı. Analist hazır."
      : st.status === "ended"
        ? "Maç bitti."
        : open
          ? `${open} fırsat açık: hemen tahmin et`
          : "Maçı izliyor, tehlikeli anı arıyor…";
  return (
    <div className={cx("flex items-center gap-2.5", className)}>
      <span className="relative flex size-7 shrink-0 items-center justify-center rounded-lg bg-monad/20 text-[11px] font-black text-violet-200">
        AI
        {st?.status === "live" && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-up animate-live" />}
      </span>
      <div className="min-w-0">
        <div className="text-xs font-semibold text-zinc-100">Tribün Analist</div>
        <div className="truncate text-[11px] text-ink-2">{text}</div>
      </div>
    </div>
  );
}

// ---- Leaderboard ---------------------------------------------------------------------------

export function Leaderboard({ store, rows, limit = 8, big }: { store: Store; rows: Standing[]; limit?: number; big?: boolean }) {
  if (!rows.length) return <div className="py-4 text-center text-xs text-ink-2">İlk sonuçlar gelince sıralama burada.</div>;
  void store;
  return (
    <ol className="divide-y divide-line">
      {rows.slice(0, limit).map((r, i) => (
        <li key={r.address} className={cx("flex items-center gap-3 py-2", big ? "text-base" : "text-sm", r.mine && "font-semibold")}>
          <span className={cx("w-5 text-center font-bold tabular-nums", i === 0 ? "text-gold" : "text-ink-2")}>{i + 1}</span>
          <span className="min-w-0 flex-1 truncate">
            {r.mine ? "Sen" : short(r.address)}
            {r.bot && <span className="ml-1.5 rounded bg-white/5 px-1 text-[10px] font-medium text-zinc-500">bot</span>}
          </span>
          <span className="text-xs tabular-nums text-ink-2">
            {r.wins}/{r.bets}
          </span>
          <span className={cx("w-24 text-right font-semibold tabular-nums", r.pnl >= 0n ? "text-up" : "text-down")}>{signed(r.pnl)}</span>
        </li>
      ))}
    </ol>
  );
}

export function useStandings(store: Store) {
  const stakes = useStore(store, (s) => s.stakes);
  const pools = useStore(store, (s) => s.pools);
  const round = useStore(store, (s) => s.server?.round);
  const [rows, setRows] = useState(() => store.standings());
  useEffect(() => setRows(store.standings()), [store, stakes, pools, round]);
  return rows;
}

// ---- Video stage ---------------------------------------------------------------------------

// The match video is never part of the app. The presenter can point the server at a video they
// have the rights to (VIDEO_URL) or pick a local file on the big screen; the file stays on that
// laptop. The video follows the replay clock; without one the live pitch is shown.

const SYNC_KEY = "tribun.video.sync";
let localFile: { url: string; name: string } | null = null;
const listeners = new Set<() => void>();

export function setLocalVideo(file: File | null) {
  if (localFile) URL.revokeObjectURL(localFile.url);
  localFile = file ? { url: URL.createObjectURL(file), name: file.name } : null;
  listeners.forEach((f) => f());
}
export const localVideoName = () => localFile?.name ?? null;

export function parseSync(s: string): Record<number, number> {
  const out: Record<number, number> = {};
  for (const part of s.split(",")) {
    const [k, v] = part.split(":").map((x) => x.trim());
    const toSec = (x: string) => (x.includes(".") ? x.split(".").reduce((a, b) => a * 60 + Number(b), 0) : Number(x));
    if (k && v && Number.isFinite(Number(k)) && Number.isFinite(toSec(v))) out[Number(k)] = toSec(v);
  }
  return out;
}
export const getSyncText = (fallback: Record<number, number> | undefined) =>
  localStorage.getItem(SYNC_KEY) ?? Object.entries(fallback ?? {}).map(([k, v]) => `${k}:${v}`).join(",");
export const setSyncText = (s: string) => {
  localStorage.setItem(SYNC_KEY, s);
  listeners.forEach((f) => f());
};

/** Replay second → video second, using where each period kicks off in the video. */
export function videoTime(t: number, store: Store, sync: Record<number, number>) {
  const { match, shootoutStart } = store.ctx.config;
  const starts = [...(match.periods ?? [{ start: 0, minute: 0 }]).map((p) => p.start), shootoutStart];
  let period = 1;
  starts.forEach((s, i) => t >= s && (period = i + 1));
  const base = sync[period] ?? (sync[1] ?? 0) + starts[period - 1];
  return base + (t - starts[period - 1]);
}

export function VideoStage({ store, className, overlay }: { store: Store; className?: string; overlay?: ReactNode }) {
  const cfg = store.ctx.config.video;
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  const src = localFile ? { url: localFile.url, kind: "file" as const } : cfg;
  const sync = parseSync(getSyncText(cfg?.sync));
  return (
    <div className={cx("relative overflow-hidden rounded-2xl bg-black", className)}>
      {src?.kind === "file" ? (
        <FileVideo store={store} url={src.url} sync={sync} />
      ) : src?.kind === "youtube" ? (
        <YouTubeVideo store={store} id={src.url} sync={sync} />
      ) : (
        <div className="flex h-full items-center justify-center bg-[#0f2a18] p-2">
          <div className="w-full max-w-[min(100%,calc((100vh-12rem)*1.5))]">
            <Pitch store={store} />
          </div>
        </div>
      )}
      {overlay}
    </div>
  );
}

function useFollow(store: Store, sync: Record<number, number>, ctl: { get: () => number; seek: (t: number) => void; play: () => void; pause: () => void; rate?: (r: number) => void } | null) {
  const skip = useStore(store, (s) => s.server?.skipSeq);
  const status = useStore(store, (s) => s.server?.status);
  const speed = useStore(store, (s) => s.server?.speed ?? 1);
  const ref = useRef(ctl);
  ref.current = ctl;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    c.seek(videoTime(store.now(), store, sync));
  }, [skip, store, sync, ctl]);
  useEffect(() => {
    const id = setInterval(() => {
      const c = ref.current;
      if (!c) return;
      const target = videoTime(store.now(), store, sync);
      if (status === "live") c.play();
      else c.pause();
      c.rate?.(Math.min(4, speed));
      if (Math.abs(c.get() - target) > (speed > 1 ? 2.5 : 1.2)) c.seek(target);
    }, 700);
    return () => clearInterval(id);
  }, [store, sync, status, speed]);
}

function FileVideo({ store, url, sync }: { store: Store; url: string; sync: Record<number, number> }) {
  const v = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const [ctl, setCtl] = useState<Parameters<typeof useFollow>[2]>(null);
  useEffect(() => {
    const el = v.current!;
    setCtl({
      get: () => el.currentTime,
      seek: (t) => (el.currentTime = Math.max(0, t)),
      play: () => el.paused && void el.play().catch(() => undefined),
      pause: () => !el.paused && el.pause(),
      rate: (r) => el.playbackRate !== r && (el.playbackRate = r),
    });
  }, [url]);
  useFollow(store, sync, ctl);
  return (
    <>
      <video ref={v} src={url} muted={muted} playsInline className="h-full w-full object-contain" />
      <button onClick={() => setMuted(!muted)} className="absolute bottom-3 right-3 rounded-md bg-black/60 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur hover:bg-black/80">
        {muted ? "Sesi aç" : "Sessiz"}
      </button>
    </>
  );
}

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}
let ytReady: Promise<any> | null = null;
const loadYT = () =>
  (ytReady ??= new Promise((res) => {
    if (window.YT?.Player) return res(window.YT);
    window.onYouTubeIframeAPIReady = () => res(window.YT);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(s);
  }));

function YouTubeVideo({ store, id, sync }: { store: Store; id: string; sync: Record<number, number> }) {
  const host = useRef<HTMLDivElement>(null);
  const [ctl, setCtl] = useState<Parameters<typeof useFollow>[2]>(null);
  useEffect(() => {
    let player: any;
    let dead = false;
    void loadYT().then((YT) => {
      if (dead || !host.current) return;
      player = new YT.Player(host.current, {
        videoId: id,
        playerVars: { autoplay: 1, mute: 1, controls: 0, rel: 0, modestbranding: 1, playsinline: 1 },
        events: {
          onReady: () =>
            setCtl({
              get: () => player.getCurrentTime?.() ?? 0,
              seek: (t) => player.seekTo?.(Math.max(0, t), true),
              play: () => player.getPlayerState?.() !== 1 && player.playVideo?.(),
              pause: () => player.getPlayerState?.() === 1 && player.pauseVideo?.(),
              rate: (r) => player.getPlaybackRate?.() !== r && player.setPlaybackRate?.(r),
            }),
        },
      });
    });
    return () => {
      dead = true;
      player?.destroy?.();
    };
  }, [id]);
  useFollow(store, sync, ctl);
  return (
    <div className="h-full w-full [&>iframe]:h-full [&>iframe]:w-full">
      <div ref={host} />
    </div>
  );
}

export { signed };
