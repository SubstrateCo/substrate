import {
  externalProviderInfo,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { SettingsList } from "@/components/layout/settings-section";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import {
  assistantActor,
  externalAssistantStatus,
  externalAssistantStatusLabels,
  type ExternalAssistantStatus,
} from "@/lib/external-assistants/status";
import { formatDateTime, formatRelativeTime } from "@/lib/format/date";

const statusTones: Record<ExternalAssistantStatus, TagTone> = {
  off: "default",
  "not-connected": "warning",
  waiting: "working",
  connected: "success",
};

export function ExternalAssistantStatusTag({
  assistant,
}: {
  assistant: Pick<ExternalAssistantConfiguration, "enabled" | "connection">;
}) {
  const status = externalAssistantStatus(assistant);
  return (
    <Tag tone={statusTones[status]} className="shrink-0">
      {externalAssistantStatusLabels[status]}
    </Tag>
  );
}

export function LastSeen({ at }: { at: string | null }) {
  if (!at) return null;
  return (
    <span className="text-xs text-muted-foreground">
      Last contact{" "}
      <time dateTime={at} title={formatDateTime(at)}>
        {formatRelativeTime(at)}
      </time>
    </span>
  );
}

export function AssistantList({
  assistants,
  onOpen,
}: {
  assistants: ExternalAssistantConfiguration[];
  onOpen: (id: string) => void;
}) {
  return (
    <SettingsList label="Your assistants">
      {assistants.map((assistant) => (
        <li key={assistant.id}>
          <Item className="flex-nowrap">
            <ItemMedia>
              <ActorAvatar actor={assistantActor(assistant)} />
            </ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle className="max-w-full wrap-anywhere">{assistant.name}</ItemTitle>
              <ItemDescription className="wrap-anywhere">
                {externalProviderInfo[assistant.provider].label}
                {assistant.label && ` · ${assistant.label}`}
              </ItemDescription>
              <div className="flex flex-wrap items-center gap-2">
                <ExternalAssistantStatusTag assistant={assistant} />
                <LastSeen at={assistant.connection.lastSeenAt} />
              </div>
            </ItemContent>
            <ItemActions>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Manage ${assistant.name}`}
                onClick={() => onOpen(assistant.id)}
              >
                Manage
              </Button>
            </ItemActions>
          </Item>
        </li>
      ))}
    </SettingsList>
  );
}
