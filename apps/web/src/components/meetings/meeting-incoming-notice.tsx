import { PersonAvatar } from "@/components/people/person-avatar";
import { Button } from "@/components/ui/button";
import { PhoneIncoming } from "lucide-react";

export function MeetingIncomingNotice({
  callerName,
  channelName,
  pending,
  busy,
  onAccept,
  onDecline,
}: {
  callerName: string;
  channelName: string;
  pending: boolean;
  busy?: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <section
      role="region"
      aria-label="Incoming meeting call"
      className="flex min-w-0 shrink-0 flex-wrap items-center gap-3 border-b bg-inset px-4 py-3"
    >
      <PersonAvatar name={callerName} size="md" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          <PhoneIncoming aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <span className="truncate">{callerName} is calling</span>
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {channelName} · Private channel meeting
        </p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={pending} onClick={onDecline}>
          Decline
        </Button>
        <Button size="sm" disabled={pending || busy} onClick={onAccept}>
          Review and join
        </Button>
      </div>
    </section>
  );
}
