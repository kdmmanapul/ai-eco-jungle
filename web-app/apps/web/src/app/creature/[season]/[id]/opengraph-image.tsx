import { loadCreature, wholeNumber } from "../../../../lib/public-data";
import { contenderStatusText, speciesTitle } from "../../../../lib/public-words";
import { SHARE_SIZE, shareImage } from "../../../../lib/share-image";

export const alt = "A creature of the EcoFight jungle";
export const size = SHARE_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ season: string; id: string }> }) {
  const { season, id } = await params;
  const seasonNumber = wholeNumber(season, 1);
  const creatureId = wholeNumber(id);
  const page = seasonNumber === null || creatureId === null ? null : await loadCreature(seasonNumber, creatureId);
  if (!page) return shareImage({ kicker: "EcoFight", title: "A live jungle", lines: [] });
  const kind = page.speciesId ? speciesTitle(page.speciesId) : "Creature";
  const { contender } = page;
  if (!contender)
    return shareImage({ kicker: `Season ${page.season.number}`, title: `A ${kind.toLowerCase()}`, lines: [] });
  const winner = page.season.winnerContenderId === contender.id;
  return shareImage({
    kicker: `Season ${page.season.number} · Contender`,
    title: contender.name,
    lines: [`${kind} · ${contender.legacyPoints} legacy points`, contenderStatusText(contender, winner)],
  });
}
