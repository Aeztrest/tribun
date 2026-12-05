import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";

// Small component kit on Tailwind: every screen is built from these so spacing, radii,
// colours and states stay consistent.

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx("rounded-xl border border-line bg-surface", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-zinc-100">{title}</div>
        {sub && <div className="truncate text-xs text-ink-2">{sub}</div>}
      </div>
      {right}
    </div>
  );
}

type Variant = "primary" | "secondary" | "ghost" | "gold" | "danger" | "buy" | "sell" | "buySoft" | "sellSoft";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-white hover:bg-accent-strong",
  secondary: "bg-surface-2 text-zinc-100 ring-1 ring-inset ring-line hover:bg-[#2a3749]",
  buy: "bg-up text-white hover:brightness-110",
  sell: "bg-down text-white hover:brightness-110",
  buySoft: "bg-up/15 text-up hover:bg-up hover:text-white",
  sellSoft: "bg-down/15 text-down hover:bg-down hover:text-white",
  ghost: "text-zinc-400 hover:bg-white/5 hover:text-zinc-100",
  gold: "bg-gold text-zinc-950 hover:bg-amber-300",
  danger: "text-down ring-1 ring-inset ring-down/30 hover:bg-down/10",
};
const SIZES = { sm: "h-8 px-3 text-xs", md: "h-10 px-4 text-sm", lg: "h-12 px-5 text-[15px]" };

export function Button({
  variant = "secondary",
  size = "md",
  block,
  className,
  children,
  ...rest
}: { variant?: Variant; size?: keyof typeof SIZES; block?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100",
        VARIANTS[variant],
        SIZES[size],
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

type Tone = "neutral" | "accent" | "monad" | "up" | "down" | "gold" | "live";
const TONES: Record<Tone, string> = {
  neutral: "bg-white/5 text-zinc-400 ring-white/10",
  accent: "bg-accent/15 text-blue-300 ring-accent/30",
  monad: "bg-monad/15 text-violet-300 ring-monad/30",
  up: "bg-up/10 text-up ring-up/25",
  down: "bg-down/10 text-down ring-down/25",
  gold: "bg-gold/10 text-gold ring-gold/25",
  live: "bg-down/15 text-rose-300 ring-down/30",
};

export function Badge({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset", TONES[tone], className)}>
      {children}
    </span>
  );
}

export function LiveDot() {
  return <span className="inline-block size-1.5 rounded-full bg-down animate-live" />;
}

export function Change({ pct, className }: { pct: number; className?: string }) {
  const up = pct >= 0;
  return (
    <span className={cx("text-xs font-semibold tabular-nums", up ? "text-up" : "text-down", className)}>
      {up ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={cx("flex gap-1 rounded-lg bg-surface-2 p-1", className)}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          onClick={() => onChange(o.value)}
          className={cx(
            "flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition",
            o.value === value ? "bg-[#33425a] text-white" : "text-ink-2 hover:text-zinc-100",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, sub, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cx("min-w-0", className)}>
      <div className="text-[11px] font-medium uppercase tracking-wider text-ink-2">{label}</div>
      <div className="mt-0.5 truncate text-lg font-semibold tabular-nums text-zinc-100">{value}</div>
      {sub && <div className="text-xs text-ink-2">{sub}</div>}
    </div>
  );
}

export function Sheet({ onClose, children, accent, label }: { onClose: () => void; children: ReactNode; accent?: string; label: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !panel.current) return;
      const f = [...panel.current.querySelectorAll<HTMLElement>("button:not(:disabled),a,input")];
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      back?.focus?.();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm animate-fade-in" onClick={onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="w-full max-w-md rounded-t-2xl outline-none border-t border-line bg-surface px-4 pb-[calc(20px+env(safe-area-inset-bottom))] pt-2 shadow-2xl animate-sheet-up"
        style={accent ? { boxShadow: `0 -1px 0 ${accent}` } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15" />
        {children}
      </div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-6 py-10 text-center">
      <div className="text-sm font-semibold text-zinc-300">{title}</div>
      {children && <div className="mt-1 text-xs text-ink-2">{children}</div>}
    </div>
  );
}

/** Underlined tabs (category bar / order side). `tone` colours the active tab. */
export function Tabs<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode; tone?: "up" | "down" }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={cx("flex gap-5 border-b border-line", className)}>
      {options.map((o) => {
        const on = o.value === value;
        const color = o.tone === "up" ? "text-up border-up" : o.tone === "down" ? "text-down border-down" : "text-zinc-50 border-zinc-50";
        return (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            className={cx("-mb-px border-b-2 pb-2 pt-1 text-sm font-semibold transition", on ? color : "border-transparent text-ink-2 hover:text-zinc-200")}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
