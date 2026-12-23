"use client";

/*
 * Watching a game: the same table, opened with a spectator's ticket (POST /api/play/lobbies/{code}/watch). The bridge
 * sends public information only (no hand, no face-down card, no question); what a spectator says reaches the other
 * spectators, and players only when they turn on spectator talk.
 */

import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useCallback } from "react";
import { api } from "@/lib/api";
import { adapterFor, readTableAddress, type TicketAnswer } from "@/lib/play/connect";
import { lobbyPath } from "@/lib/play/lobbyInvite";
import { btn } from "@/lib/ui";

const Table = dynamic(() => import("@/components/play/table/Table"), { ssr: false });

const watchTicket = (code: string) => api<TicketAnswer>(`/api/play/lobbies/${encodeURIComponent(code)}/watch`, { method: "POST" });

function WatchRoute() {
  const { room } = useParams<{ room: string }>();
  const exitHref = lobbyPath(room, false);
  const createAdapter = useCallback(() => {
    const made = adapterFor(readTableAddress(room, new URLSearchParams({ engine: "xmage", lobby: room })), { ticket: watchTicket });
    if (typeof made === "string") throw new Error(made);
    return made;
  }, [room]);
  if (!room) {
    return (
      <main id="main" className="shell flex min-h-screen flex-col items-start justify-center py-24">
        <h1 className="font-display text-[clamp(56px,9vw,120px)] leading-[0.9]">No game here</h1>
        <Link href="/play" className={`${btn.large.secondary} mt-8`}>
          Back
        </Link>
      </main>
    );
  }
  return <Table createAdapter={createAdapter} exitHref={exitHref} />;
}

export default function WatchPage() {
  return (
    <Suspense fallback={null}>
      <WatchRoute />
    </Suspense>
  );
}
