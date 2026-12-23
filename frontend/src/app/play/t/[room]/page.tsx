"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useMemo } from "react";
import { TableLookPanel } from "@/components/play/look/TableLookPanel";
import { api } from "@/lib/api";
import { adapterFor, readTableAddress, type TicketAnswer } from "@/lib/play/connect";
import { fakeUser } from "@/lib/play/fakeUser";
import { storedLooks } from "@/lib/play/looks";
import { resolvedUrls } from "@/lib/play/looksFake";
import { withMockSocial } from "@/lib/play/social/mockSocial";
import { lobbyPath } from "@/lib/play/lobbyInvite";
import { btn } from "@/lib/ui";

// three.js and the table only load in the browser, and only on this route.
const Table = dynamic(() => import("@/components/play/table/Table"), { ssr: false });

/** A ticket for the bridge, with the bridge's current address: the room of a real table is its lobby code. */
const ticket = (code: string) => api<TicketAnswer>(`/api/play/lobbies/${encodeURIComponent(code)}/ticket`, { method: "POST" });

function TableRoute() {
  const { room } = useParams<{ room: string }>();
  const search = useSearchParams();
  const query = search.toString();
  const address = useMemo(() => readTableAddress(room, new URLSearchParams(query)), [room, query]);
  const exitHref = address.lobby ? lobbyPath(address.lobby, address.mock) : address.mock ? "/play?mock=1" : "/play";

  // The table makes its own adapter when it mounts and closes it when it leaves, so this only says how.
  const problem = useMemo(() => {
    const made = adapterFor(address, { ticket });
    if (typeof made === "string") return made;
    made.close();
    return null;
  }, [address]);
  const createAdapter = useCallback(() => {
    // On a practice table the local seat wears the look the player set as their default, when they set one.
    const looks = address.mock ? storedLooks(fakeUser().id) : null;
    const mine = looks ? resolvedUrls(looks, null) : null;
    const made = adapterFor(address, { youLook: mine && (mine.sleeve || mine.playmat) ? mine : undefined, ticket });
    if (typeof made === "string") throw new Error(made);
    // The practice table answers the social channel (talk, pointers, rematch) itself: the mock engine knows nothing of it.
    return address.mock ? withMockSocial(made) : made;
  }, [address]);
  const lookPanel = useCallback((close: () => void) => <TableLookPanel mock={address.mock} inGame onClose={close} />, [address.mock]);

  if (problem) {
    return (
      <main id="main" className="shell flex min-h-screen flex-col items-start justify-center py-24">
        <h1 className="font-display text-[clamp(56px,9vw,120px)] leading-[0.9]">No table yet</h1>
        <p className="max-w-[60ch] pt-6 pb-8 text-[17px] text-muted">{problem} The lobby is still there, and a practice table runs in this browser alone.</p>
        <div className="flex flex-wrap gap-3">
          <Link href={`/play/t/${encodeURIComponent(room)}?mock=1&seats=${address.seats}${address.lobby ? `&lobby=${encodeURIComponent(address.lobby)}` : ""}`} className={btn.large.primary}>
            Open a practice table
          </Link>
          <Link href={exitHref} className={btn.large.secondary}>
            Back
          </Link>
        </div>
      </main>
    );
  }
  return <Table createAdapter={createAdapter} exitHref={exitHref} lookPanel={lookPanel} />;
}

export default function TablePage() {
  return (
    <Suspense fallback={null}>
      <TableRoute />
    </Suspense>
  );
}
