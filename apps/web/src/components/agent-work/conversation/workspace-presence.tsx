import type { AgentPresenceView } from "@substrate/contracts/agent-work";

import { useContext, useEffect, useMemo } from "react";

import { WorkspaceActivityContext } from "../workspace-activity-context";
import type { HeaderAgentActivity } from "./header-activity";
import { presenceStatus } from "@/lib/agent-work/conversation/presence";
import type { Conversation } from "@/lib/messaging/conversations";

/** Publishes only the read-only presence that the current conversation permits. */
export function WorkspacePresence({
  presence,
  members,
}: {
  presence: readonly AgentPresenceView[] | undefined;
  members: Conversation["members"];
}) {
  const publish = useContext(WorkspaceActivityContext);
  const agents = useMemo(
    () =>
      (presence ?? [])
        .filter((entry) => entry.status === "running")
        .map((entry): HeaderAgentActivity => {
          const status = presenceStatus(entry);
          const member = members.find((member) => member.actorId === entry.agent.actorId);
          const owner = members.find(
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
            status: <span className="text-xs text-primary">{status.label}</span>,
          };
        }),
    [presence, members],
  );
  useEffect(() => {
    publish?.(agents);
    return () => publish?.([]);
  }, [publish, agents]);
  return null;
}
