import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import type { MenuKit } from "@/components/layout/actions/menu-kit";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { isWorkingTurn } from "@/lib/agent-work/conversation/working";
import { workspaceTurnLocation } from "@/lib/agent-work/workspace-location";
import { agentLink, type RecordLink } from "@/lib/navigation/record-links";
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
  const activity = query.data?.pages[0];
  const sessions = new Map(activity?.sessions.map((session) => [session.id, session]));
  const seen = new Set<string>();
  const locations = (activity?.currentTurns ?? [])
    .filter((turn) => isWorkingTurn(turn))
    .flatMap<WorkLocation>((turn) => {
      const location = workspaceTurnLocation(
        organizationId,
        turn,
        sessions.get(turn.sessionId),
        conversations,
        activity?.subjects ?? {},
      );
      const target = location.link?.search;
      const key = target ? `${target.conversationId}:${target.messageId ?? ""}` : turn.id;
      if (seen.has(key)) return [];
      seen.add(key);
      if (location.icon === "hidden") return [{ key, label: location.label }];
      return [
        {
          key,
          label: location.label,
          link:
            location.link ?? agentLink(organizationId, agentId, { view: "work", turnId: turn.id }),
          activity: turn.activity,
          channel: location.icon === "channel",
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
          <Item key={location.key} onSelect={() => void navigate(location.link!)}>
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
