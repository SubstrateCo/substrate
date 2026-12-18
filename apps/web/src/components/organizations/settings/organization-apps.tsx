import type { AppId, OptionalAppId } from "@substrate/contracts/apps";
import { appIds, isOptionalApp } from "@substrate/contracts/apps";
import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { CatalogRow } from "@/components/agents/catalog/catalog-row";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { SettingsList, SettingsPanel, SettingsSection } from "@/components/layout/settings";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  experimentalAppsDescription,
  isExperimentalApp,
} from "@/components/workspace/apps/experimental-apps";
import { contactsApp, workspaceApps } from "@/components/workspace/apps/workspace-apps";
import { resourceState } from "@/lib/resource-state";
import {
  organizationAppsOptions,
  useUpdateOrganizationApps,
} from "@/queries/organizations/apps/apps";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Blocks, Sparkles } from "lucide-react";
import { toast } from "sonner";

const catalogEntries: readonly [id: AppId, description: string, skill?: string][] = [
  [
    "files",
    "Organize files in folders and connect them to meetings, tasks, and other records.",
    "substrate-files",
  ],
  ["messages", "Keep conversations, channels, and shared context together.", "substrate-messaging"],
  [
    "contacts",
    "Keep the people you work with outside the workspace, with their details.",
    "substrate-contacts",
  ],
  [
    "interactions",
    "Record calls, meetings, emails and notes with contacts, and review them over time.",
    "substrate-contacts",
  ],
  ["agents", "Work with your agents, review requests, and manage their home desktops."],
  [
    "tables",
    "Create typed tables and shared trackers with safe user and agent edits.",
    "substrate-tables",
  ],
  [
    "interfaces",
    "Let agents build dashboards, boards and small tools that run on each person's device with their own access.",
    "substrate-interfaces",
  ],
  [
    "tasks",
    "Plan projects, assign tasks, and track work. Includes Projects and CRM follow-up tasks.",
    "substrate-tasks",
  ],
  [
    "crm",
    "Manage accounts, deals, and customer relationships. Enable independently of Tasks.",
    "substrate-crm",
  ],
  [
    "calendar",
    "Members sync their calendars read-only. Meetings with outside attendees can create contacts and interactions.",
  ],
];

const catalog = catalogEntries.map(([id, description, skill]) => {
  const app = id === "contacts" ? contactsApp : workspaceApps.find((item) => item.id === id)!;
  return { id, label: app.label, icon: app.icon, description, skill };
});

const catalogSections = [
  { title: "Workspace apps", entries: catalog.filter((entry) => !isExperimentalApp(entry.id)) },
  {
    title: "Experimental",
    description: experimentalAppsDescription,
    entries: catalog.filter((entry) => isExperimentalApp(entry.id)),
  },
];

const disableCopy: Record<OptionalAppId, string> = {
  interfaces:
    "Interfaces will be unavailable to everyone in this organization, and agents cannot build them. Their definitions and the records they show are preserved. Enable Interfaces again to restore access.",
  tables:
    "Tables and their rows will be unavailable to everyone in this organization. Existing data is preserved. Enable Tables again to restore access.",
  tasks:
    "Tasks, Projects, and CRM follow-up tasks will be unavailable to everyone in this organization. Existing projects and tasks are preserved. Enable Tasks again to restore access.",
  crm: "Accounts and deals will be unavailable to everyone in this organization. Existing CRM data is preserved. Contacts, interactions and Tasks stay available. Enable CRM again to restore access.",
  calendar:
    "Calendar and calendar settings will be unavailable to everyone in this organization. Contacts and interactions from past meetings are preserved. Enable Calendar again to restore access.",
};

export function OrganizationApps({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const live = useRealtimeLive(organizationId);
  const settings = useQuery(organizationAppsOptions(organizationId, userId, live));
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const mutation = useUpdateOrganizationApps(organizationId, userId);
  const [disabling, setDisabling] = useState<{ id: OptionalAppId; label: string } | null>(null);
  const canManage = organizationSettingsAccess(organization.data?.role).allowed;

  const change = (app: OptionalAppId, enabled: boolean) => {
    if (!settings.data || !canManage) return;
    const current = settings.data.enabledApps;
    const next = appIds.filter((item) => (item === app ? enabled : current.includes(item)));
    mutation.mutate(next, {
      onSuccess: () => setDisabling(null),
      onError: (mutationError) => {
        if (enabled)
          toast.error(
            actionErrorMessage(mutationError, "Couldn’t update apps. Your change was not saved."),
          );
      },
    });
  };

  return (
    <SettingsPanel
      title="Apps"
      description="Owners and admins choose the apps everyone in this workspace uses."
    >
      <ResourceBoundary
        state={resourceState(settings)}
        name="apps"
        onRetry={() => void settings.refetch()}
      >
        {(data) =>
          catalogSections.map((section) =>
            section.entries.length === 0 ? null : (
              <SettingsSection
                key={section.title}
                title={section.title}
                description={section.description}
              >
                <SettingsList label={`${section.title} list`}>
                  {section.entries.map(({ id, label, icon: Icon, description, skill }) => {
                    const controlId = `organization-app-${id}`;
                    const optional = isOptionalApp(id);
                    const enabled = data.enabledApps.includes(id);
                    return (
                      <CatalogRow
                        key={id}
                        picture={<Icon aria-hidden />}
                        name={
                          <>
                            {optional && canManage ? (
                              <Label htmlFor={controlId}>{label}</Label>
                            ) : (
                              label
                            )}
                            {isExperimentalApp(id) && <Tag>Experimental</Tag>}
                          </>
                        }
                        detail={description}
                        actions={
                          <>
                            {skill && (
                              <ul
                                aria-label={`${label} agent support`}
                                className="flex items-center gap-1"
                              >
                                {[
                                  {
                                    Icon: Blocks,
                                    text: `MCP enabled. Agents can read and change ${label} through MCP tools.`,
                                  },
                                  {
                                    Icon: Sparkles,
                                    text: `Skill included. Agents get the ${skill} skill, a guide to working in ${label}.`,
                                  },
                                ].map(({ Icon: SupportIcon, text }) => (
                                  <li key={text}>
                                    <ActionTooltip label={text}>
                                      <span
                                        tabIndex={0}
                                        role="img"
                                        aria-label={text}
                                        className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                                      >
                                        <SupportIcon className="size-4" aria-hidden />
                                      </span>
                                    </ActionTooltip>
                                  </li>
                                ))}
                              </ul>
                            )}
                            <div className="flex w-20 justify-end">
                              {!optional && <Tag>Required</Tag>}
                              {optional && !canManage && (
                                <Tag>{enabled ? "Enabled" : "Disabled"}</Tag>
                              )}
                              {optional && canManage && (
                                <Switch
                                  id={controlId}
                                  checked={enabled}
                                  disabled={mutation.isPending}
                                  onCheckedChange={(checked) => {
                                    mutation.reset();
                                    if (checked) change(id, true);
                                    else setDisabling({ id, label });
                                  }}
                                />
                              )}
                            </div>
                          </>
                        }
                      />
                    );
                  })}
                </SettingsList>
              </SettingsSection>
            ),
          )
        }
      </ResourceBoundary>
      {disabling && (
        <ConfirmDialog
          title={`Disable ${disabling.label}?`}
          description={disableCopy[disabling.id]}
          confirmLabel={`Disable ${disabling.label}`}
          pending={mutation.isPending}
          error={mutation.error}
          errorDescription="Couldn’t disable this app. Please try again."
          onConfirm={() => change(disabling.id, false)}
          onClose={() => {
            setDisabling(null);
            mutation.reset();
          }}
        />
      )}
    </SettingsPanel>
  );
}
