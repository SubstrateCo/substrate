import { useState } from "react";
import { ScrollView } from "react-native";

import { ProjectForm } from "./project-form";
import { ProjectPicture } from "./project-picture";
import { SettingsRow, SettingsSection } from "@/components/ui/settings-list";
import { useTasksWrite } from "@/features/records/queries";
import type { ProjectDetail } from "@/features/records/requests";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { EmptyState } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import { Archive, Lock, Pencil, Trash2 } from "lucide-react-native";

/** The project's Settings tab: details and icon for editors, then archive or delete for owners. */
export function ProjectSettings({
  scope,
  detail,
  canEdit,
  canArchive,
  onDeleted,
}: {
  scope: QueryScope;
  detail: ProjectDetail;
  canEdit: boolean;
  canArchive: boolean;
  onDeleted: () => void;
}) {
  const write = useTasksWrite(scope);
  const { project } = detail;
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<"archive" | "delete" | null>(null);
  if (!canEdit && !canArchive)
    return (
      <EmptyState
        icon={Lock}
        title="No settings you can change"
        description="Project owners and editors change this project's settings."
      />
    );
  return (
    <ScrollView contentContainerClassName="gap-6 px-4 py-4">
      {canEdit ? (
        <SettingsSection title="Project details">
          <ProjectPicture
            scope={scope}
            projectId={project.entityId}
            image={project.image ?? null}
            editable
          />
          <SettingsRow
            label="Name"
            description="The name everyone with access sees."
            value={project.name}
            icon={Pencil}
            onPress={() => setEditing(true)}
          />
          <SettingsRow
            label="Description"
            value={project.description || "Not set"}
            onPress={() => setEditing(true)}
          />
        </SettingsSection>
      ) : null}
      {canArchive ? (
        <SettingsSection title="Danger zone">
          {project.archivedAt ? (
            <SettingsRow
              label="Delete project"
              description="Remove this archived project and all its tasks and subtasks."
              icon={Trash2}
              destructive
              onPress={() => setConfirm("delete")}
            />
          ) : (
            <SettingsRow
              label="Archive project"
              description="Make this project and its tasks read-only. Project owners and admins can restore or delete it later."
              icon={Archive}
              onPress={() => setConfirm("archive")}
            />
          )}
        </SettingsSection>
      ) : null}
      {editing ? (
        <ProjectForm
          project={project}
          pending={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            setEditing(false);
          }}
          onSubmit={(value) =>
            write.mutate(
              { action: "updateProject", projectEntityId: project.entityId, ...value },
              { onSuccess: () => setEditing(false) },
            )
          }
        />
      ) : null}
      {confirm === "archive" ? (
        <ConfirmSheet
          title={`Archive "${project.name}"?`}
          description="Its tasks, comments, and linked messages stay readable to people with access, but no one can change them, add tasks, or post comments until a project owner or admin restores it. It moves to Archived in the project list."
          confirmLabel="Archive project"
          pending={write.isPending}
          error={write.error}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            write.mutate(
              { action: "archiveProject", projectEntityId: project.entityId },
              { onSuccess: () => setConfirm(null) },
            )
          }
        />
      ) : null}
      {confirm === "delete" ? (
        <ConfirmSheet
          title={`Delete "${project.name}"?`}
          description="The project and all its tasks and subtasks will be removed. Their comments and attachments will no longer be accessible through this project. This cannot be undone in the app."
          confirmLabel="Delete project"
          destructive
          pending={write.isPending}
          error={write.error}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            write.mutate(
              { action: "deleteProject", projectEntityId: project.entityId },
              {
                onSuccess: () => {
                  setConfirm(null);
                  onDeleted();
                },
              },
            )
          }
        />
      ) : null}
    </ScrollView>
  );
}
