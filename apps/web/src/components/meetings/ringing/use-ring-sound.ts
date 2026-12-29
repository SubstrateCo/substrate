import { useEffect } from "react";

import type { MeetingSoundController } from "@/components/meetings/sounds";
import type { MeetingRing } from "@/components/meetings/sounds/lifecycle";
import { useDisposeOnUnmount } from "@/hooks/lifecycle/use-dispose-on-unmount";

/** Rings while `ring` is pending, and stops when it ends. Incoming rings unlock audio first. */
export function useRingSound(
  sounds: MeetingSoundController | undefined,
  ring: { id: string; expiresAt: string } | undefined,
  direction: MeetingRing["direction"],
) {
  const ringId = ring?.id;
  const expiresAt = ring?.expiresAt;
  // The workspace can outlive the inbox. The outgoing window owns its call-ended cue.
  useDisposeOnUnmount(sounds, (controller) => {
    if (direction === "incoming" && ringId) controller?.setRing(null);
  });
  useEffect(() => {
    if (!sounds) return;
    if (!ringId || !expiresAt) return sounds.setRing(null);
    if (direction === "incoming") void sounds.activate();
    sounds.setRing({ id: ringId, direction, expiresAt: Date.parse(expiresAt) });
  }, [direction, expiresAt, ringId, sounds]);
}
