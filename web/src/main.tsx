import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { loadChain } from "./chain";
import { Store } from "./store";
import { Phone } from "./Phone";
import { BigScreen } from "./BigScreen";
import { Admin } from "./Admin";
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

  if (error) return <div className="loading">Bağlanılamadı: {error}</div>;
  if (!store) return <div className="loading"><b>TRİBÜN</b><span>stadyuma giriliyor…</span></div>;
  if (hash.startsWith("#/big")) return <BigScreen store={store} />;
  if (hash.startsWith("#/admin")) return <Admin store={store} />;
  return <Phone store={store} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
