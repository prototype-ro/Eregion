import type { Metadata } from "next";
import Link from "next/link";
import { Nav } from "@/components/Nav";
import { t, type CopyKey } from "@/lib/play/copy";
import { btn } from "@/lib/ui";

export const metadata: Metadata = { title: "How the table works" };

/** The guide's sections, in the order a new player meets them. Each is a `help.{name}.title` and `.body` in the copy file. */
const GROUPS: { title: string; sections: string[] }[] = [
  { title: "Getting to a table", sections: ["start", "customArt", "unsupported", "phone"] },
  { title: "Your move", sections: ["priority", "passing", "casting", "mana", "stack", "combat"] },
  { title: "The table", sections: ["cardView", "zones", "commander", "fairPlay", "rules"] },
  { title: "Coming and going", sections: ["reconnect", "leaving"] },
];

/** Only the shortcuts the table has today. The steps of a turn pass by themselves: there are no keys for them. */
const SHORTCUTS: { keys: string; does: string }[] = [
  { keys: "Space", does: t("help.shortcut.main") },
  { keys: "E", does: t("help.shortcut.endTurn") },
  { keys: "H", does: t("help.shortcut.hold") },
  { keys: "Enter", does: t("help.shortcut.confirmEnter") },
  { keys: "Esc", does: t("help.shortcut.esc") },
];

export default function PlayHelpPage() {
  return (
    <div className="shell">
      <Nav active="play" />

      <main id="main" tabIndex={-1} className="pb-24">
        <p className="pt-12">
          <Link href="/play" className="text-[13px] text-muted hover:text-ink">
            Play
          </Link>
        </p>
        <h1 className="pt-3 pb-4 font-display text-[clamp(52px,9vw,132px)] leading-[0.9]">{t("help.title")}</h1>
        <p className="max-w-[60ch] pb-12 text-[17px] text-muted">{t("help.intro")}</p>

        <div className="flex flex-col gap-14">
          {GROUPS.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <h2 className="border-b border-line pb-3 font-display text-[40px] leading-none">{group.title}</h2>
              <dl className="grid gap-x-10 gap-y-7 pt-7 sm:grid-cols-2 xl:grid-cols-3">
                {group.sections.map((name) => (
                  <div key={name}>
                    <dt className="text-[17px] font-semibold">{t(`help.${name}.title` as CopyKey)}</dt>
                    <dd className="mt-1.5 max-w-[46ch] text-[15px] leading-relaxed text-muted">{t(`help.${name}.body` as CopyKey)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}

          <section aria-labelledby="help-shortcuts">
            <h2 id="help-shortcuts" className="border-b border-line pb-3 font-display text-[40px] leading-none">
              {t("help.shortcuts.title")}
            </h2>
            <dl className="flex flex-col pt-3">
              {SHORTCUTS.map((shortcut) => (
                <div key={shortcut.keys} className="flex items-center gap-5 border-b border-line py-3.5">
                  <dt className="w-24 flex-none">
                    <kbd className="inline-flex min-h-9 min-w-14 items-center justify-center rounded-full border border-line px-3.5 font-mono text-[13px] text-ink">{shortcut.keys}</kbd>
                  </dt>
                  <dd className="text-[15px]">{shortcut.does}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section aria-labelledby="help-fan" className="rounded-card border border-line p-6 sm:p-8">
            <h2 id="help-fan" className="text-[17px] font-semibold">
              {t("help.fanContent.title")}
            </h2>
            <p className="mt-1.5 max-w-[70ch] text-[15px] leading-relaxed text-muted">{t("help.fanContent.body")}</p>
          </section>

          <div>
            <Link href="/play" className={btn.large.secondary}>
              {t("lobby.closed.back")}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
