import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import {
  externalAssistantStatus,
  externalAssistantStatusLabels,
  type ExternalAssistantStatus,
} from "@/lib/external-assistants/status";
import { Check, Hourglass, ListTodo, PowerOff, Unplug, type LucideIcon } from "lucide-react";

type StatusLook = { tone: TagTone; icon: LucideIcon };

/** Each status has its own icon, so colour is never the only signal. */
const statusLooks: Record<ExternalAssistantStatus, StatusLook> = {
  off: { tone: "default", icon: PowerOff },
  "not-connected": { tone: "warning", icon: Unplug },
  waiting: { tone: "default", icon: Hourglass },
  "setup-incomplete": { tone: "default", icon: ListTodo },
  connected: { tone: "success", icon: Check },
};

type StatusSource = Pick<
  ExternalAssistantConfiguration,
  "provider" | "enabled" | "verifiedAt" | "connection"
>;

export function AssistantStatusTag({ assistant }: { assistant: StatusSource }) {
  const status = externalAssistantStatus(assistant);
  const { tone, icon: Icon } = statusLooks[status];
  return (
    <Tag tone={tone} icon={<Icon aria-hidden="true" className="size-3" />} className="shrink-0">
      {externalAssistantStatusLabels[status]}
    </Tag>
  );
}

/**
 * The status beside an assistant's name in a list row. Connected is the usual state and shows
 * nothing, as an idle agent shows nothing.
 */
export function AssistantStatusIcon({ assistant }: { assistant: StatusSource }) {
  const status = externalAssistantStatus(assistant);
  if (status === "connected") return null;
  const label = externalAssistantStatusLabels[status];
  const Icon = statusLooks[status].icon;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="ml-auto inline-flex shrink-0 text-muted-foreground"
    >
      <Icon aria-hidden="true" className="size-3.5" />
    </span>
  );
}
