/**
 * The picture of a card's back face, or null when there is none to show. Scryfall keeps a double-faced card's back
 * at its front picture's address with /front/ changed to /back/, for every printing, so only a flag from the catalog
 * is needed. A player's own art (an /api/custom-printings/ address) has no back.
 */
export function backImage(front: string, hasBackFace: boolean | undefined): string | null {
  if (!hasBackFace || !front.startsWith("https://cards.scryfall.io/") || !front.includes("/front/")) return null;
  return front.replace("/front/", "/back/");
}
