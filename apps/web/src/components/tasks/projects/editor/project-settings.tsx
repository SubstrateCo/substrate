import { projectFormSchema } from "@substrate/contracts/tasks/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";

import { useId } from "react";

import type { Project } from "../../types";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { FormTextField } from "@/components/forms/form-text-field";
import { SettingsCard, SettingsDetail, SettingsFooter } from "@/components/layout/settings-section";
import { PictureSettings } from "@/components/settings/profile/picture-settings";
import { pictureMutationProps } from "@/components/upload/picture-mutation-props";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { usePictureMutations } from "@/queries/files/mutations";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { Archive } from "lucide-react";

/** Edits a project's details, or creates a project in a dialog when there is no project. */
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
  const { organizationId } = useWorkspaceScope();
  const save = useTasksMutation(organizationId);
  const pending = save.isPending;
  const error = save.error;
  const id = useId();
  const form = useForm({
    defaultValues: { name: project?.name ?? "", description: project?.description ?? "" },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: projectFormSchema },
    onSubmit: ({ value }) => {
      if (pending) return;
      save.mutate(
        project
          ? {
              action: "updateProject",
              organizationId,
              projectEntityId: project.entityId,
              ...value,
            }
          : { action: "createProject", organizationId, ...value },
        { onSuccess: ({ id }) => onSaved?.(id) },
      );
    },
  });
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
    if (!pending) return form.handleSubmit();
  };
  if (!project)
    return (
      onClose && (
        <FormDialog
          pending={pending}
          error={error}
          onSubmit={submit}
          title="New project"
          description="Share this project to give people access to its tasks. Organization owners and admins need access too."
          saveLabel="Create project"
          onClose={onClose}
          onRestoreFocus={onRestoreFocus}
        >
          {nameField}
          {descriptionField}
        </FormDialog>
      )
    );
  return (
    <form
      noValidate
      aria-label="Project details"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <form.Subscribe selector={(state) => state.values}>
        {(values) => {
          const dirty = values.name !== project.name || values.description !== project.description;
          return (
            <>
              <ProjectDraftGuard dirty={dirty} projectId={project.entityId} />
              <SettingsCard
                label="Project details"
                footer={
                  (dirty || pending || error) && (
                    <SettingsFooter
                      dirty={dirty}
                      pending={pending}
                      error={
                        error && actionErrorMessage(error, "Couldn’t save this project. Try again.")
                      }
                      onDiscard={() =>
                        form.reset({ name: project.name, description: project.description })
                      }
                    />
                  )
                }
              >
                <fieldset disabled={pending} className="min-w-0 divide-y">
                  <ProjectPicture project={project} />
                  <SettingsDetail title="Name" description="The name everyone with access sees.">
                    {nameField}
                  </SettingsDetail>
                  <SettingsDetail title="Description">
                    <div className="max-h-64 overflow-y-auto overscroll-contain">
                      {descriptionField}
                    </div>
                  </SettingsDetail>
                </fieldset>
              </SettingsCard>
            </>
          );
        }}
      </form.Subscribe>
    </form>
  );
}

function ProjectDraftGuard({ dirty, projectId }: { dirty: boolean; projectId: string }) {
  return (
    <UnsavedChangesGuard
      dirty={dirty}
      description="Your project details aren’t saved."
      name="Project details"
      shouldBlock={({ next, current }) => {
        if (
          next.routeId !== "/_authenticated/_frame/_workspace/tasks/" ||
          current.routeId !== "/_authenticated/_frame/_workspace/tasks/"
        )
          return true;
        return (
          (next.search.projectId ?? current.search.projectId) !== projectId ||
          next.search.workspaceId !== current.search.workspaceId
        );
      }}
    />
  );
}

function ProjectPicture({ project }: { project: Project }) {
  const { organizationId } = useWorkspaceScope();
  const mutations = usePictureMutations({
    kind: "project",
    organizationId,
    projectEntityId: project.entityId,
  });
  return (
    <PictureSettings
      layout="row"
      state="ready"
      title="Project icon"
      description="Shown beside this project’s name. Anyone who can view the project can see its icon."
      kind="project-icon"
      value={project.image}
      onRetry={() => void mutations.refresh()}
      {...pictureMutationProps(mutations)}
    />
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
      onReset={() => remove.reset()}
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
