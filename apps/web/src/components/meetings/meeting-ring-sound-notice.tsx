import { useSyncExternalStore } from "react";

import type { MeetingSoundController, MeetingOutputStatus } from "@/components/meetings/sounds";
import { Button } from "@/components/ui/button";

export function MeetingRingSoundNotice({ sounds }: { sounds: MeetingSoundController }) {
  const status = useSyncExternalStore(sounds.subscribe, sounds.getStatus);
  const output = useSyncExternalStore(sounds.subscribe, sounds.getOutputStatus);
  const outputIssues: Partial<Record<MeetingOutputStatus, string>> = {
    unavailable: "Call sound output is unavailable. Check your system sound settings.",
    unsupported: "Ring speaker selection is unavailable. Using the system default.",
    denied: "Ring speaker access was denied. Using the system default.",
    failed: "Your ring speaker is unavailable. Using the system default.",
  };
  const outputIssue = outputIssues[output];
  if (status === "disposed" || ((status === "ready" || status === "inactive") && !outputIssue))
    return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 border-b bg-inset px-4 py-1 text-xs text-muted-foreground"
    >
      <span>
        {outputIssue ||
          (status === "unavailable"
            ? "Call sounds are unavailable on this device."
            : "Call sound is blocked. The incoming call is still shown above.")}
      </span>
      {status === "blocked" && (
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
