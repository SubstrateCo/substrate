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
    <Tabs key={`${userId}:${organizationId}:${agentId}`} defaultValue="workspace">
      <TabsList aria-label="Connection catalog">
        <TabsTrigger value="workspace">Workspace</TabsTrigger>
        <TabsTrigger value="personal">Personal</TabsTrigger>
        <TabsTrigger value="desktop">This desktop</TabsTrigger>
      </TabsList>
      <TabsContent value="workspace">
        <ManagedMcpConnections tier="workspace" agentId={agentId} />
      </TabsContent>
      <TabsContent value="personal">
        <ManagedMcpConnections tier="personal" agentId={agentId} />
      </TabsContent>
      <TabsContent value="desktop">
        <McpConnections agentId={agentId} homeDevice={homeDevice} />
      </TabsContent>
    </Tabs>
  );
}
