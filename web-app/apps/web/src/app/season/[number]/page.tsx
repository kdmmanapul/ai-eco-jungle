import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageShell, Section } from "../../../lib/page-shell";
import { loadSeason, seasonDays, tickText, wholeNumber } from "../../../lib/public-data";
import { contenderStatusText, creatureHref, dateText, seasonStatusText, speciesTitle } from "../../../lib/public-words";

type Props = { params: Promise<{ number: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const number = wholeNumber((await params).number, 1);
  const page = number === null ? null : await loadSeason(number);
  if (!page) return { title: "Season not found · EcoFight" };
  const winner = page.summary.winner;
  return {
    title: `Season ${page.season.number} · EcoFight`,
    description: winner
      ? `${winner.name} the ${speciesTitle(winner.speciesId).toLowerCase()} outlasted ${page.summary.contendersTotal - 1} other Contenders.`
      : `${page.summary.contendersAlive} of ${page.summary.contendersTotal} Contenders still standing in a jungle that runs by itself.`,
  };
}

export default async function SeasonPage({ params }: Props) {
  const number = wholeNumber((await params).number, 1);
  const page = number === null ? null : await loadSeason(number);
  if (!page) notFound();
  const { season, summary, lineup, headlines } = page;
  const winnerId = summary.winner?.id ?? null;
  const facts = [
    ["Status", seasonStatusText(season)],
    ["Started", dateText(season.startedAt)],
    ...(season.endedAt ? [["Ended", dateText(season.endedAt)]] : []),
    ["Length", `${seasonDays(season.lengthTicks)} jungle days`],
    ["Contenders standing", `${summary.contendersAlive} of ${summary.contendersTotal}`],
    ["Drops", summary.drops.toLocaleString("en-US")],
    ["Predictions decided", summary.marketsSettled.toLocaleString("en-US")],
    ["Seeds staked", summary.seedsStaked.toLocaleString("en-US")],
  ];

  return (
    <PageShell title={`Season ${season.number}`} kicker={season.status === "ended" ? "Season recap" : "Live season"}>
      {summary.winner && (
        <p className="rounded-lg border border-amber-400/40 bg-canopy-900/70 px-4 py-3 text-bone-100">
          <span className="font-semibold text-amber-400">{summary.winner.name}</span>, a{" "}
          {speciesTitle(summary.winner.speciesId).toLowerCase()}, was the last Contender standing.
        </p>
      )}
      {season.status !== "ended" && (
        <p>
          <Link href="/" className="font-semibold text-amber-400 hover:underline">
            Watch it live
          </Link>
        </p>
      )}

      <Section title="The season in numbers">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-bone-100/60">{label}</dt>
              <dd className="font-semibold text-bone-100">{value}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Contenders">
        {lineup.length === 0 ? (
          <p className="text-bone-100/70">The Contenders are named in the first minutes of a season.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {lineup.map((c) => (
              <li key={c.id}>
                <Link
                  href={creatureHref(season.number, c.creatureId)}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-lg border border-bone-100/10 bg-canopy-900/60 px-4 py-3 hover:border-amber-400/60"
                >
                  <span className="font-semibold text-bone-100">
                    {c.name} <span className="font-normal text-bone-100/60">{speciesTitle(c.speciesId)}</span>
                  </span>
                  <span className="text-sm text-bone-100/75">
                    {contenderStatusText(c, c.id === winnerId)} · {c.legacyPoints.toLocaleString("en-US")} legacy
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </Section>

      {headlines.length > 0 && (
        <Section title="Old Kapok's latest headlines">
          <ul className="flex flex-col gap-2 text-bone-100/85">
            {headlines.map((h) => (
              <li key={`${h.tick}:${h.headline}`}>
                <span className="text-xs text-bone-100/50">{tickText(h.tick)}</span>
                <br />
                {h.headline}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </PageShell>
  );
}
