import { Link } from "@tanstack/react-router";

import { InboxDetail } from "../inbox-detail";
import type { Notification } from "../notification-item";
import { NotificationGroupEvents } from "./notification-group-events";
import { RecordSection } from "@/components/layout/record-section";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, Check, Mail } from "lucide-react";

export function InboxUpdateDetail({
  item,
  onBack,
  onRead,
  pending,
}: {
  item: Notification;
  onBack: () => void;
  onRead: (read: boolean) => void;
  pending: boolean;
}) {
  let body;
  if ((item.count ?? 0) > 1)
    body = (
      <RecordSection title="Updates in this group" count={item.count}>
        <NotificationGroupEvents groupKey={item.id} onOpen={() => onRead(true)} />
      </RecordSection>
    );
  else if (item.excerpt)
    body = (
      <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">{item.excerpt}</p>
    );
  return (
    <InboxDetail
      title={item.source.kind === "record" ? item.title : item.source.name}
      label={item.source.kind === "record" ? "Assignment" : "Conversation"}
      context={item.actorName}
      onBack={onBack}
    >
      {body}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link {...item.link}>
            Open {item.source.kind === "record" ? "record" : "conversation"}{" "}
            <ArrowUpRight aria-hidden="true" />
          </Link>
        </Button>
        <Button variant="ghost" size="sm" disabled={pending} onClick={() => onRead(!item.read)}>
          {item.read ? <Mail aria-hidden="true" /> : <Check aria-hidden="true" />}
          Mark as {item.read ? "unread" : "read"}
        </Button>
      </div>
    </InboxDetail>
  );
}
