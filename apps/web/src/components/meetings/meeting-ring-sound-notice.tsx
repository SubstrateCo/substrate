import { useSyncExternalStore } from "react";

import type { MeetingSoundController } from "@/components/meetings/sounds";
import { Button } from "@/components/ui/button";

export function MeetingRingSoundNotice({ sounds }: { sounds: MeetingSoundController }) {
  const status = useSyncExternalStore(sounds.subscribe, sounds.getStatus);
  if (status === "ready" || status === "disposed") return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 border-b bg-inset px-4 py-1 text-xs text-muted-foreground"
    >
      <span>
        {status === "unavailable"
          ? "Call sounds are unavailable on this device."
          : "Call sound is blocked. The incoming call is still shown above."}
      </span>
      {status !== "unavailable" && (
        <Button
          variant="link"
          size="xs"
          onClick={() => {
            void sounds.activate();
          }}
        >
          Enable call sound
        </Button>
      )}
    </div>
  );
}
