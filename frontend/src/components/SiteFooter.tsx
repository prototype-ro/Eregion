import Link from "next/link";
import { BackToTop } from "@/components/BackToTop";
import { SITE } from "@/lib/site";

const link = "inline-flex min-h-9 items-center hover:text-accent-text [@media(pointer:coarse)]:min-h-11";

/**
 * On every page. The first legal paragraph is the notice Wizards of the Coast's Fan Content Policy asks for, in its own
 * words; the second credits Scryfall, where the card data, images and prices come from.
 */
export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line">
      <div className="shell grid gap-11 pt-14 pb-9 text-[13px] leading-relaxed text-muted">
        <div className="grid items-start gap-10 md:grid-cols-[minmax(0,1fr)_auto]">
          <div>
            <Link href="/" className="font-display text-[44px] leading-none text-ink">
              {SITE.name}
            </Link>
            <p className="mt-2.5 text-[15px]">Version history for Commander decks.</p>
          </div>
          <nav aria-label="Site" className="grid grid-cols-2 gap-x-16 gap-y-1 text-[15px] text-ink">
            <Link href="/explore" className={link}>
              Explore
            </Link>
            <Link href="/privacy" className={link}>
              Privacy
            </Link>
            <Link href="/register" className={link}>
              Start a deck
            </Link>
            <Link href="/terms" className={link}>
              Terms
            </Link>
            <Link href="/login" className={link}>
              Sign in
            </Link>
            {SITE.contactEmail ? (
              <a href={`mailto:${SITE.contactEmail}`} className={link}>
                Contact
              </a>
            ) : (
              <span />
            )}
            {SITE.donateUrl && (
              <a href={SITE.donateUrl} rel="noopener" className={link}>
                Support {SITE.name}
              </a>
            )}
          </nav>
        </div>
        <div className="flex max-w-[900px] flex-col gap-2">
          <p>
            {SITE.name} is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are
            property of Wizards of the Coast. &copy;Wizards of the Coast LLC.
          </p>
          <p>
            Card data, images and prices come from{" "}
            <a href="https://scryfall.com" className="text-accent-text underline underline-offset-2" rel="noopener">
              Scryfall
            </a>
            . Card art belongs to its artists and Wizards of the Coast. Prices are estimates in US dollars.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
          <span>
            &copy; {new Date().getFullYear()} {SITE.name}
          </span>
          <BackToTop />
        </div>
      </div>
    </footer>
  );
}
