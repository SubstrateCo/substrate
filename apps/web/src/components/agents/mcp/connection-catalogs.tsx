import { AgentConnections } from "./agent-connections";
import { ManagedMcpConnections } from "./managed-connections";
import { McpConnections } from "./mcp-connections";
import { PageTabBar, PageView } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { Monitor, User, Users } from "lucide-react";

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
  const desktop = useMinWidth("md");
  const scopes = (
    <TabsList aria-label="Connection catalog">
      <TabsTrigger value="personal">
        <User aria-hidden /> Personal
      </TabsTrigger>
      <TabsTrigger value="workspace">
        <Users aria-hidden /> Workspace
      </TabsTrigger>
      <TabsTrigger value="desktop">
        <Monitor aria-hidden /> This desktop
      </TabsTrigger>
    </TabsList>
  );
  return (
    <Tabs
      key={`${userId}:${organizationId}`}
      defaultValue="personal"
      variant={desktop ? "default" : "line"}
      layout="fill"
      contentLayout="column"
      grow={false}
    >
      <PageView
        header={
          <PageHeader
            leading={<PageMobileBackButton label="Back to agents" />}
            title="Connections"
            actions={desktop && scopes}
            bordered={desktop}
          />
        }
        navigation={!desktop && <PageTabBar>{scopes}</PageTabBar>}
      >
        <TabsContent value="workspace">
          <ManagedMcpConnections tier="workspace" />
        </TabsContent>
        <TabsContent value="personal">
          <ManagedMcpConnections tier="personal" />
        </TabsContent>
        <TabsContent value="desktop">
          <McpConnections />
        </TabsContent>
      </PageView>
    </Tabs>
  );
}
