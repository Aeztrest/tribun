import { useState } from "react";
import { api, mon } from "./chain";
import { useStore, yesCents, type Store } from "./store";
import { Scorebug } from "./components";
import { AiLog, KIND, Leaderboard, useStandings } from "./live";
import { Badge, Button, Card, CardHeader, cx, Segmented } from "./ui/kit";

// Operator panel: one-click preparation, start/pause, speed, jump to the next moment.
export function Admin({ store }: { store: Store }) {
  const server = useStore(store, (x) => x.server);
  const pools = useStore(store, (x) => x.pools);
  const { match, totalMarkets } = store.ctx.config;
  const rows = useStandings(store);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [token, setToken] = useState(localStorage.getItem("tribun.admin") || "");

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

  const st = server?.status ?? "pre";
  const markets = server?.markets ?? [];
  const settled = markets.filter((m) => m.phase === "resolved");
  const volume = Object.values(pools).reduce((a, p) => a + p.yes + p.no, 0n);
  const busy = pending !== null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">Tribün Live · yönetim</h1>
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

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Scorebug match={match} server={server} store={store} size="lg" />

          <Card>
            <CardHeader title="Sunum akışı" sub="Sırayla: hazırla, büyük ekranı aç, başlat. Boş anlar otomatik atlanır." />
            <div className="grid gap-3 p-4 sm:grid-cols-3">
              <Step n={1} title="Hazırla" text="Yeni tur, botlar açık, hız 1x, otomatik atlama açık.">
                <Button block variant="secondary" disabled={busy} onClick={() => control("prepare")}>
                  Hazırla
                </Button>
              </Step>
              <Step n={2} title={st === "live" ? "Duraklat" : "Başlat"} text="Maç canlıymış gibi akar; analist anları yakalar.">
                {st === "live" ? (
                  <Button block variant="secondary" disabled={busy} onClick={() => control("pause")}>
                    Duraklat
                  </Button>
                ) : (
                  <Button block variant="primary" disabled={busy} onClick={() => control(st === "paused" ? "resume" : "start")}>
                    {st === "paused" ? "Devam" : "Başlat"}
                  </Button>
                )}
              </Step>
              <Step n={3} title="Sıradaki an" text={server?.nextIn != null ? `Sıradaki fırsat ${Math.round(server.nextIn)} maç saniyesi sonra` : "Kalan fırsat yok"}>
                <Button block variant="secondary" disabled={busy || st !== "live" || server?.nextIn == null} onClick={() => control("next")}>
                  Fırsata atla
                </Button>
              </Step>
            </div>
            <div className="flex flex-wrap items-center gap-4 border-t border-line px-4 py-3 text-sm">
              <div className="flex items-center gap-2">
                <span className="text-ink-2">Hız</span>
                <Segmented value={server?.speed ?? 1} onChange={(v) => control("speed", v)} options={[1, 2, 4, 8].map((v) => ({ value: v, label: `${v}x` }))} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-ink-2">Boşlukları atla</span>
                <Segmented value={server?.autoSkip ? "on" : "off"} onChange={(v) => control("autoskip", v === "on")} options={[{ value: "on", label: "Açık" }, { value: "off", label: "Kapalı" }]} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-ink-2">Botlar</span>
                <Segmented value={server?.bots ? "on" : "off"} onChange={(v) => control("bots", v === "on")} options={[{ value: "on", label: "Açık" }, { value: "off", label: "Kapalı" }]} />
              </div>
              <Button size="sm" variant="danger" className="ml-auto" disabled={busy} onClick={() => control("new")}>
                Yeni tur
              </Button>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Tahminler"
              sub={`${markets.length} / ${totalMarkets} açıldı · ${settled.length} sonuçlandı · ${settled.filter((m) => m.outcome).length} Evet`}
              right={<span className="text-sm tabular-nums text-ink-2">Hacim {mon(volume, 3)} MON</span>}
            />
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full text-sm">
                <tbody>
                  {[...markets].reverse().map((m) => (
                    <tr key={m.chainId} className="border-b border-line/60">
                      <td className="w-14 px-4 py-2 tabular-nums text-ink-2">{m.minute !== null ? `${m.minute}'` : ""}</td>
                      <td className="w-28 py-2 text-ink-2">{KIND[m.kind].label}</td>
                      <td className="py-2">{m.question}</td>
                      <td className="w-16 py-2 text-right tabular-nums">{yesCents(pools[m.chainId], m.prior)}¢</td>
                      <td className="w-28 px-4 py-2 text-right">
                        <span
                          className={cx(
                            "text-xs font-semibold",
                            m.phase === "open" ? "text-rose-300" : m.phase === "locked" ? "text-gold" : m.phase === "void" ? "text-ink-2" : m.outcome ? "text-up" : "text-down",
                          )}
                        >
                          {m.phase === "open" ? "Açık" : m.phase === "locked" ? "Kilitli" : m.phase === "void" ? "İptal" : m.outcome ? "Evet" : "Hayır"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!markets.length && <div className="p-6 text-center text-sm text-ink-2">Maç başlayınca açılan tahminler burada listelenir.</div>}
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Yönetici şifresi" sub={store.ctx.config.adminLocked ? "Sunucu şifre istiyor" : "Yerelde şifre gerekmez"} />
            <div className="flex gap-2 p-3">
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                onBlur={() => localStorage.setItem("tribun.admin", token)}
                placeholder="ADMIN_TOKEN"
                aria-label="Yönetici şifresi"
                className="min-w-0 flex-1 rounded-md bg-surface-2 px-3 py-1.5 text-sm outline-none ring-1 ring-line focus:ring-accent"
              />
            </div>
            {msg && <div className={cx("px-4 pb-3 text-xs", msg.ok ? "text-up" : "text-down")}>{msg.text}</div>}
          </Card>
          <Card>
            <CardHeader title="AI analist" />
            <div className="p-3">
              <AiLog store={store} limit={12} />
            </div>
          </Card>
          <Card>
            <CardHeader title="Sıralama" />
            <div className="px-4 py-1">
              <Leaderboard store={store} rows={rows} limit={8} />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Step({ n, title, text, children }: { n: number; title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-surface-2/60 p-3">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <span className="flex size-5 items-center justify-center rounded-full bg-accent/20 text-[11px] font-bold text-blue-300">{n}</span>
        {title}
      </div>
      <div className="flex-1 text-xs text-ink-2">{text}</div>
      {children}
    </div>
  );
}
