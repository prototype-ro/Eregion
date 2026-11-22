import Link from "next/link";
import { Nav } from "@/components/Nav";
import { CompareAnyTwo } from "@/components/landing/CompareAnyTwo";
import { KnowWhatYouBuilt } from "@/components/landing/KnowWhatYouBuilt";
import { Reveal } from "@/components/landing/Reveal";
import { SAMPLE_CARDS, SAMPLE_VERSIONS } from "@/components/landing/sample";
import { SharedDecks, type SharedDeck } from "@/components/landing/SharedDecks";
import { StoryHero } from "@/components/landing/StoryHero";
import { backendFetch } from "@/lib/backend";
import "@/components/landing/landing.css";

/** Up to five public decks with a commander and art, newest first, for the shared decks section. None hides it. */
async function sharedDecks(): Promise<SharedDeck[]> {
  try {
    const response = await backendFetch("/api/explore?limit=24&offset=0", { next: { revalidate: 600 } });
    if (!response.ok) return [];
    const decks = (await response.json()) as SharedDeck[];
    return decks.filter((deck) => deck.artUrl && deck.commanderName).slice(0, 5);
  } catch {
    return [];
  }
}

// The closing strip: the sample deck's newest spells, cheapest first.
const newest = SAMPLE_VERSIONS[SAMPLE_VERSIONS.length - 1].cards
  .filter((name) => !/Land/.test(SAMPLE_CARDS[name].type))
  .sort((a, b) => SAMPLE_CARDS[a].mv - SAMPLE_CARDS[b].mv)
  .slice(0, 14);

/**
 * The landing page ("Strata", approved from the mockup in .superpowers/landing-mockup): the opening and the scroll story
 * through a sample deck's versions, then compare, the analysis, shared decks and a closing call to action.
 */
export default async function Home() {
  const decks = await sharedDecks();
  return (
    <div className="shell landing">
      <Nav />
      <main id="main" tabIndex={-1}>
        <StoryHero />
        <Reveal>
          <CompareAnyTwo />
        </Reveal>
        <Reveal>
          <KnowWhatYouBuilt />
        </Reveal>
        <Reveal>
          <SharedDecks decks={decks} />
        </Reveal>
        <Reveal>
          <section className="sec cta" aria-labelledby="cta-title">
            <div className="cta-strip" aria-hidden="true">
              {newest.map((name) => (
                <i key={name} style={{ backgroundImage: `url('${SAMPLE_CARDS[name].art}')` }} />
              ))}
            </div>
            <div className="cta-row">
              <h2 id="cta-title" className="title">
                Your next deck
                <br />
                starts here
              </h2>
              <Link href="/register" className="press inline-flex min-h-11 items-center whitespace-nowrap rounded-full bg-accent px-7 text-base font-bold text-on-accent">
                Start a deck
              </Link>
            </div>
          </section>
        </Reveal>
      </main>
    </div>
  );
}
