import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "../../lib/page-shell";
import { loadSeasons, seasonDays } from "../../lib/public-data";
import { dateText, seasonStatusText } from "../../lib/public-words";

export const metadata: Metadata = {
  title: "Seasons · EcoFight",
  description: "Every season of the jungle: who was named, who fell, and who was left standing.",
};

export default async function SeasonsPage() {
  const seasons = await loadSeasons();
  return (
    <PageShell title="Seasons" kicker="EcoFight">
      {seasons.length === 0 ? (
        <p className="text-bone-100/80">The first season has not started yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {seasons.map((s) => (
            <li key={s.id}>
              <Link
                href={`/season/${s.number}`}
                className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-bone-100/10 bg-canopy-900/60 px-4 py-3 hover:border-amber-400/60"
              >
                <span className="text-lg font-semibold text-bone-100">Season {s.number}</span>
                <span className="text-sm text-bone-100/70">
                  {seasonStatusText(s)} · {seasonDays(s.lengthTicks)} jungle days · from {dateText(s.startedAt)}
                  {s.endedAt ? ` to ${dateText(s.endedAt)}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}
