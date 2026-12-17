import { AgentConnections } from "./agent-connections";
import { ManagedMcpConnections } from "./managed-connections";
import { McpConnections } from "./mcp-connections";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";

export function McpConnectionCatalogs({
  agentId,
  homeDevice,
}: {
  agentId: string;
  homeDevice: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  return (
    <AgentConnections
      key={`${userId}:${organizationId}:${agentId}`}
      agentId={agentId}
      homeDevice={homeDevice}
    />
  );
}

export function ConnectionsManager() {
  const { userId, organizationId } = useWorkspaceScope();
  return (
    <Tabs key={`${userId}:${organizationId}`} defaultValue="personal">
      <TabsList aria-label="Connection catalog">
        <TabsTrigger value="personal">Personal</TabsTrigger>
        <TabsTrigger value="workspace">Workspace</TabsTrigger>
        <TabsTrigger value="desktop">This desktop</TabsTrigger>
      </TabsList>
      <TabsContent value="workspace">
        <ManagedMcpConnections tier="workspace" />
      </TabsContent>
      <TabsContent value="personal">
        <ManagedMcpConnections tier="personal" />
      </TabsContent>
      <TabsContent value="desktop">
        <McpConnections />
      </TabsContent>
    </Tabs>
  );
}
