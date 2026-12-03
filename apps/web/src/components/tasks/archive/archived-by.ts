import type { ProjectDetail } from "../types";

/** The name of the person or agent who archived a project or task, if the project lists them. */
export function archivedByName(detail: ProjectDetail | undefined, actorEntityId?: string | null) {
  if (!detail || !actorEntityId) return undefined;
  return (
    detail.actors.find((actor) => actor.entityId === actorEntityId)?.name ??
    detail.members.find((member) => member.actorEntityId === actorEntityId)?.name
  );
}
