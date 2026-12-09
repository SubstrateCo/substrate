import { useEffect } from "react";

import type { MeetingSoundController } from "@/components/meetings/sounds";

/** Rings while `ring` is pending, and stops when it ends. Incoming rings unlock audio first. */
export function useRingSound(
  sounds: MeetingSoundController | undefined,
  ring: { id: string; expiresAt: string } | undefined,
  direction: "incoming" | "outgoing",
) {
  const ringId = ring?.id;
  const expiresAt = ring?.expiresAt;
  useEffect(() => {
    if (!sounds) return;
    if (!ringId || !expiresAt) {
      sounds.setRing(null);
      return;
    }
    if (direction === "incoming") void sounds.activate();
    sounds.setRing({ id: ringId, direction, expiresAt: Date.parse(expiresAt) });
  }, [direction, expiresAt, ringId, sounds]);
}
