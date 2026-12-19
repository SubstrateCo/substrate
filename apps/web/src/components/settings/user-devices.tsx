import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import {
  SettingsPanel,
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from "@/components/layout/settings";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { agentLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { agentCatalogQueryOptions, agentDevicesOptions } from "@/queries/agents/catalog";
import { Laptop } from "lucide-react";

const platforms = new Map([
  ["darwin", "macOS"],
  ["win32", "Windows"],
  ["linux", "Linux"],
]);

export function UserDevices({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string | null;
}) {
  const devices = useQuery(agentDevicesOptions(userId));
  const catalog = useQuery({ ...agentCatalogQueryOptions(userId), enabled: !!organizationId });
  const agents = catalog.data?.agents.filter(
    (agent) => agent.kind === "harness" && agent.organizationId === organizationId,
  );
  const homes = new Map(
    catalog.data?.runSettings.map((item) => [item.agentId, item.homeDevice?.id]),
  );
  const unassigned = agents?.filter((agent) => !homes.get(agent.id));
  function assignments(items: NonNullable<typeof agents>) {
    if (!organizationId) return null;
    return (
      <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
        {items.length === 0 && "No agents in this workspace"}
        {items.map((agent) => (
          <div key={agent.id} className="grid max-w-full min-w-0 shrink-0 grid-cols-1">
            <Button asChild variant="outline" size="selection">
              <Link {...agentLink(organizationId, agent.id, { settings: "running" })}>
                <span className="truncate">{agent.name}</span>
              </Link>
            </Button>
          </div>
        ))}
      </div>
    );
  }
  return (
    <SettingsPanel
      title="Devices"
      description="To add a computer, sign in to the Substrate desktop app on it."
    >
      <SettingsSection
        title="Registered desktops"
        description={
          organizationId ? "Select an agent in this workspace to change where it runs." : undefined
        }
      >
        <ResourceBoundary
          state={resourceState(devices)}
          name="desktops"
          variant="compact"
          onRetry={() => void devices.refetch()}
        >
          {(items) =>
            items.length === 0 ? (
              <ContentNotice
                variant="compact"
                icon={Laptop}
                title="No desktops registered yet"
                description="Sign in to the Substrate desktop app on a computer to register it."
              />
            ) : (
              <>
                {organizationId && catalog.isError && (
                  <Button variant="outline" onClick={() => void catalog.refetch()}>
                    Retry loading agents
                  </Button>
                )}
                <SettingsCard divided>
                  {items.map((device) => {
                    const assigned = agents?.filter((agent) => homes.get(agent.id) === device.id);
                    return (
                      <SettingsRow
                        key={device.id}
                        label={device.current ? `${device.name} (this device)` : device.name}
                        description={
                          <>
                            {platforms.get(device.platform) ?? device.platform} · Last seen{" "}
                            <Timestamp value={device.lastSeenAt} />
                            {device.backgroundPaused && " · Background activity paused"}
                          </>
                        }
                        control={
                          <Tag tone={device.online ? "success" : "default"}>
                            {device.online ? "Online" : "Offline"}
                          </Tag>
                        }
                      >
                        {assigned && assignments(assigned)}
                      </SettingsRow>
                    );
                  })}
                </SettingsCard>
              </>
            )
          }
        </ResourceBoundary>
        {unassigned && unassigned.length > 0 && (
          <SettingsCard title="Agents without a desktop">{assignments(unassigned)}</SettingsCard>
        )}
      </SettingsSection>
    </SettingsPanel>
  );
}
