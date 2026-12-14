import Link from "next/link";
import { AccountLinks } from "./AccountLinks";
import { VerifyNotice } from "./VerifyNotice";
import { ThemeToggle } from "./ThemeToggle";

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <Link href="/" className={`inline-flex min-h-9 [@media(pointer:coarse)]:min-h-11 items-center font-display text-[35px] leading-none ${className}`}>
      Eregion
    </Link>
  );
}

export function Nav({ active }: { active?: "decks" | "explore" | "collection" | "play" }) {
  return (
    <>
    {/*
      Phones: wordmark and account on one row, the four sections on a second row that runs
      the full width. From sm up everything sits on one line.
    */}
    <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-x-6 border-b border-line pt-3 sm:pt-0">
      <Wordmark />
      <nav className="order-last -mb-px flex w-full gap-7 text-[15px] font-medium sm:order-none sm:mb-0 sm:w-auto sm:gap-8" aria-label="Main">
        <Link
          href="/decks"
          aria-current={active === "decks" ? "page" : undefined}
          className={`inline-flex min-h-9 [@media(pointer:coarse)]:min-h-11 min-w-11 items-center border-b-2 ${active === "decks" ? "border-accent-text" : "border-transparent text-muted"}`}
        >
          Decks
        </Link>
        <Link
          href="/explore"
          aria-current={active === "explore" ? "page" : undefined}
          className={`inline-flex min-h-9 [@media(pointer:coarse)]:min-h-11 min-w-11 items-center border-b-2 ${active === "explore" ? "border-accent-text" : "border-transparent text-muted"}`}
        >
          Explore
        </Link>
        <Link
          href="/collection"
          aria-current={active === "collection" ? "page" : undefined}
          className={`inline-flex min-h-9 [@media(pointer:coarse)]:min-h-11 min-w-11 items-center border-b-2 ${active === "collection" ? "border-accent-text" : "border-transparent text-muted"}`}
        >
          Collection
        </Link>
        <Link
          href="/play"
          aria-current={active === "play" ? "page" : undefined}
          className={`inline-flex min-h-9 [@media(pointer:coarse)]:min-h-11 min-w-11 items-center border-b-2 ${active === "play" ? "border-accent-text" : "border-transparent text-muted"}`}
        >
          Play
        </Link>
      </nav>
      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <ThemeToggle />
        <AccountLinks />
      </div>
    </header>
    <VerifyNotice />
    </>
  );
}
