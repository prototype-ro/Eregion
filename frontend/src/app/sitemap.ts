import type { MetadataRoute } from "next";
import { backendFetch } from "@/lib/backend";
import { siteUrl } from "@/lib/siteUrl";

// The deck list is fetched at most once an hour, so new public decks show up without a deploy. The page itself is made
// per request: its links use the address the visitor came in on (lib/siteUrl.ts).
const revalidate = 3600;

interface PublicDeck {
  id: string;
  publishedAt: string;
}

/** The fixed public pages plus the most recently published decks. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = await siteUrl();
  const pages: MetadataRoute.Sitemap = ["", "/explore", "/privacy", "/terms"].map((path) => ({ url: `${base}${path}` }));
  try {
    const response = await backendFetch("/api/explore?limit=100", { next: { revalidate } });
    if (!response.ok) return pages;
    const decks = (await response.json()) as PublicDeck[];
    const commanders = await backendFetch("/api/explore/commanders?minDecks=3", { next: { revalidate } })
      .then((r) => (r.ok ? (r.json() as Promise<Array<{ cardId: string }>>) : []))
      .catch(() => []);
    return [
      ...pages,
      ...decks.map((deck) => ({ url: `${base}/explore/${deck.id}`, lastModified: deck.publishedAt })),
      ...commanders.map((commander) => ({ url: `${base}/commanders/${commander.cardId}` })),
    ];
  } catch {
    // The API is not reachable while the image is built; the next request after start fills the decks in.
    return pages;
  }
}
