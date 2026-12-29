import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";
import { ApiError } from "@substrate/contracts/http-result";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useQuery } from "@tanstack/react-query";
import { deepEqual } from "@tanstack/react-router";

import { useState } from "react";

import { useTaskFields } from "../../use-task-fields";
import { leavingProject } from "../project-navigation";
import { TaskFields } from "./task-fields";
import { TaskLayouts } from "./task-layouts";
import { TaskTypes } from "./task-types";
import { TaskWorkflows } from "./task-workflows";
import { UnavailableTaskFields, unavailableTaskFields } from "./unavailable-fields";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { PageBody } from "@/components/layout/page-layout";
import { SettingsFooter } from "@/components/layout/settings";
import { ProjectFieldSettings } from "@/components/objects/field-settings";
import { Button } from "@/components/ui/button";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { resourceState } from "@/lib/resource-state";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import {
  usePublishTaskConfiguration,
  useTaskConfiguration,
} from "@/queries/tasks/use-task-configuration";
import { Monitor } from "lucide-react";

export type ConfigurationSection = "types" | "workflows" | "fields" | "layouts";

export function TaskConfiguration({
  organizationId,
  projectEntityId,
  section,
}: {
  organizationId: string;
  projectEntityId: string;
  section: ConfigurationSection;
}) {
  const query = useTaskConfiguration(organizationId, projectEntityId);
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const canManageFields =
    !organization.error &&
    organization.data?.id === organizationId &&
    organizationSettingsAccess(organization.data.role).allowed;
  return (
    <ResourceBoundary
      state={resourceState(query)}
      name="task configuration"
      onRetry={() => void query.refetch()}
    >
      {(value) => (
        <ConfigurationEditor
          value={value}
          organizationId={organizationId}
          projectEntityId={projectEntityId}
          section={section}
          canManageFields={canManageFields && !query.error}
          onRefresh={() => void query.refetch()}
        />
      )}
    </ResourceBoundary>
  );
}

function ConfigurationEditor({
  value: latest,
  organizationId,
  projectEntityId,
  section,
  canManageFields,
  onRefresh,
}: {
  value: ProjectTaskConfiguration;
  organizationId: string;
  projectEntityId: string;
  section: ConfigurationSection;
  canManageFields: boolean;
  onRefresh: () => void;
}) {
  const [draft, setDraft] = useState<ProjectTaskConfiguration | null>(null);
  const desktop = useMinWidth("md");
  const { display, read, fields } = useTaskFields(projectEntityId);
  const { unavailable, staleLookup } = unavailableTaskFields(latest, display, read, draft);
  const save = usePublishTaskConfiguration(organizationId, projectEntityId);
  const value = { ...(draft ?? latest), canEdit: latest.canEdit };
  const dirty = draft !== null && !deepEqual(draft, latest);
  const schemaChanged =
    fields.status === "ready" && value.extensionSchemaVersion !== fields.data.schemaVersion;
  const conflict = dirty && (value.revision !== latest.revision || schemaChanged || staleLookup);
  const disabled = save.isPending || fields.status !== "ready";
  const canPublish = dirty && !conflict && fields.status === "ready";
  const onChange = (next: ProjectTaskConfiguration) => {
    if (disabled || !latest.canEdit) return;
    save.reset();
    setDraft(next);
  };
  const discard = () => {
    setDraft(null);
    save.reset();
  };
  const publish = () => {
    if (!canPublish || save.isPending || !latest.canEdit) return;
    save.mutate(
      {
        expectedRevision: value.revision,
        catalog: value.catalog,
        fields: value.fields,
        layouts: value.layouts,
        layoutByVariant: value.layoutByVariant,
        positions: value.positions,
      },
      {
        onSuccess: () => setDraft(null),
        onError: (error) => {
          if (error instanceof ApiError && error.status === 409) onRefresh();
        },
      },
    );
  };
  let error;
  if (conflict) {
    error = (
      <span>
        Configuration changed elsewhere. Your draft is still here.{" "}
        <Button
          variant="link"
          size="sm"
          onClick={() => {
            discard();
            onRefresh();
          }}
        >
          Load latest and discard draft
        </Button>
      </span>
    );
  } else if (fields.status !== "ready" && fields.status !== "loading") {
    error = "Task fields are unavailable. Changes cannot be published.";
  } else if (save.error) {
    error = actionErrorMessage(save.error, "Couldn’t save task configuration. Try again.");
  }
  return (
    <>
      <UnsavedChangesGuard
        dirty={dirty}
        name="Task configuration"
        description="Your task types, workflows, fields, and layouts aren’t saved."
        shouldBlock={leavingProject(projectEntityId, desktop)}
      />
      <PageBody
        scroll="body"
        variant="pane"
        footer={
          <div className="border-t bg-background p-4">
            {latest.canEdit ? (
              <SettingsFooter
                dirty={canPublish}
                pending={save.isPending}
                error={error}
                onSave={publish}
                onDiscard={discard}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                You can view this configuration, but cannot change it.
              </p>
            )}
          </div>
        }
      >
        <UnavailableTaskFields value={unavailable}>
          <fieldset disabled={disabled} className="min-w-0 flex-1 space-y-6 p-4 sm:p-6">
            {section === "types" && (
              <fieldset disabled={!latest.canEdit} className="min-w-0">
                <TaskTypes value={value} onChange={onChange} />
              </fieldset>
            )}
            {!desktop && (section === "workflows" || section === "layouts") && (
              <ContentNotice
                icon={Monitor}
                title={
                  section === "workflows"
                    ? "View workflows on desktop"
                    : "Edit task layouts on desktop"
                }
                description="Open this project in a desktop-sized window to use this editor."
              />
            )}
            {desktop && section === "workflows" && (
              <TaskWorkflows value={value} onChange={onChange} />
            )}
            {section === "fields" && (
              <TaskFields
                value={value}
                savedValue={latest}
                onChange={onChange}
                canManageFields={canManageFields}
              />
            )}
            {section === "fields" && canManageFields && latest.canEdit && (
              <ProjectFieldSettings
                projectEntityId={projectEntityId}
                dirty={dirty}
                disabled={disabled}
              />
            )}
            {desktop && section === "layouts" && <TaskLayouts value={value} onChange={onChange} />}
          </fieldset>
        </UnavailableTaskFields>
      </PageBody>
    </>
  );
}
