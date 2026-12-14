import type { AgentPresenceView } from "@substrate/contracts/agent-work";

import { Link } from "@tanstack/react-router";

import { useContext, useEffect, useMemo } from "react";

import { WorkspaceActivityContext } from "../workspace-activity-context";
import type { HeaderAgentActivity } from "./header-activity";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { presenceStatus } from "@/lib/agent-work/conversation/presence";
import { workspacePresenceLocation } from "@/lib/agent-work/workspace-location";
import type { Conversation } from "@/lib/messaging/conversations";
import { Clock3, Hash, MessageCircle, MessagesSquare } from "lucide-react";

/** Publishes only the read-only presence that the current conversation permits. */
export function WorkspacePresence({
  presence,
  conversation,
}: {
  presence: readonly AgentPresenceView[] | undefined;
  conversation: Conversation;
}) {
  const publish = useContext(WorkspaceActivityContext);
  const { organizationId } = useWorkspaceScope();
  const now = useNow((presence ?? []).some((entry) => entry.status === "queued"));
  const agents = useMemo(
    () =>
      (presence ?? [])
        .filter((entry) => entry.status === "running" || entry.status === "queued")
        .map((entry): HeaderAgentActivity => {
          const status = presenceStatus(entry, now);
          const location = workspacePresenceLocation(organizationId, conversation, entry);
          const Icon = { thread: MessagesSquare, channel: Hash, conversation: MessageCircle }[
            location.icon
          ];
          const member = conversation.members.find(
            (member) => member.actorId === entry.agent.actorId,
          );
          const owner = conversation.members.find(
            (candidate) => candidate.type === "human" && candidate.userId === member?.ownerUserId,
          );
          return {
            id: entry.agent.actorId,
            name: entry.agent.name,
            avatar: entry.agent.avatar,
            owner: owner?.userId
              ? { userId: owner.userId, name: owner.name, image: owner.image }
              : undefined,
            mood: status.mood,
            queued: entry.status === "queued",
            status: (
              <div className="flex min-w-0 flex-col gap-1">
                <span
                  className={`flex items-center gap-1 text-xs ${entry.status === "queued" ? "text-muted-foreground" : "text-primary"}`}
                >
                  {entry.status === "queued" && <Clock3 aria-hidden="true" className="size-3.5" />}
                  {status.label}
                </span>
                <Link
                  {...location.link}
                  title={location.label}
                  aria-label={`Open ${location.label}`}
                  className="flex min-w-0 items-center gap-1 text-sm font-medium hover:underline"
                >
                  <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{location.label.replace(/^#/, "")}</span>
                </Link>
                {entry.status === "queued" && (
                  <span className="text-xs text-muted-foreground">
                    {status.label === "Gathering updates"
                      ? "Waiting briefly for more messages before starting."
                      : "Waiting to start."}
                  </span>
                )}
              </div>
            ),
          };
        }),
    [presence, conversation, organizationId, now],
  );
  useEffect(() => {
    publish?.(agents);
    return () => publish?.([]);
  }, [publish, agents]);
  return null;
}
