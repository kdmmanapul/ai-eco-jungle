import type { PredictorStanding } from "@ecofight/db";
import type { Metadata } from "next";
import Link from "next/link";
import { PageShell, Section } from "../../lib/page-shell";
import { loadLeaderboards } from "../../lib/public-data";
import { creatureHref, speciesTitle } from "../../lib/public-words";

export const metadata: Metadata = {
  title: "Leaderboards · EcoFight",
  description: "The sharpest predictors and the toughest Contenders of the jungle.",
};

function signed(n: number): string {
  return `${n > 0 ? "+" : ""}${n.toLocaleString("en-US")}`;
}

/** Spectators by Seeds gained from predictions. Names are what spectators chose: shown as plain text. */
function Predictors({ rows, empty }: { rows: readonly PredictorStanding[]; empty: string }) {
  if (rows.length === 0) return <p className="text-bone-100/70">{empty}</p>;
  return (
    <ol className="flex flex-col gap-1 text-sm">
      {rows.map((r, i) => (
        <li
          key={r.userId}
          className="flex items-baseline justify-between gap-3 border-b border-bone-100/10 py-2 last:border-b-0"
        >
          <span className="min-w-0 truncate text-bone-100">
            <span className="mr-2 inline-block w-6 text-right text-bone-100/50">{i + 1}</span>
            {r.name}
          </span>
          <span className="shrink-0 text-bone-100/75">
            <span className="font-semibold text-amber-400">{signed(r.netSeeds)} Seeds</span> · {r.stakesWon} right,{" "}
            {r.stakesLost} wrong
          </span>
        </li>
      ))}
    </ol>
  );
}

export default async function LeaderboardPage() {
  const { current, predictorsThisSeason, predictorsAllTime, contendersAllTime } = await loadLeaderboards();
  return (
    <PageShell title="Leaderboards" kicker="EcoFight">
      {current && (
        <Section title={`Predictors this season (season ${current.number})`}>
          <Predictors rows={predictorsThisSeason} empty="No prediction has been decided yet this season." />
        </Section>
      )}
      <Section title="Predictors of all time">
        <Predictors rows={predictorsAllTime} empty="No prediction has been decided yet." />
      </Section>
      <Section title="Contenders by legacy points">
        {contendersAllTime.length === 0 ? (
          <p className="text-bone-100/70">No Contender has been named yet.</p>
        ) : (
          <ol className="flex flex-col gap-1 text-sm">
            {contendersAllTime.map((c, i) => (
              <li key={c.id} className="border-b border-bone-100/10 py-2 last:border-b-0">
                <Link
                  href={creatureHref(c.seasonNumber, c.creatureId)}
                  className="flex items-baseline justify-between gap-3 hover:text-amber-400"
                >
                  <span className="min-w-0 truncate text-bone-100">
                    <span className="mr-2 inline-block w-6 text-right text-bone-100/50">{i + 1}</span>
                    {c.name} <span className="text-bone-100/60">{speciesTitle(c.speciesId)}</span>
                  </span>
                  <span className="shrink-0 text-bone-100/75">
                    <span className="font-semibold text-amber-400">{c.legacyPoints.toLocaleString("en-US")}</span>{" "}
                    legacy · season {c.seasonNumber}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </Section>
      <p className="text-sm text-bone-100/70">
        <Link href="/seasons" className="text-amber-400 hover:underline">
          Every season
        </Link>
      </p>
    </PageShell>
  );
}
