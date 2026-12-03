"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import type { SpendKind } from "../net/world-store";
import { useHud, useUi } from "./context";

// Small pieces every panel uses. Phone first: panels are full width on a phone, a fixed width beside the jungle on a
// wider screen; each one minimises to a chip, and its state is remembered on this device.

export const BUTTON =
  "inline-flex items-center justify-center gap-1.5 rounded-[7px] border border-bone-100/25 bg-bone-100/10 px-2.5 py-1 text-bone-100 hover:bg-bone-100/20 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-bone-100/10";
/** Added to BUTTON for a pressed or chosen one. Marked important: Tailwind orders the colour utilities itself, so without it BUTTON's colours could win. */
export const BUTTON_ON = "border-amber-400! bg-amber-400! text-ink-900! hover:bg-amber-400/90!";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

const PANELS_KEY = "ecofight-panels-v1";

function readPanels(): Record<string, boolean> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PANELS_KEY) ?? "{}");
    if (typeof raw !== "object" || raw === null) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === "boolean") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

function savePanel(id: string, open: boolean): void {
  try {
    localStorage.setItem(PANELS_KEY, JSON.stringify({ ...readPanels(), [id]: open }));
  } catch {
    // a private window: the choice is just not remembered
  }
}

/** Phones start with every panel closed; wider screens open the ones named. */
function startsOpen(id: string, openOnWide: boolean): boolean {
  const saved = readPanels()[id];
  if (saved !== undefined) return saved;
  return openOnWide && window.innerWidth >= 768;
}

export function Panel({
  id,
  title,
  sub,
  openOnWide = false,
  width = "md:w-[270px]",
  className,
  onClose,
  children,
}: {
  id: string;
  title: string;
  sub?: ReactNode;
  openOnWide?: boolean;
  width?: string;
  className?: string;
  /** A close button as well as the minimise one. */
  onClose?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => startsOpen(id, openOnWide));
  const bodyId = `panel-${id}`;
  return (
    <section
      aria-label={title}
      className={cx(
        "pointer-events-auto max-w-full rounded-[10px] border border-bone-100/20 bg-canopy-900/90 shadow-lg backdrop-blur-md",
        open ? cx("w-full", width) : "w-auto",
        className,
      )}
    >
      <header className="flex min-w-0 items-center gap-2 py-1 pr-1 pl-2.5 font-semibold whitespace-nowrap text-amber-400">
        <h2 className="text-[13px]">{title}</h2>
        {sub !== undefined && (
          <span className="min-w-0 overflow-hidden font-normal text-ellipsis text-bone-100/90 tabular-nums">{sub}</span>
        )}
        <span className="ml-auto flex shrink-0 gap-1">
          <button
            type="button"
            className={cx(BUTTON, "px-2 py-0 leading-[20px]")}
            aria-expanded={open}
            aria-controls={bodyId}
            title={open ? "Minimise" : "Open"}
            onClick={() => {
              setOpen(!open);
              savePanel(id, !open);
            }}
          >
            {open ? "–" : "+"}
            <span className="sr-only">{open ? `Minimise ${title}` : `Open ${title}`}</span>
          </button>
          {onClose && (
            <button type="button" className={cx(BUTTON, "px-2 py-0 leading-[20px]")} title="Close" onClick={onClose}>
              ×<span className="sr-only">Close {title}</span>
            </button>
          )}
        </span>
      </header>
      {open && (
        <div id={bodyId} className="max-h-[38vh] overflow-y-auto px-2.5 pt-0.5 pb-2.5 md:max-h-[60vh]">
          {children}
        </div>
      )}
    </section>
  );
}

export function SeedIcon({ size = 16 }: { size?: number }) {
  return <img alt="" src="/assets/ui/seed-coin.svg" width={size} height={size} className="inline-block shrink-0" />;
}

/** A need or reserve as a bar, 0 to 100. */
export function Bar({ label, value, tone }: { label: string; value: number; tone: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div>
      <div className="flex justify-between text-[12px] opacity-90">
        <span>{label}</span>
        <span className="tabular-nums">{v}</span>
      </div>
      <div className="mt-px mb-1.5 h-1.5 overflow-hidden rounded bg-bone-100/15" aria-hidden="true">
        <i className={cx("block h-full", tone)} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

/** What guests see in place of the controls that spend Seeds. */
export function GuestPrompt() {
  return (
    <p className="mt-2 rounded-md bg-bone-100/10 px-2 py-1.5 text-[12px]">
      <Link className="font-semibold text-amber-400 underline" href="/sign-up">
        Create an account to use Seeds
      </Link>{" "}
      <span className="opacity-80">
        or{" "}
        <Link className="underline" href="/sign-in">
          sign in
        </Link>
        . Guests can watch everything.
      </span>
    </p>
  );
}

/** Why spending is off right now, or the outcome of the last spend from this panel. */
export function SpendNotes({ kind, why }: { kind: SpendKind; why: string | null }) {
  const notices = useUi("notices").filter((n) => n.kind === kind);
  const { session } = useHud();
  return (
    <>
      {why && why !== "Create an account to use Seeds." && <p className="mt-1.5 text-[12px] opacity-75">{why}</p>}
      {notices.map((n) => (
        <p
          key={n.id}
          role={n.tone === "bad" ? "alert" : "status"}
          className={cx(
            "mt-1.5 flex items-start gap-2 rounded-md px-2 py-1 text-[12px]",
            n.tone === "bad" ? "bg-ember-500/25" : "bg-glow-400/15",
          )}
        >
          <span className="flex-1">{n.text}</span>
          <button
            type="button"
            className="opacity-70 hover:opacity-100"
            onClick={() => session.store.dismiss(n.id)}
            aria-label="Dismiss"
          >
            ×
          </button>
        </p>
      ))}
    </>
  );
}

/** The browser's clock, ticking once a second, for countdowns. */
export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}
