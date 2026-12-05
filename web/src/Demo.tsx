import { useEffect, useRef, useState } from "react";
import { useStore, type Store } from "./store";
import { Qr } from "./components";
import { chime, enableSound, goalFx, pop, thud, tick, whoosh } from "./fx";
import { cx } from "./ui/kit";

// Opening screen for the talk: the phone spins onto the stage with the live app inside,
// the pitch lines land one by one, then the QR invites the room in. A clicker (→, PageDown,
// space) steps through; the last step goes to the big screen.

const LINES = ["Maçı izle.", "AI anı yakalar.", "Saniyede tahmin et."];
const CHIPS = ["2022 Dünya Kupası Finali · gerçek veri", "Monad · 400 ms blok", "Cüzdan yok · ücretsiz testnet MON", "Birkaç saniyelik Evet/Hayır tahminleri"];
const PHONE_W = 390, PHONE_H = 844, BEZEL = 12;

function usePhoneScale() {
  const calc = () => Math.min(1, (innerHeight - 90) / (PHONE_H + BEZEL * 2), (innerWidth * 0.42) / (PHONE_W + BEZEL * 2));
  const [k, setK] = useState(calc);
  useEffect(() => {
    const on = () => setK(calc());
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  return k;
}

export function Demo({ store }: { store: Store }) {
  const { match } = store.ctx.config;
  const [phase, setPhase] = useState(0); // 0 waiting, 1 phone, 2 lines, 3 chips, 4 join
  const [spin, setSpin] = useState(0);
  const k = usePhoneScale();
  // A new market opening spins the phone: that is the moment the room should look at it.
  const last = useStore(store, (x) => {
    const m = x.server?.markets.filter((m) => m.phase !== "void").at(-1);
    return m ? { key: m.chainId, team: m.team } : undefined;
  });
  const seen = useRef<string | null>(null);
  const timers = useRef<number[]>([]);
  const joinUrl = import.meta.env.VITE_PUBLIC_URL || `${location.origin}${location.pathname}`;

  const later = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  function play() {
    enableSound();
    setPhase(1);
    whoosh(1.5, 0.4);
    later(1350, thud);
    later(1500, chime);
    later(2300, () => setPhase(2));
    LINES.forEach((_, i) => later(2300 + i * 650, () => tick(1 + i * 0.25)));
    later(2300 + LINES.length * 650 + 300, () => setPhase(3));
    CHIPS.forEach((_, i) => later(2300 + LINES.length * 650 + 300 + i * 180, pop));
    later(2300 + LINES.length * 650 + 1400, () => {
      setPhase(4);
      chime();
    });
  }

  function next() {
    if (phase === 0) play();
    else if (phase < 4) {
      timers.current.forEach(clearTimeout);
      setPhase(4);
    } else location.hash = "#/big";
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) {
        e.preventDefault();
        next();
      }
      if (e.key === "Escape") location.hash = "#/big";
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  // A new opportunity while this screen is up: the phone does a lap and the room hears it.
  useEffect(() => {
    if (!last || phase === 0) return;
    if (seen.current === null) {
      seen.current = last.key;
      return;
    }
    if (seen.current === last.key) return;
    seen.current = last.key;
    setSpin((n) => n + 1);
    whoosh(0.9, 0.3);
    goalFx(match[last.team].color);
  }, [last?.key, phase]);

  return (
    <div className="relative flex h-dvh items-center overflow-hidden bg-page px-[5vw]">
      {/* Stage light in both team colours */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(50% 60% at 72% 45%, ${match.away.color}55, transparent 70%), radial-gradient(45% 55% at 62% 70%, ${match.home.color}33, transparent 70%), radial-gradient(40% 40% at 10% 10%, #2563eb22, transparent 70%)`,
        }}
      />
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:56px_56px] [mask-image:radial-gradient(70%_70%_at_50%_50%,#000,transparent)]" />

      {/* Left: the pitch */}
      <div className="relative z-10 flex-1 pr-[4vw]">
        <div className={cx("mb-6 flex items-center gap-3 transition-opacity duration-700", phase >= 1 ? "opacity-100" : "opacity-0")}>
          <div className="flex size-12 items-center justify-center rounded-xl bg-accent text-2xl font-black text-white shadow-lg shadow-accent/40">T</div>
          <div>
            <div className="text-3xl font-black tracking-tight">Tribün</div>
            <div className="text-sm font-medium text-ink-2">Canlı maç borsası · Monad Testnet</div>
          </div>
        </div>
        <h1 className="text-[clamp(36px,4.6vw,84px)] font-black leading-[1.02] tracking-tight">
          {LINES.map((l, i) => (
            <span
              key={l}
              className={cx("block", phase >= 2 ? "animate-word-in" : "opacity-0", i === 2 && "bg-gradient-to-r from-blue-400 via-sky-300 to-gold bg-clip-text text-transparent")}
              style={{ animationDelay: `${i * 650}ms` }}
            >
              {l}
            </span>
          ))}
        </h1>
        <div className="mt-8 flex max-w-2xl flex-wrap gap-2.5">
          {CHIPS.map((c, i) => (
            <span
              key={c}
              className={cx("rounded-full border border-white/10 bg-white/5 px-4 py-2 text-[clamp(12px,1vw,16px)] font-semibold text-zinc-200 backdrop-blur", phase >= 3 ? "animate-pop-in" : "opacity-0")}
              style={{ animationDelay: `${i * 180}ms`, animationFillMode: "both" }}
            >
              {c}
            </span>
          ))}
        </div>
        <div className={cx("mt-10 flex items-center gap-6", phase >= 4 ? "animate-pop-in" : "opacity-0")}>
          <div className="relative">
            <span aria-hidden className="absolute inset-0 animate-ring rounded-2xl ring-2 ring-accent" />
            <div className="relative rounded-2xl bg-white p-2 shadow-2xl">
              <Qr url={joinUrl} size={132} />
            </div>
          </div>
          <div>
            <div className="text-2xl font-bold">Telefonunu çıkar, katıl</div>
            <div className="mt-1 text-lg font-semibold text-blue-300">{joinUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}</div>
            <div className="mt-2 text-sm text-ink-2">{match.credit}</div>
          </div>
        </div>
      </div>

      {/* Right: the phone */}
      <div className="relative z-10 flex shrink-0 items-center justify-center [perspective:1800px]" style={{ width: (PHONE_W + BEZEL * 2) * k + 40 }}>
        {phase >= 1 && (
          <div style={{ width: (PHONE_W + BEZEL * 2) * k, height: (PHONE_H + BEZEL * 2) * k }} className="relative">
            <div
              aria-hidden
              className="absolute -bottom-10 left-1/2 h-10 w-[80%] -translate-x-1/2 animate-shadow-float rounded-[50%] bg-black blur-2xl"
            />
            <div className="animate-phone-in [transform-style:preserve-3d]" style={{ transformOrigin: "50% 50%" }}>
              <div key={spin} className={cx(spin ? "animate-phone-spin" : "animate-phone-float", "[transform-style:preserve-3d]")} onAnimationEnd={() => spin && setSpin(0)}>
                <div className="[transform-style:preserve-3d]" style={{ transform: `scale(${k})`, transformOrigin: "0 0", width: PHONE_W + BEZEL * 2, height: PHONE_H + BEZEL * 2 }}>
                  <PhoneFrame src={`${location.pathname}#/`} />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {phase === 0 && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-5">
          <button
            autoFocus
            onClick={play}
            className="group relative flex items-center gap-3 rounded-2xl bg-accent px-8 py-5 text-xl font-bold text-white shadow-2xl shadow-accent/40 transition hover:scale-[1.03] hover:bg-accent-strong"
          >
            <span aria-hidden className="absolute inset-0 animate-ring rounded-2xl ring-2 ring-accent" />
            ▶ Sunumu başlat
          </button>
          <div className="text-sm text-ink-2">Ses açılır · ilerlemek için → veya boşluk · Esc: büyük ekran</div>
        </div>
      )}
      {phase === 4 && (
        <button onClick={next} className="absolute bottom-6 right-8 z-20 rounded-lg bg-white/5 px-4 py-2 text-sm font-semibold text-zinc-300 ring-1 ring-white/10 hover:bg-white/10">
          Büyük ekrana geç →
        </button>
      )}
    </div>
  );
}

/** A modern phone: metal rim, side buttons, island, glass glare, and the real app inside. */
function PhoneFrame({ src }: { src: string }) {
  return (
    <div className="relative [transform-style:preserve-3d]" style={{ width: PHONE_W + BEZEL * 2, height: PHONE_H + BEZEL * 2 }}>
      <PhoneBack />
    <div
      className="relative rounded-[62px] [backface-visibility:hidden] bg-gradient-to-br from-zinc-500 via-zinc-800 to-zinc-600 p-[3px] shadow-[0_50px_120px_-20px_rgba(0,0,0,0.9),0_0_0_1px_rgba(255,255,255,0.08)]"
      style={{ width: PHONE_W + BEZEL * 2, height: PHONE_H + BEZEL * 2 }}
    >
      {/* side buttons */}
      <span className="absolute -left-[5px] top-[150px] h-8 w-[5px] rounded-l bg-zinc-600" />
      <span className="absolute -left-[5px] top-[205px] h-16 w-[5px] rounded-l bg-zinc-600" />
      <span className="absolute -left-[5px] top-[285px] h-16 w-[5px] rounded-l bg-zinc-600" />
      <span className="absolute -right-[5px] top-[240px] h-24 w-[5px] rounded-r bg-zinc-600" />
      <div className="relative h-full w-full overflow-hidden rounded-[59px] bg-black" style={{ padding: BEZEL - 3 }}>
        <div className="relative h-full w-full overflow-hidden rounded-[48px] bg-page">
          <div aria-hidden className="flex h-[46px] items-center justify-between px-8 pt-1 text-[15px] font-semibold text-white">
            <span>9:41</span>
            <span className="flex items-center gap-1.5">
              <span className="flex items-end gap-[2px]">
                {[5, 7, 9, 11].map((h) => (
                  <span key={h} className="w-[3px] rounded-sm bg-white" style={{ height: h }} />
                ))}
              </span>
              <span className="ml-1 h-[11px] w-[22px] rounded-[3px] border border-white/60 p-[1.5px]">
                <span className="block h-full w-[80%] rounded-[1px] bg-white" />
              </span>
            </span>
          </div>
          <iframe title="Tribün telefon uygulaması" src={src} width={PHONE_W} height={PHONE_H - 46} className="block border-0" />
          {/* island */}
          <div aria-hidden className="pointer-events-none absolute left-1/2 top-[11px] h-[34px] w-[122px] -translate-x-1/2 rounded-full bg-black" />
          {/* glass glare */}
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[48px]">
            <div className="absolute -inset-y-1/4 left-0 w-1/3 animate-glare bg-gradient-to-r from-transparent via-white/25 to-transparent" />
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}

/** What you see while the phone turns: dark glass, camera island, the mark. */
function PhoneBack() {
  return (
    <div
      aria-hidden
      className="absolute inset-0 rounded-[62px] bg-gradient-to-br from-zinc-600 via-zinc-800 to-zinc-700 p-[3px] [backface-visibility:hidden] [transform:rotateY(180deg)]"
    >
      <div className="relative h-full w-full rounded-[59px] bg-gradient-to-br from-[#1b2a4a] via-[#101826] to-[#0b1220]">
        <div className="absolute left-7 top-7 grid size-[150px] grid-cols-2 gap-3 rounded-[40px] bg-black/40 p-5 ring-1 ring-white/10">
          {[0, 1, 2].map((i) => (
            <span key={i} className="rounded-full bg-gradient-to-br from-zinc-700 to-black ring-4 ring-zinc-800" />
          ))}
          <span className="m-auto size-4 rounded-full bg-amber-100/70" />
        </div>
        <div className="absolute inset-x-0 top-[48%] flex flex-col items-center gap-3">
          <div className="flex size-20 items-center justify-center rounded-3xl bg-accent text-4xl font-black text-white shadow-2xl shadow-accent/50">T</div>
          <div className="text-2xl font-black tracking-tight text-white/80">Tribün</div>
        </div>
      </div>
    </div>
  );
}
