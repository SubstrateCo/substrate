import type { ManagedDeviceView } from "@substrate/contracts/device-api";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { AddDevice } from "./add-device";
import { DeviceRow } from "./device-row";
import { LocalDeviceSettings } from "./local-device-settings";
import { WorkspaceAccess } from "./workspace-access";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { NativeField } from "@/components/forms/native-form";
import { PageSection } from "@/components/layout/page-layout";
import { SettingsCard, SettingsPanel, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { resourceState } from "@/lib/resource-state";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useDeviceRuntime } from "@/queries/device/hooks";
import { useDeviceMutations } from "@/queries/devices/mutations";
import { managedDevicesOptions } from "@/queries/devices/options";
import { organizationsQueryOptions } from "@/queries/organizations/options";
import { Laptop, Plus } from "lucide-react";
import { z } from "zod";

const customDeviceName = z.string().trim().max(200);

function DeviceAccessDialog({
  userId,
  device,
  organizations,
  onClose,
}: {
  userId: string;
  device: ManagedDeviceView;
  organizations: readonly { id: string; name: string }[];
  onClose: () => void;
}) {
  const [selected, setSelected] = useState(device.organizationIds);
  const { organizations: save } = useDeviceMutations(userId);
  return (
    <FormDialog
      title={`Workspaces for ${device.customName ?? device.reportedName}`}
      saveLabel="Save access"
      description="This device can run your agents and access their local work in the selected workspaces. Existing device connections reconnect when access changes."
      pending={save.isPending}
      error={save.error}
      onClose={onClose}
      onSubmit={() =>
        save.mutate({ id: device.deviceId, organizationIds: selected }, { onSuccess: onClose })
      }
    >
      <WorkspaceAccess organizations={organizations} selected={selected} onChange={setSelected} />
    </FormDialog>
  );
}

export function DeviceManagement({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId?: string | null;
}) {
  useDeviceRuntime();
  const devices = useQuery(managedDevicesOptions(userId));
  const organizations = useQuery(organizationsQueryOptions());
  const catalog = useQuery({ ...agentCatalogQueryOptions(userId), enabled: !!organizationId });
  const homes = new Map(
    catalog.data?.runSettings.map((entry) => [entry.agentId, entry.homeDevice?.id]),
  );
  const workspaceNames = new Map(
    organizations.data?.map((organization) => [organization.id, organization.name]),
  );
  const [dialog, setDialog] = useState<
    { kind: "rename" | "access" | "revoke"; device: ManagedDeviceView } | { kind: "add" }
  >();
  const mutations = useDeviceMutations(userId);
  const close = () => {
    setDialog(undefined);
    mutations.rename.reset();
    mutations.revoke.reset();
  };
  return (
    <SettingsPanel
      title="Devices"
      actions={
        <Button size="sm" onClick={() => setDialog({ kind: "add" })}>
          <Plus aria-hidden />
          Add device
        </Button>
      }
    >
      <PageSection>
        <LocalDeviceSettings userId={userId} />
        <SettingsSection
          title="Your devices"
          description="Choose where your agents work. Their transcripts, files, and credentials stay on that device."
        >
          <ResourceBoundary
            state={resourceState(devices)}
            name="devices"
            variant="compact"
            onRetry={() => void devices.refetch()}
          >
            {(items) =>
              items.length ? (
                <SettingsCard divided>
                  {items.map((device) => (
                    <DeviceRow
                      key={device.deviceId}
                      device={device}
                      userId={userId}
                      workspaceNames={workspaceNames}
                      organizationId={organizationId}
                      agents={
                        catalog.data?.agents.filter(
                          (agent) =>
                            agent.organizationId === organizationId &&
                            homes.get(agent.id) === device.deviceId,
                        ) ?? []
                      }
                      onRename={() => setDialog({ kind: "rename", device })}
                      onAccess={() => setDialog({ kind: "access", device })}
                      onRevoke={() => setDialog({ kind: "revoke", device })}
                    />
                  ))}
                </SettingsCard>
              ) : (
                <ContentNotice
                  variant="compact"
                  icon={Laptop}
                  title="Connect your first device"
                  description="Add a computer or server to run your agents and keep their work available here."
                  action={<Button onClick={() => setDialog({ kind: "add" })}>Add device</Button>}
                />
              )
            }
          </ResourceBoundary>
        </SettingsSection>
      </PageSection>
      {dialog?.kind === "add" && (
        <AddDevice userId={userId} organizationId={organizationId} onClose={close} />
      )}
      {dialog?.kind === "rename" && (
        <FormDialog
          title="Rename device"
          saveLabel="Save"
          description={`Reported name: ${dialog.device.reportedName}. Leave the name empty to use this name again.`}
          nativeValidation
          pending={mutations.rename.isPending}
          error={mutations.rename.error}
          onClose={close}
          onSubmit={(form) => {
            const value = customDeviceName.safeParse(form.get("customName"));
            if (value.success)
              mutations.rename.mutate(
                { id: dialog.device.deviceId, customName: value.data || null },
                { onSuccess: close },
              );
          }}
        >
          <NativeField
            id="device-custom-name"
            name="customName"
            label="Device name"
            defaultValue={dialog.device.customName ?? dialog.device.reportedName}
            maxLength={200}
          />
          {dialog.device.customName && (
            <Button
              type="button"
              variant="ghost"
              disabled={mutations.rename.isPending}
              onClick={() =>
                mutations.rename.mutate(
                  { id: dialog.device.deviceId, customName: null },
                  { onSuccess: close },
                )
              }
            >
              Reset to reported name
            </Button>
          )}
        </FormDialog>
      )}
      {dialog?.kind === "access" &&
        (organizations.data ? (
          <DeviceAccessDialog
            userId={userId}
            device={dialog.device}
            organizations={organizations.data}
            onClose={close}
          />
        ) : (
          <ConfirmDialog
            title="Workspaces unavailable"
            description="Your workspaces are still loading or could not be reached. Close this dialog and try again."
            onClose={close}
          />
        ))}
      {dialog?.kind === "revoke" && (
        <ConfirmDialog
          title={`Revoke ${dialog.device.customName ?? dialog.device.reportedName}?`}
          description="This disconnects the device and stops its access to your workspaces. Agents assigned to it will wait until you choose another device. You can pair this device again later."
          destructive
          confirmLabel="Revoke device"
          pending={mutations.revoke.isPending}
          error={mutations.revoke.error}
          onConfirm={() => mutations.revoke.mutate(dialog.device.deviceId, { onSuccess: close })}
          onClose={close}
        />
      )}
    </SettingsPanel>
  );
}
