import { useEffect, useRef } from "react";

import { AgentsHome } from "@/components/agent-work/app/agents-home";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { ScreenHeader, WorkspaceScreen } from "@/components/workspace/screen";
import { agentsHref } from "@/features/agent-work/use-agent-work-env";
import { useWorkspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";
import { Plus } from "lucide-react-native";

/** Opens the screen a web link names: an agent's work, Needs you, or Routines. */
function useLinkedScreen() {
  const params = useLocalSearchParams<{
    agentId?: string;
    turnId?: string;
    itemId?: string;
    messageId?: string;
    section?: string;
  }>();
  const opened = useRef<string | undefined>(undefined);
  const agentId = firstParam(params.agentId);
  const turnId = firstParam(params.turnId);
  const itemId = firstParam(params.itemId);
  const section = firstParam(params.section);
  const key = [agentId, turnId, itemId, section].join("|");
  useEffect(() => {
    if (opened.current === key || key === "|||") return;
    opened.current = key;
    if (agentId)
      router.push(
        asHref(agentsHref.agent(agentId, turnId || itemId ? { view: "work", turnId, itemId } : {})),
      );
    else if (section === "needs-you") router.push(asHref(agentsHref.needsYou()));
    else if (section === "routines") router.push(asHref(agentsHref.routines()));
  }, [key, agentId, turnId, itemId, section]);
}

export default function AgentsRoute() {
  const { userId, organizationId } = useWorkspace();
  useLinkedScreen();
  const push = (path: string) => router.push(asHref(path));
  return (
    <WorkspaceScreen>
      <ScreenHeader title="Agents">
        <Button
          variant="ghost"
          size="icon"
          onPress={() => push(agentsHref.newAgent())}
          accessibilityLabel="New agent"
        >
          <Icon as={Plus} className="size-5 text-foreground" />
        </Button>
      </ScreenHeader>
      <AgentsHome
        scope={{ userId, organizationId }}
        onNeedsYou={() => push(agentsHref.needsYou())}
        onAgent={(agentId) => push(agentsHref.agent(agentId))}
        onRoutines={() => push(agentsHref.routines())}
        onCreate={() => push(agentsHref.newAgent())}
      />
    </WorkspaceScreen>
  );
}
