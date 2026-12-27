import { projectFormSchema } from "@substrate/contracts/tasks/forms";
import type { ProjectAudience } from "@substrate/contracts/tasks/project-access";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";

import { useEffect, useId, useRef, useState } from "react";

import type { Project } from "../../types";
import { ProjectAudienceField } from "./project-audience";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { SettingsDetail, SettingsFormCard } from "@/components/layout/settings";
import { PictureSettings } from "@/components/settings/profile/picture-settings";
import { pictureMutationProps } from "@/components/upload/picture-mutation-props";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { usePictureMutations } from "@/queries/files/mutations";
import { useFieldAvailability } from "@/queries/objects/availability";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { Archive } from "lucide-react";

function projectChanges(project: Project, value: Pick<Project, "name" | "description">) {
  const name = value.name.trim();
  return {
    ...(name !== project.name && { name }),
    ...(value.description !== project.description && { description: value.description }),
  };
}

export function ProjectForm({
  project,
  onSaved,
  onClose,
  onRestoreFocus,
}: {
  project?: Project;
  onSaved?: (id: string) => void;
  onClose?: () => void;
  onRestoreFocus?: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = useMinWidth("md");
  const fields = useFieldAvailability({ userId, organizationId, objectKey: "project" });
  const editDescription = fields.status === "ready" && fields.supports("description", "write");
  const editName = fields.status === "ready" && fields.supports("name", "write");
  const save = useTasksMutation(organizationId);
  const [draftError, setDraftError] = useState<Error>();
  const [audience, setAudience] = useState<ProjectAudience>("private");
  const pictureMutations = usePictureMutations({
    kind: "project",
    organizationId,
    projectEntityId: project?.entityId ?? "",
  });
  const id = useId();
  const previous = useRef(project);
  const form = useForm({
    defaultValues: { name: project?.name ?? "", description: project?.description ?? "" },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: projectFormSchema },
    onSubmit: ({ value }) => {
      if (save.isPending || !editName) return;
      const changes = project ? projectChanges(project, value) : { name: value.name };
      if (!editDescription && value.description !== (project?.description ?? "")) {
        setDraftError(new Error("The description is unavailable. Your draft has been kept."));
        return;
      }
      setDraftError(undefined);
      if (project && !Object.keys(changes).length) return;
      save.mutate(
        project
          ? {
              action: "updateProject",
              organizationId,
              projectEntityId: project.entityId,
              ...changes,
            }
          : {
              action: "createProject",
              organizationId,
              name: value.name,
              audience,
              ...(editDescription && { description: value.description }),
            },
        { onSuccess: ({ id: savedId }) => onSaved?.(savedId) },
      );
    },
  });
  // Refresh untouched fields without replacing a draft in the other field.
  useEffect(() => {
    const before = previous.current;
    previous.current = project;
    if (!project || !before) return;
    const edits = projectChanges(before, form.state.values);
    for (const key of ["name", "description"] as const) {
      if (project[key] !== before[key] && edits[key] === undefined)
        form.setFieldValue(key, project[key], { dontUpdateMeta: true });
    }
  }, [form, project]);
  const nameField = (
    <form.Field name="name">
      {(field) => (
        <FormTextField
          field={field}
          id={`${id}-name`}
          label="Project name"
          hideLabel={Boolean(project)}
          autoFocus={!project}
          aria-required
          maxLength={200}
        />
      )}
    </form.Field>
  );
  const descriptionField = (
    <form.Field name="description">
      {(field) => (
        <FormTextField
          field={field}
          id={`${id}-description`}
          label="Project description"
          hideLabel={Boolean(project)}
          multiline
          maxLength={20000}
        />
      )}
    </form.Field>
  );
  const submit = () => {
    if (!save.isPending && editName) return form.handleSubmit();
  };
  if (!project) {
    return (
      onClose && (
        <FormDialog
          disabled={!editName}
          pending={save.isPending}
          error={save.error ?? draftError}
          onSubmit={submit}
          title="New project"
          description="Choose who can access this project. You can share with individuals later, but workspace access is fixed."
          saveLabel={audience === "private" ? "Create project" : "Create and share with workspace"}
          onClose={onClose}
          onRestoreFocus={onRestoreFocus}
        >
          {nameField}
          {fields.status !== "loading" && !editName && (
            <p role="alert">Project fields are unavailable.</p>
          )}
          {editDescription && descriptionField}
          <ProjectAudienceField value={audience} onChange={setAudience} />
        </FormDialog>
      )
    );
  }
  return (
    <form.Subscribe selector={(state) => state.values}>
      {(values) => (
        <SettingsFormCard
          label="Project details"
          dirty={Object.keys(projectChanges(project, values)).length > 0}
          pending={save.isPending}
          error={
            draftError?.message ??
            (save.error && actionErrorMessage(save.error, "Couldn’t save this project. Try again."))
          }
          guardName="Project details"
          guardDescription="Your project details aren’t saved."
          shouldBlock={({ next, current }) => {
            const tasksRoute = "/_authenticated/_frame/_workspace/tasks/";
            if (next.routeId !== tasksRoute || current.routeId !== tasksRoute) return true;
            return (
              (next.search.projectId ?? (desktop ? current.search.projectId : undefined)) !==
                project.entityId || next.search.workspaceId !== current.search.workspaceId
            );
          }}
          onSubmit={() => void submit()}
          onDiscard={() => {
            setDraftError(undefined);
            form.reset({ name: project.name, description: project.description });
          }}
        >
          <PictureSettings
            state="ready"
            title="Project icon"
            description="Shown beside this project’s name. Anyone who can view the project can see its icon."
            kind="project-icon"
            value={project.image}
            onRetry={() => void pictureMutations.refresh()}
            {...pictureMutationProps(pictureMutations)}
          />
          <SettingsDetail title="Name" description="The name everyone with access sees.">
            <fieldset disabled={!editName}>{nameField}</fieldset>
            {fields.status !== "loading" && !editName && (
              <p role="alert">Project fields are unavailable.</p>
            )}
          </SettingsDetail>
          {editDescription && (
            <SettingsDetail title="Description">
              <div className="max-h-64 overflow-y-auto overscroll-contain">{descriptionField}</div>
            </SettingsDetail>
          )}
        </SettingsFormCard>
      )}
    </form.Subscribe>
  );
}

export function ProjectArchive({ project }: { project: Project }) {
  const { organizationId } = useWorkspaceScope();
  const archive = useTasksMutation(organizationId);
  return (
    <DangerZoneCard
      title="Archive project"
      icon={Archive}
      description="Make this project and its tasks read-only. Project owners and admins can restore or delete it later."
      confirmTitle={`Archive “${project.name}”?`}
      confirmDescription="Its tasks, comments, and linked messages stay readable to people with access, but no one can change them, add tasks, or post comments until a project owner or admin restores it. It moves to Archived in the project list."
      destructive={false}
      pending={archive.isPending}
      error={archive.error}
      errorDescription="Couldn’t archive this project. Try again."
      onReset={archive.reset}
      onConfirm={(onDone) =>
        archive.mutate(
          { action: "archiveProject", organizationId, projectEntityId: project.entityId },
          { onSuccess: onDone },
        )
      }
    />
  );
}

export function ProjectDelete({ project }: { project: Project }) {
  const { organizationId } = useWorkspaceScope();
  const remove = useTasksMutation(organizationId);
  const navigate = useNavigate();
  return (
    <DangerZoneCard
      title="Delete project"
      description="Remove this archived project and all its tasks and subtasks."
      confirmTitle={`Delete “${project.name}”?`}
      confirmDescription="The project and all its tasks and subtasks will be removed. Their comments and attachments will no longer be accessible through this project. This cannot be undone in the app."
      pending={remove.isPending}
      error={remove.error}
      errorDescription="Couldn’t delete this project. Try again."
      onReset={remove.reset}
      onConfirm={(onDeleted) =>
        remove.mutate(
          { action: "deleteProject", organizationId, projectEntityId: project.entityId },
          {
            onSuccess: () => {
              onDeleted();
              void navigate({ to: "/tasks", search: { workspaceId: organizationId } });
            },
          },
        )
      }
    />
  );
}
