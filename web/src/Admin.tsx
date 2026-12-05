import { useState } from "react";
import { api, short } from "./chain";
import { useStore, type Store } from "./store";
import { Scorebug } from "./components";

// Operator panel for the demo: start the replay, jump to the next goal, change speed.
export function Admin({ store }: { store: Store }) {
  const s = useStore(store, (x) => x);
  const { config } = store.ctx;
  const [msg, setMsg] = useState("");
  const [token, setToken] = useState(localStorage.getItem("tribun.admin") || "");

  async function control(action: string, value?: unknown) {
    setMsg("…");
    const res = await fetch(api("/control"), {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-token": token },
      body: JSON.stringify({ action, value }),
    });
    const body = await res.json();
    setMsg(res.ok ? "Tamam" : body.error);
  }

  const st = s.server?.status;
  return (
    <div className="admin">
      <div className="admin-bug"><Scorebug match={config.match} server={s.server} store={store} /></div>
      <h2>Demo kontrol</h2>
      {config.adminLocked && (
        <div className="grid">
          <input
            className="token"
            type="password"
            placeholder="Yönetici şifresi"
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              localStorage.setItem("tribun.admin", e.target.value);
            }}
          />
        </div>
      )}
      <div className="grid">
        <button className="primary" onClick={() => control("start")} disabled={st === "live"}>
          {st === "ended" ? "Yeni maç başlat" : "Maçı başlat"}
        </button>
        {st === "live" ? (
          <button onClick={() => control("pause")}>Durdur</button>
        ) : (
          <button onClick={() => control("resume")} disabled={st !== "paused"}>Devam</button>
        )}
        <button onClick={() => control("skip", 20)}>Sonraki golden 20 sn önceye atla</button>
        <button onClick={() => control("new")}>Yeni maç (sıfırla)</button>
      </div>
      <div className="grid">
        {[1, 2, 4, 8, 15, 30, 60, 120].map((v) => (
          <button key={v} className={s.server?.speed === v ? "on" : ""} onClick={() => control("speed", v)}>
            {v === 1 ? "Gerçek hız 1x" : `Hız ${v}x`}
          </button>
        ))}
      </div>
      <div className="grid">
        <button onClick={() => control("bots", true)}>Botlar açık</button>
        <button onClick={() => control("bots", false)}>Botlar kapalı</button>
      </div>
      <p className="hint">{msg}</p>
      <dl className="facts">
        <dt>Ağ</dt>
        <dd>{config.chainName} ({config.chainId})</dd>
        <dt>Kontrat</dt>
        <dd>
          {config.explorer ? (
            <a href={`${config.explorer}/address/${config.address}`} target="_blank" rel="noreferrer">{config.address}</a>
          ) : (
            config.address
          )}
        </dd>
        <dt>Maç</dt>
        <dd>#{s.server?.matchId} · sıradaki olay {s.server?.nextEventMinute ?? "–"}'</dd>
        <dt>Oracle</dt>
        <dd>{short(config.oracle)}</dd>
        <dt>Botlar</dt>
        <dd>{config.bots.length}</dd>
      </dl>
      <p className="hint">
        Ekranlar: <a href="#/">telefon</a> · <a href="#/big">büyük ekran</a>
      </p>
    </div>
  );
}
