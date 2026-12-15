import { useState } from "react";

import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { ItemButton } from "@/components/layout/item-button";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { Check } from "lucide-react";

export type RecentShareChannel = {
  organizationId: string;
  organizationName: string;
  conversationId: string;
  name: string;
  private: boolean;
  external: boolean;
};

export function RecentChannels({
  channels,
  loading,
  failed,
  disabled,
  workspaceId,
  conversationId,
  onSelect,
  onRetry,
}: {
  channels: RecentShareChannel[];
  loading: boolean;
  failed: boolean;
  disabled: boolean;
  workspaceId: string;
  conversationId: string;
  onSelect: (channel: RecentShareChannel) => void;
  onRetry: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!loading && !failed && !channels.length) return null;
  return (
    <section className="space-y-2" aria-labelledby="recent-share-channels">
      <Heading level={2} variant="label" id="recent-share-channels">
        Recent channels
      </Heading>
      {failed && (
        <ErrorState
          variant="compact"
          title="Couldn’t load recent channels"
          description="You can still choose a workspace and conversation above."
          onRetry={onRetry}
        />
      )}
      {!failed && loading && (
        <LoadingState variant="compact" rows={2} label="Loading recent channels" />
      )}
      {!failed && !loading && (
        <ul className="space-y-0.5">
          {(expanded ? channels : channels.slice(0, 3)).map((channel) => (
            <li key={`${channel.organizationId}:${channel.conversationId}`}>
              <ItemButton
                size="xs"
                aria-label={`Choose ${channel.name} in ${channel.organizationName}`}
                aria-pressed={
                  workspaceId === channel.organizationId &&
                  conversationId === channel.conversationId
                }
                disabled={disabled}
                onClick={() => onSelect(channel)}
              >
                <ConversationKindIcon
                  kind="channel"
                  private={channel.private}
                  className="size-4 shrink-0"
                />
                <ItemContent>
                  <ItemTitle>{channel.name}</ItemTitle>
                  <ItemDescription>
                    {channel.organizationName}
                    {channel.external ? " · External" : ""}
                  </ItemDescription>
                </ItemContent>
                {workspaceId === channel.organizationId &&
                  conversationId === channel.conversationId && (
                    <Check aria-hidden="true" className="size-4 shrink-0" />
                  )}
              </ItemButton>
            </li>
          ))}
        </ul>
      )}
      {!failed && !loading && channels.length > 3 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show fewer" : "Show all recent channels"}
        </Button>
      )}
    </section>
  );
}
