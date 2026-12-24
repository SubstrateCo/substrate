import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";
import type { ProjectAudience } from "@substrate/contracts/tasks/project-access";

const audienceDescription: Record<ProjectAudience, string> = {
  private:
    "Private. Only people with direct access can open this project, its tasks, and discussions.",
  workspace_view:
    "All current and future workspace members can view this project, its tasks, and discussions.",
  workspace_edit:
    "All current and future workspace members can edit this project, delete tasks, and participate in discussions.",
};

const inheritedAccess: Record<ProjectAudience, string> = {
  private: "",
  workspace_view: " Workspace members keep view access.",
  workspace_edit: " Workspace members keep edit access and can delete tasks.",
};

export function projectAccessCopy({
  name: project,
  audience,
  archivedAt,
}: {
  name: string;
  audience: ProjectAudience;
  archivedAt?: string | null;
}) {
  const description =
    archivedAt && audience === "workspace_edit"
      ? "Current and future workspace members have edit access. This project, its tasks, and discussions are read-only while archived."
      : audienceDescription[audience];
  return {
    description: `${description} Linked messages keep their own access.`,
    accessNote:
      audience === "private"
        ? "Direct access · These people’s agents use the same access. Organization roles do not grant access to this project."
        : "This list shows direct access only. Removing it or setting a lower level leaves workspace access in place. Agents use their owner’s access.",
    effect: (person: string, next: PermissionLevel | null) => {
      if (!next && audience === "private")
        return `${person} will lose direct access to ${project} and all its tasks, subtasks, and comments. Their agents also lose access. Linked messages keep their own access.`;
      const direct = next
        ? `${person} will have direct permission to ${permissionVerbs[next]} ${project}, including its tasks and discussions.`
        : `${person} will lose direct access to ${project}.`;
      const deletion =
        audience !== "workspace_edit" && (next === "edit" || next === "owner")
          ? " This includes deleting tasks."
          : "";
      return `${direct}${deletion}${inheritedAccess[audience]} Agents use their owner’s access.`;
    },
  };
}
