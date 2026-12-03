import Link from "next/link";
import type { ReactNode } from "react";

// The frame of every public page: a header back to the live jungle, then the page. Server component.
export function PageShell({ title, kicker, children }: { title: string; kicker?: string; children: ReactNode }) {
  return (
    <div className="min-h-full overflow-y-auto bg-ink-900">
      <header className="sticky top-0 z-10 border-b border-bone-100/10 bg-canopy-900/95 backdrop-blur">
        <nav className="mx-auto flex max-w-3xl items-center gap-4 px-4 py-3 text-sm">
          <Link href="/" className="font-semibold text-amber-400">
            EcoFight
          </Link>
          <Link href="/" className="text-bone-100/80 hover:text-bone-100">
            Watch live
          </Link>
          <Link href="/leaderboard" className="text-bone-100/80 hover:text-bone-100">
            Leaderboards
          </Link>
          <Link href="/how-it-works" className="text-bone-100/80 hover:text-bone-100">
            How it works
          </Link>
        </nav>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        {kicker && <p className="text-xs uppercase tracking-widest text-leaf-300">{kicker}</p>}
        <h1 className="mt-1 text-3xl font-semibold text-bone-100">{title}</h1>
        <div className="mt-6 flex flex-col gap-8">{children}</div>
      </main>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold text-amber-400">{title}</h2>
      {children}
    </section>
  );
}

/** "jaguar" -> "Jaguar", "harpy-eagle" -> "Harpy eagle". */
export const speciesName = (id: string): string => {
  const words = id.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
