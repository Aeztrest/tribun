import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { loadChain } from "./chain";
import { Store } from "./store";
import { Phone } from "./Phone";
import { BigScreen } from "./BigScreen";
import { Admin } from "./Admin";
import { Demo } from "./Demo";
import "./styles.css";
import "@fontsource/bebas-neue/400.css";
import "@fontsource-variable/inter";

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

// Boot once (StrictMode runs effects twice in development).
let boot: Promise<Store> | null = null;
const getStore = () =>
  (boot ??= loadChain().then(async (ctx) => {
    const s = new Store(ctx);
    await s.start();
    return s;
  }));

function App() {
  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hash = useHash();

  useEffect(() => {
    getStore()
      .then(setStore)
      .catch((e) => setError(String(e?.message || e)));
  }, []);

  if (error)
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-2 px-6 text-center">
        <div className="text-lg font-bold">Sunucuya bağlanılamadı</div>
        <div className="max-w-sm text-sm text-ink-2">{error}</div>
        <div className="text-xs text-zinc-600">Sunucu uykudaysa 30 sn içinde uyanır; sayfayı yenileyin.</div>
      </div>
    );
  if (!store)
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3">
        <div className="flex size-12 animate-pulse items-center justify-center rounded-2xl bg-accent text-xl font-black text-white">T</div>
        <div className="text-sm text-ink-2">Tribün yükleniyor…</div>
      </div>
    );
  if (hash.startsWith("#/big")) return <BigScreen store={store} />;
  if (hash.startsWith("#/admin")) return <Admin store={store} />;
  if (hash.startsWith("#/demo")) return <Demo store={store} />;
  return <Phone store={store} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
