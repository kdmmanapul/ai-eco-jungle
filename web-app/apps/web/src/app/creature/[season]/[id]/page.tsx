import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageShell, Section } from "../../../../lib/page-shell";
import { type CreaturePage, loadCreature, tickText, wholeNumber } from "../../../../lib/public-data";
import { contenderStatusText, speciesTitle } from "../../../../lib/public-words";

type Props = { params: Promise<{ season: string; id: string }> };

async function load(params: Props["params"]): Promise<CreaturePage | null> {
  const { season, id } = await params;
  const seasonNumber = wholeNumber(season, 1);
  const creatureId = wholeNumber(id);
  return seasonNumber === null || creatureId === null ? null : loadCreature(seasonNumber, creatureId);
}

/** A Contender by name; any other animal by its kind. */
function creatureTitle(page: CreaturePage): string {
  if (page.contender) return page.contender.name;
  return page.speciesId ? `A ${speciesTitle(page.speciesId).toLowerCase()}` : "A creature";
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await load(params);
  if (!page) return { title: "Creature not found · EcoFight" };
  const kind = page.speciesId ? speciesTitle(page.speciesId).toLowerCase() : "creature";
  return {
    title: `${creatureTitle(page)} · Season ${page.season.number} · EcoFight`,
    description: page.contender
      ? `${page.contender.name} the ${kind}, a Contender of season ${page.season.number}: ${page.contender.legacyPoints} legacy points.`
      : `The story of a ${kind} in season ${page.season.number} of the jungle.`,
  };
}

const TONE_CLASS = {
  plain: "text-bone-100/85",
  big: "font-semibold text-amber-400",
  bad: "text-ember-500",
  good: "text-leaf-300",
  kapok: "text-glow-400",
} as const;

export default async function CreatureProfile({ params }: Props) {
  const page = await load(params);
  if (!page) notFound();
  const { season, contender, story } = page;
  const winner = contender !== null && season.winnerContenderId === contender.id;

  return (
    <PageShell
      title={creatureTitle(page)}
      kicker={`Season ${season.number}${contender ? " · Contender" : ""}${page.speciesId && contender ? ` · ${speciesTitle(page.speciesId)}` : ""}`}
    >
      {contender && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
          <div>
            <dt className="text-bone-100/60">Standing</dt>
            <dd className="font-semibold text-bone-100">{contenderStatusText(contender, winner)}</dd>
          </div>
          <div>
            <dt className="text-bone-100/60">Legacy points</dt>
            <dd className="font-semibold text-bone-100">{contender.legacyPoints.toLocaleString("en-US")}</dd>
          </div>
          {page.sponsor && (
            <div>
              <dt className="text-bone-100/60">Sponsored by</dt>
              <dd className="font-semibold text-bone-100">{page.sponsor}</dd>
            </div>
          )}
        </dl>
      )}
      <p className="text-sm">
        <Link href={`/season/${season.number}`} className="text-amber-400 hover:underline">
          Season {season.number}
        </Link>
        {season.status !== "ended" && (
          <>
            {" · "}
            <Link href="/" className="text-amber-400 hover:underline">
              Watch it live
            </Link>
          </>
        )}
      </p>

      <Section title="Its story so far">
        {story.length === 0 ? (
          <p className="text-bone-100/70">Nothing notable has happened to it yet.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {story.map((line) => (
              <li key={line.id}>
                <span className="text-xs text-bone-100/50">{tickText(line.tick)}</span>
                <br />
                <span className={TONE_CLASS[line.tone]}>{line.text}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </PageShell>
  );
}
