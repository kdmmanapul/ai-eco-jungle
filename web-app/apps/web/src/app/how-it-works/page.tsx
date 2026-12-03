import type { Metadata } from "next";
import Link from "next/link";
import { PageShell, Section } from "../../lib/page-shell";

export const metadata: Metadata = {
  title: "How it works · EcoFight",
  description:
    "A jungle that runs by itself. Watch twelve Contenders try to outlast a season, predict with free Seeds, and drop help into the wild.",
};

// Plain text on purpose: this page is the summary of the rules for spectators (canon sections 4 to 7).
export default function HowItWorksPage() {
  return (
    <PageShell title="How the jungle works" kicker="EcoFight">
      <Section title="A jungle that runs by itself">
        <p className="leading-relaxed text-bone-100/85">
          Every animal decides for itself, day and night: where to graze, when to drink, what to hunt and what to run
          from. Nobody steers them, and the jungle never pauses. Everyone watching sees the same jungle at the same
          moment.
        </p>
      </Section>
      <Section title="Seasons and Contenders">
        <p className="leading-relaxed text-bone-100/85">
          A season lasts five real days, which is 300 days in the jungle. Twelve animals are named Contenders. In the
          final hours The Flood rises and drives everything to high ground; the last Contender standing wins the season.
          Then a new jungle grows from a new seed.
        </p>
      </Section>
      <Section title="Seeds">
        <p className="leading-relaxed text-bone-100/85">
          Seeds are a free play currency. An account starts with 500, the daily claim adds 100 or more, and watching
          earns a few more. Seeds cannot be bought, sold or exchanged for anything outside the game.
        </p>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-bone-100/85">
          <li>
            <strong className="text-bone-100">Predict.</strong> Stake 10 to 1,000 Seeds on what happens next: who
            survives the night, who falls next, whether a species grows, who wins the season. Every stake joins one
            pool; when the answer is known, those who were right share the pool in proportion to their stake, after 5%
            is removed.
          </li>
          <li>
            <strong className="text-bone-100">Drop an item.</strong> Send a first-aid kit, water, food, camouflage,
            rain, smoke or even a hornet nest into the jungle. It falls a little later and the first animal to reach it
            claims it, whoever you meant it for.
          </li>
          <li>
            <strong className="text-bone-100">Vote.</strong> Once a jungle day, Old Kapok offers three events. Your vote
            is free; Seeds can add weight to it.
          </li>
          <li>
            <strong className="text-bone-100">Sponsor.</strong> Put your name on one animal and hear about everything
            that happens to it.
          </li>
        </ul>
      </Section>
      <Section title="Old Kapok">
        <p className="leading-relaxed text-bone-100/85">
          The ancient tree at the heart of the jungle narrates what happens and sometimes stirs things up with an event
          from a fixed list. He can describe the jungle; he cannot change an animal or a single Seed.
        </p>
      </Section>
      <p>
        <Link href="/" className="rounded-lg bg-amber-400 px-4 py-2 font-semibold text-ink-900">
          Watch the jungle
        </Link>
      </p>
    </PageShell>
  );
}
