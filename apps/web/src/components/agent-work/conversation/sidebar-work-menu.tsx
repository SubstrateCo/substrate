import { hiddenConversation } from "@substrate/contracts/agent-work";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import type { MenuKit } from "@/components/layout/actions/menu-kit";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
import { workSubject } from "@/lib/agent-work/work-console";
import { conversationTextLabel } from "@/lib/messaging/conversations";
import { agentLink, messageLink, type RecordLink } from "@/lib/navigation/record-links";
import { agentActivityOptions } from "@/queries/agent-work/server";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { ArrowUpRight, Hash, MessageSquare } from "lucide-react";

type WorkLocation = {
  key: string;
  label: string;
  link?: RecordLink;
  activity?: string | null;
  channel?: boolean;
};

/** Mounted only in an open menu, and only for an agent owned by this viewer. */
export function SidebarWorkMenu({ agentId, kit }: { agentId: string; kit: MenuKit }) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const query = useInfiniteQuery(agentActivityOptions(userId, organizationId, agentId));
  const conversations = useQuery(conversationsQueryOptions(organizationId)).data ?? [];
  // Current work belongs to the first page and is independent of history pagination.
  const activity = query.data?.pages[0];
  const sessions = new Map(activity?.sessions.map((session) => [session.id, session]));
  const seen = new Set<string>();
  const locations = (activity?.currentTurns ?? [])
    .filter((turn) => isWorkingTurn(turn))
    .flatMap<WorkLocation>((turn) => {
      const session = sessions.get(turn.sessionId);
      const place = session?.destination ?? session?.origin;
      const key = place ? `${place.conversationId}:${place.threadId ?? ""}` : turn.id;
      if (seen.has(key)) return [];
      seen.add(key);
      const conversation = conversations.find((entry) => entry.id === place?.conversationId);
      if (!turn.placeVisible || (session && !session.placeVisible) || (place && !conversation))
        return [{ key, label: hiddenConversation }];
      if (!place || !conversation)
        return [
          {
            key,
            label: workSubject(activity?.subjects[turn.id], session),
            link: agentLink(organizationId, agentId, { view: "work", turnId: turn.id }),
            activity: turn.activity,
          },
        ];
      const subject =
        place.threadId && (activity?.subjects[place.threadId] ?? activity?.subjects[turn.id]);
      return [
        {
          key,
          label: `${conversationTextLabel(conversation)}${place.threadId ? ` › ${subject ? workSubject(subject) : "Thread"}` : ""}`,
          link: messageLink(organizationId, place.conversationId, place.threadId ?? undefined),
          activity: turn.activity,
          channel: conversation.kind === "channel",
        },
      ];
    });
  const { Item, Label, Separator } = kit;
  let heading = "Working now";
  if (query.isPending) heading = "Loading work…";
  else if (query.isError) heading = "Work unavailable";
  return (
    <>
      {(query.isPending || query.isError || locations.length > 0) && <Label>{heading}</Label>}
      {locations.map((location) =>
        location.link ? (
          <Item
            key={location.key}
            onSelect={() => {
              if (location.link) void navigate(location.link);
            }}
          >
            {location.channel ? <Hash aria-hidden="true" /> : <MessageSquare aria-hidden="true" />}
            <span className="max-w-44 min-w-0">
              <span title={location.label} className="line-clamp-2 whitespace-normal">
                {location.label}
              </span>
              {location.activity && (
                <span className="block truncate text-xs text-muted-foreground">
                  {location.activity}
                </span>
              )}
            </span>
          </Item>
        ) : (
          <Item key={location.key} disabled>
            {location.label}
          </Item>
        ),
      )}
      <Item onSelect={() => void navigate(agentLink(organizationId, agentId, { view: "work" }))}>
        <ArrowUpRight aria-hidden="true" /> Open work page
      </Item>
      <Separator />
    </>
  );
}
