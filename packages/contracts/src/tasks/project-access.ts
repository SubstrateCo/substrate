import type { PermissionLevel, ReadWriteLevel } from "../access/levels.ts";
import type { ActorType } from "../records/registry.ts";

export const projectAudiences = ["private", "workspace_view", "workspace_edit"] as const;
export type ProjectAudience = (typeof projectAudiences)[number];
export const projectWorkspaceLevel = {
  private: null,
  workspace_view: "view",
  workspace_edit: "edit",
} as const satisfies Record<ProjectAudience, ReadWriteLevel | null>;

type ProjectActor = { entityId: string; type: ActorType; assignable: boolean };
/** One actor's direct project access. */
export type ProjectGrant = { actorEntityId: string; level: PermissionLevel };
type ProjectPeople<T> = { actors: readonly T[]; members: readonly ProjectGrant[] };

/**
 * The server marks humans who can read the project through grants or workspace access.
 * The current assignee stays in the list so the task keeps showing their name.
 */
export function assignableActors<T extends ProjectActor>(
  detail: Pick<ProjectPeople<T>, "actors">,
  currentAssignee?: string | null,
) {
  return detail.actors.filter(
    (actor) => actor.entityId === currentAssignee || (actor.type === "human" && actor.assignable),
  );
}

/** People who can be given project access. Only people get grants: agents use their owner's. */
export function grantCandidates<T extends ProjectActor>(detail: ProjectPeople<T>) {
  return detail.actors.filter(
    (actor) =>
      actor.type === "human" &&
      !detail.members.some((member) => member.actorEntityId === actor.entityId),
  );
}

/** A project keeps an owner: its last owner cannot be downgraded or removed. */
export function isLastOwner(members: readonly ProjectGrant[], actorEntityId: string) {
  const owners = members.filter((member) => member.level === "owner");
  return owners.length === 1 && owners[0]!.actorEntityId === actorEntityId;
}
