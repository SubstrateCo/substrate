import { ContentNotice } from "@/components/feedback/content-notice";
import { Button } from "@/components/ui/button";
import { VideoOff } from "lucide-react";

export function MeetingEnded({
  removed,
  idle,
  onClose,
}: {
  removed: boolean;
  idle?: boolean;
  onClose: () => void;
}) {
  let title = removed ? "You were removed from this meeting" : "This meeting has ended";
  let description = removed
    ? "Your microphone, camera, and screen sharing have stopped. Channel access is checked separately."
    : "Your conversation and shared messages are still available in the channel.";
  if (idle) {
    title = "You left this idle meeting";
    description =
      "Nobody spoke for a while, so you left automatically. Your microphone, camera, and screen sharing have stopped.";
  }
  return (
    <ContentNotice
      icon={VideoOff}
      title={title}
      description={description}
      action={
        <Button variant="outline" onClick={onClose}>
          Back to channel
        </Button>
      }
    />
  );
}
