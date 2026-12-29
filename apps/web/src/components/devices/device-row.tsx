import type { ManagedDeviceView } from "@substrate/contracts/device-api";

import { Link } from "@tanstack/react-router";

import { useSyncExternalStore } from "react";

import { deviceConnections, platformOrigin } from "@/api/device/runtime";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsRow } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { agentLink } from "@/lib/navigation/record-links";
import { CircleCheck, Pencil, Unplug, WifiOff } from "lucide-react";

const noSubscribe = () => () => {};
const noSnapshot = () => undefined;
const platforms = new Map([
  ["darwin", "macOS"],
  ["win32", "Windows"],
  ["linux", "Linux"],
]);

export function DeviceRow({
  device,
  userId,
  workspaceNames,
  onRename,
  onAccess,
  onRevoke,
  agents,
  organizationId,
}: {
  device: ManagedDeviceView;
  userId: string;
  workspaceNames: ReadonlyMap<string, string>;
  onRename: () => void;
  onAccess: () => void;
  onRevoke: () => void;
  agents: readonly { id: string; name: string }[];
  organizationId?: string | null;
}) {
  const connection = deviceConnections.get({
    platformOrigin: platformOrigin(),
    userId,
    deviceId: device.deviceId,
  });
  const state = useSyncExternalStore(
    connection?.subscribe ?? noSubscribe,
    connection?.getSnapshot ?? noSnapshot,
    noSnapshot,
  );
  const revoked = !!device.revokedAt || state?.status === "revoked";
  const online = !revoked && device.online && state?.status !== "offline";
  const name = device.customName ?? device.reportedName;
  let status = online ? "Online" : "Offline";
  let StatusIcon = online ? CircleCheck : WifiOff;
  let tone: TagTone = online ? "success" : "default";
  if (revoked) {
    status = "Revoked";
    StatusIcon = Unplug;
    tone = "destructive";
  }
  return (
    <div className="group/row">
      <SettingsRow
        label={name}
        description={
          <span className="flex flex-wrap gap-2">
            <Tag>{platforms.get(device.platform) ?? device.platform}</Tag>
            <Tag>{device.deviceKind === "standalone_daemon" ? "Agent Device" : "Desktop app"}</Tag>
          </span>
        }
        control={
          <div className="flex items-center gap-2">
            <Tag tone={tone} icon={<StatusIcon aria-hidden className="size-3" />}>
              {status}
            </Tag>
            {!revoked && (
              <RowActions label={`Manage ${name}`}>
                <RowAction label={`Rename ${name}`} onClick={onRename}>
                  <Pencil />
                </RowAction>
                <RowAction destructive label={`Revoke ${name}`} onClick={onRevoke}>
                  <Unplug />
                </RowAction>
              </RowActions>
            )}
          </div>
        }
      >
        <p className="text-sm text-muted-foreground">
          Harnesses:{" "}
          {device.capabilities.harnesses.length
            ? device.capabilities.harnesses.join(", ")
            : "None reported yet"}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 text-sm text-muted-foreground">
            Workspaces:{" "}
            {device.organizationIds
              .map((id) => workspaceNames.get(id) ?? "Unavailable workspace")
              .join(", ") || "None selected"}
          </p>
          {!revoked && (
            <Button type="button" size="sm" variant="outline" onClick={onAccess}>
              Change access
            </Button>
          )}
        </div>
        {organizationId && !!agents.length && (
          <div className="flex flex-wrap gap-2">
            {agents.map((agent) => (
              <Button key={agent.id} asChild variant="outline" size="selection">
                <Link {...agentLink(organizationId, agent.id, { settings: "running" })}>
                  {agent.name}
                </Link>
              </Button>
            ))}
          </div>
        )}
      </SettingsRow>
    </div>
  );
}
