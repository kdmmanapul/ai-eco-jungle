import { loadSeason, wholeNumber } from "../../../lib/public-data";
import { speciesTitle } from "../../../lib/public-words";
import { SHARE_SIZE, shareImage } from "../../../lib/share-image";

export const alt = "An EcoFight season";
export const size = SHARE_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ number: string }> }) {
  const number = wholeNumber((await params).number, 1);
  const page = number === null ? null : await loadSeason(number);
  if (!page) return shareImage({ kicker: "EcoFight", title: "A live jungle", lines: [] });
  const { season, summary } = page;
  const winner = summary.winner;
  return shareImage({
    kicker: season.status === "ended" ? "Season recap" : "Live season",
    title: `Season ${season.number}`,
    lines: winner
      ? [`${winner.name} the ${speciesTitle(winner.speciesId).toLowerCase()} won`, `${summary.drops} drops`]
      : [`${summary.contendersAlive} of ${summary.contendersTotal} Contenders standing`],
  });
}
