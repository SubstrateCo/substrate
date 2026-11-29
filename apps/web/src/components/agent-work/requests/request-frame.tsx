import type { ReactNode } from "react";

import { MessageCard, MessageCardBody } from "@/components/messaging/messages/message-card";
import type { LucideIcon } from "lucide-react";

export function RequestFrame({
  inline,
  title,
  icon,
  meta,
  arriving,
  children,
}: {
  inline: boolean;
  title: string;
  icon: LucideIcon;
  meta?: ReactNode;
  arriving: boolean;
  children: ReactNode;
}) {
  if (inline)
    return (
      <section aria-label={title} className="grid min-w-0 gap-4 text-sm">
        {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
        {children}
      </section>
    );
  return (
    <MessageCard icon={icon} tone="attention" title={title} meta={meta} arriving={arriving}>
      <MessageCardBody>{children}</MessageCardBody>
    </MessageCard>
  );
}
