import { useState } from "react";

import { AgentConnections } from "./agent-connections";
import { ManagedMcpConnections } from "./managed-connections";
import { McpConnections } from "./mcp-connections";
import { PageTabBar, PageView } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useHarnessTarget } from "@/queries/device/harness";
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
  const wide = useMinWidth("md");
  const deviceTarget = useHarnessTarget(organizationId);
  const [mobileActions, setMobileActions] = useState<HTMLDivElement | null>(null);
  const scopes = (
    <TabsList aria-label="Connection catalog">
      <TabsTrigger value="personal">
        <User aria-hidden /> Personal
      </TabsTrigger>
      <TabsTrigger value="workspace">
        <Users aria-hidden /> Workspace
      </TabsTrigger>
      {deviceTarget.available && (
        <TabsTrigger value="desktop">
          <Monitor aria-hidden />{" "}
          {deviceTarget.target.kind === "device" ? "Device" : "This desktop"}
        </TabsTrigger>
      )}
    </TabsList>
  );
  return (
    <Tabs
      key={`${userId}:${organizationId}`}
      defaultValue="personal"
      variant={wide ? "default" : "line"}
      layout="fill"
      contentLayout="column"
      grow={false}
    >
      <PageView
        header={
          <PageHeader
            leading={<PageMobileBackButton label="Back to agents" />}
            title="Connections"
            actions={
              wide ? scopes : <div ref={setMobileActions} className="flex items-center gap-2" />
            }
            bordered={wide}
          />
        }
        navigation={!wide && <PageTabBar>{scopes}</PageTabBar>}
      >
        <TabsContent value="workspace">
          <ManagedMcpConnections tier="workspace" mobileActions={mobileActions} />
        </TabsContent>
        <TabsContent value="personal">
          <ManagedMcpConnections tier="personal" mobileActions={mobileActions} />
        </TabsContent>
        {deviceTarget.available && (
          <TabsContent value="desktop">
            <McpConnections mobileActions={mobileActions} />
          </TabsContent>
        )}
      </PageView>
    </Tabs>
  );
}
