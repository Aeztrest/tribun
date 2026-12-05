import { useState } from "react";
import { api, KIND_TR, short } from "./chain";
import { useStore, type Store } from "./store";
import { Pitch, Scorebug } from "./components";
import { Badge, Button, Card, CardHeader, cx, Segmented } from "./ui/kit";

// Operator panel for the demo: start the replay, jump to the next goal, change speed.
export function Admin({ store }: { store: Store }) {
  const s = useStore(store, (x) => x);
  const { config } = store.ctx;
  const { match } = config;
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [token, setToken] = useState(localStorage.getItem("tribun.admin") || "");
  const [bots, setBots] = useState<"on" | "off">("on");

  async function control(action: string, value?: unknown) {
    setPending(action);
    try {
      const res = await fetch(api("/control"), {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-token": token },
        body: JSON.stringify({ action, value }),
      });
      const body = await res.json();
      setMsg(res.ok ? { ok: true, text: "Komut uygulandı" } : { ok: false, text: res.status === 401 ? "Şifre yanlış" : body.error });
    } catch (e) {
      setMsg({ ok: false, text: String(e) });
    } finally {
      setPending(null);
    }
  }

  const st = s.server?.status ?? "pre";
  const nextEvent = match.events.find((e) => e.minute >= (s.server?.nextEventMinute ?? 1e9));
  const nextGoal = match.events.find((e) => e.kind === "Goal" && e.minute >= (s.server?.nextEventMinute ?? 1e9));
  const nameOf = (id: number) => match.players.find((p) => p.id === id)?.name ?? `#${id}`;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">Demo kontrol</h1>
            <Badge tone={st === "live" ? "live" : "neutral"}>{{ pre: "Başlamadı", live: "Canlı", paused: "Durdu", ended: "Bitti" }[st]}</Badge>
          </div>
          <p className="text-sm text-ink-2">{match.title}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => (location.hash = "#/")}>
            Telefon
          </Button>
          <Button size="sm" variant="ghost" onClick={() => (location.hash = "#/big")}>
            Büyük ekran
          </Button>
          <Button size="sm" variant="ghost" onClick={() => (location.hash = "#/demo")}>
            Açılış
          </Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <Scorebug match={match} server={s.server} store={store} size="lg" />
          <Card className="p-2">
            <Pitch store={store} />
          </Card>
          <Card className="overflow-hidden">
            <CardHeader title="Sıradaki" sub="Oracle bu olayları zamanı gelince zincire yazar" />
            <div className="grid grid-cols-2 divide-x divide-line">
              <div className="px-4 py-3">
                <div className="text-[11px] uppercase tracking-wider text-ink-2">Olay</div>
                <div className="mt-1 text-sm font-semibold">
                  {nextEvent ? (
                    <>
                      {nextEvent.minute}' {KIND_TR[nextEvent.kind]} · <span lang="en">{nameOf(nextEvent.player)}</span>
                    </>
                  ) : (
                    "–"
                  )}
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] uppercase tracking-wider text-ink-2">Gol</div>
                <div className="mt-1 text-sm font-semibold text-gold">
                  {nextGoal ? (
                    <>
                      {nextGoal.minute}' · <span lang="en">{nameOf(nextGoal.player)}</span>
                    </>
                  ) : (
                    "–"
                  )}
                </div>
              </div>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader
              title="Sunum akışı"
              sub="Tek tıkla: hazırla, başlat, gole sar"
              right={
                <Segmented
                  value={s.server?.director ? "on" : "off"}
                  onChange={(v) => void control("director", v === "on")}
                  options={[
                    { value: "on", label: "Yönetmen açık" },
                    { value: "off", label: "Kapalı" },
                  ]}
                />
              }
            />
            <div className="grid gap-0 divide-line md:grid-cols-2 md:divide-x">
              <div className="space-y-2 p-4">
                {(
                  [
                    ["1", "Hazırla", "Yeni maç · botlar açık · 30x · yönetmen", () => control("prepare"), false],
                    ["2", "Başlat", "Açılış: #/demo, sonra büyük ekran", () => control("start"), st === "live"],
                    ["3", "Sonraki gole sar", "8 sn hızlı, sonra ağır çekim atak", () => control("skip", 20), !nextGoal],
                  ] as [string, string, string, () => void, boolean][]
                ).map(([n, label, hint, fn, off]) => (
                  <button
                    key={n}
                    disabled={off || pending !== null}
                    onClick={fn}
                    className="flex w-full items-center gap-3 rounded-lg bg-surface-2 px-3 py-2.5 text-left transition hover:bg-[#2a3749] disabled:opacity-40"
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-white">{n}</span>
                    <span>
                      <span className="block text-sm font-semibold">{label}</span>
                      <span className="block text-xs text-ink-2">{hint}</span>
                    </span>
                  </button>
                ))}
                <p className="pt-1 text-xs text-ink-2">
                  Yönetmen açıkken maç seçili hızda akar; her golden ~10 sn önce 2x'e iner, golden sonra hızlanır.
                </p>
              </div>
              <ul className="divide-y divide-line border-t border-line md:border-t-0">
                {match.events
                  .filter((e) => e.kind === "Goal")
                  .map((e) => {
                    const done = (s.server?.feed ?? []).some((f) => f.kind === "Goal" && f.player === e.player && f.minute === e.minute);
                    const p = match.players.find((x) => x.id === e.player)!;
                    return (
                      <li key={`${e.minute}-${e.player}`} className={cx("flex items-center gap-3 px-4 py-2 text-sm", done && "opacity-45")}>
                        <span className="w-10 font-bold tabular-nums text-gold">{e.minute}'</span>
                        <span className="h-3.5 w-1 rounded-full" style={{ background: match[p.team].color }} />
                        <span className="flex-1 truncate" lang="en">
                          {p.name}
                        </span>
                        {done && <Badge tone="up">oldu</Badge>}
                      </li>
                    );
                  })}
              </ul>
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          {config.adminLocked && (
            <Card className="p-4">
              <label className="text-[11px] font-medium uppercase tracking-wider text-ink-2" htmlFor="token">
                Yönetici şifresi
              </label>
              <input
                id="token"
                className="mt-2 h-10 w-full rounded-xl bg-black/40 px-3 text-sm outline-none ring-1 ring-inset ring-white/10 placeholder:text-zinc-600 focus:ring-accent"
                type="password"
                placeholder="Render → Environment → ADMIN_TOKEN"
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  localStorage.setItem("tribun.admin", e.target.value);
                }}
              />
            </Card>
          )}

          <Card className="space-y-2 p-4">
            <div className="mb-1 text-[11px] font-medium uppercase tracking-wider text-ink-2">Maç</div>
            <Button variant="primary" size="lg" block disabled={st === "live" || pending !== null} onClick={() => control("start")}>
              {st === "ended" ? "Yeni maç başlat" : st === "paused" ? "Başlat" : "Maçı başlat"}
            </Button>
            <div className="grid grid-cols-2 gap-2">
              {st === "live" ? (
                <Button block onClick={() => control("pause")}>
                  Durdur
                </Button>
              ) : (
                <Button block disabled={st !== "paused"} onClick={() => control("resume")}>
                  Devam
                </Button>
              )}
              <Button block variant="gold" disabled={!nextGoal} onClick={() => control("skip", 20)}>
                Sonraki gole sar
              </Button>
            </div>
            <Button block variant="ghost" onClick={() => control("new")}>
              Sıfırla (yeni maç)
            </Button>
          </Card>

          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-wider text-ink-2">Hız</span>
              <span className="text-xs text-ink-2">
                Maç ~{Math.round((match.duration ?? 94 * 60) / (s.server?.speed || 30) / 60)} dk sürer
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {[1, 2, 4, 8, 15, 30, 60, 120].map((v) => (
                <button
                  key={v}
                  onClick={() => control("speed", v)}
                  className={cx(
                    "h-9 rounded-lg text-sm font-semibold tabular-nums ring-1 ring-inset transition",
                    (s.server?.cruise ?? s.server?.speed) === v ? "bg-zinc-100 text-zinc-950 ring-zinc-100" : "bg-white/5 text-zinc-300 ring-white/10 hover:bg-white/10",
                  )}
                >
                  {v}x
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-2">Önce gole sar, sonra 2x–4x'e düşür: atak ağır çekimde gelir.</p>
          </Card>

          <Card className="p-4">
            <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-ink-2">Simülasyon botları</div>
            <Segmented
              value={bots}
              onChange={(v) => {
                setBots(v);
                void control("bots", v === "on");
              }}
              options={[
                { value: "on", label: `Açık · ${config.bots.length} bot` },
                { value: "off", label: "Kapalı" },
              ]}
            />
          </Card>

          {msg && (
            <div className={cx("rounded-xl px-4 py-2.5 text-sm ring-1 ring-inset", msg.ok ? "bg-up/10 text-up ring-up/20" : "bg-down/10 text-down ring-down/20")}>{msg.text}</div>
          )}

          <Card className="overflow-hidden">
            <CardHeader title="Zincir" />
            <dl className="divide-y divide-line text-sm">
              {(
                [
                  ["Ağ", `${config.chainName} (${config.chainId})`],
                  [
                    "Kontrat",
                    config.explorer ? (
                      <a className="text-blue-300 hover:underline" href={`${config.explorer}/address/${config.address}`} target="_blank" rel="noreferrer">
                        {short(config.address)}
                      </a>
                    ) : (
                      short(config.address)
                    ),
                  ],
                  ["Maç no", `#${s.server?.matchId ?? "–"}`],
                  ["Oracle", short(config.oracle)],
                  ["Blok", `#${s.block.toLocaleString("tr-TR")}`],
                ] as [string, React.ReactNode][]
              ).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between px-4 py-2">
                  <dt className="text-ink-2">{k}</dt>
                  <dd className="font-medium tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
      </div>
    </div>
  );
}
