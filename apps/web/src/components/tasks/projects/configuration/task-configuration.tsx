import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";
import { ApiError } from "@substrate/contracts/http-result";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useQuery } from "@tanstack/react-query";
import { deepEqual } from "@tanstack/react-router";

import { useState } from "react";

import { useTaskFields } from "../../use-task-fields";
import { TaskFields } from "./task-fields";
import { TaskLayouts } from "./task-layouts";
import { TaskTypes } from "./task-types";
import { TaskWorkflows } from "./task-workflows";
import { UnavailableTaskFields, unavailableTaskFields } from "./unavailable-fields";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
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
  const unavailable = unavailableTaskFields(latest, display, read);
  const save = usePublishTaskConfiguration(organizationId, projectEntityId);
  const value = { ...(draft ?? latest), canEdit: latest.canEdit };
  const dirty = draft !== null && !deepEqual(draft, latest);
  const schemaChanged =
    fields.status === "ready" && value.extensionSchemaVersion !== fields.data.schemaVersion;
  // A target can disappear without a revision change on this project.
  let staleLookup = false;
  for (const field of draft?.fields ?? []) {
    if (field.type !== "lookup") continue;
    if (
      latest.lookupTargets?.some(
        (source) =>
          source.referenceFieldId === field.referenceFieldId &&
          source.fields.some((target) => target.id === field.targetFieldId),
      )
    )
      continue;
    staleLookup = true;
    unavailable.add(field.id);
  }
  const conflict = dirty && (value.revision !== latest.revision || schemaChanged || staleLookup);
  const onChange = (next: ProjectTaskConfiguration) => {
    if (save.isPending || !latest.canEdit || fields.status !== "ready") return;
    save.reset();
    setDraft(next);
  };
  const discard = () => {
    setDraft(null);
    save.reset();
  };
  const publish = () => {
    const blocked = save.isPending || conflict || !latest.canEdit;
    if (!dirty || blocked || fields.status !== "ready") return;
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
        shouldBlock={({ next, current }) => {
          const tasksRoute = "/_authenticated/_frame/_workspace/tasks/";
          if (next.routeId !== tasksRoute || current.routeId !== tasksRoute) return true;
          return (
            (next.search.projectId ?? (desktop ? current.search.projectId : undefined)) !==
              projectEntityId || next.search.workspaceId !== current.search.workspaceId
          );
        }}
      />
      <PageBody
        scroll="body"
        variant="pane"
        footer={
          <div className="border-t bg-background p-4">
            {latest.canEdit ? (
              <SettingsFooter
                dirty={dirty && !conflict && fields.status === "ready"}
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
          <fieldset
            disabled={save.isPending || fields.status !== "ready"}
            className="min-w-0 flex-1 space-y-6 p-4 sm:p-6"
          >
            {section === "types" && (
              <fieldset disabled={!latest.canEdit} className="min-w-0">
                <TaskTypes value={value} onChange={onChange} />
              </fieldset>
            )}
            {section === "workflows" && <TaskWorkflows value={value} onChange={onChange} />}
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
                disabled={save.isPending || fields.status !== "ready"}
              />
            )}
            {section === "layouts" && <TaskLayouts value={value} onChange={onChange} />}
          </fieldset>
        </UnavailableTaskFields>
      </PageBody>
    </>
  );
}
