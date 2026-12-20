import type { PermissionLevel } from "@substrate/contracts/access/levels";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { VariantMetadata } from "@substrate/contracts/objects/variants";
import type { ActorType } from "@substrate/contracts/records";
import type { taskFields } from "@substrate/contracts/tasks/input";
import type { ProjectLabel } from "@substrate/contracts/tasks/labels";
import type { TaskLinkView } from "@substrate/contracts/tasks/links";
import type { ProjectGrant } from "@substrate/contracts/tasks/project-access";

import type { z } from "zod";

export const projectTabs = [
  { value: "tasks", label: "Tasks" },
  { value: "archived", label: "Archived" },
  { value: "discussions", label: "Discussions" },
  { value: "settings", label: "Settings" },
] as const;

export type ProjectTab = (typeof projectTabs)[number]["value"];

export function isProjectTab(value: string): value is ProjectTab {
  return projectTabs.some((tab) => tab.value === value);
}

export interface Project {
  entityId: string;
  name: string;
  description: string;
  taskLabels: ProjectLabel[];
  image?: string | null;
  archivedAt?: string | null;
  archivedByActorEntityId?: string | null;
  level?: PermissionLevel;
}
type TaskFields = z.output<typeof taskFields>;
export type TaskDraft = Omit<TaskFields, "extensions"> & {
  extensions?: Omit<NonNullable<TaskFields["extensions"]>, "set"> & {
    set?: Record<string, string | number | boolean>;
  };
};
/** A project's task item. Its description loads with the task's own read. */
export interface Task extends Omit<
  TaskDraft,
  "description" | "labelIds" | "variant" | "extensions"
> {
  variants?: VariantMetadata;
  extensions?: {
    schemaVersion: number;
    version: number;
    values: NonNullable<NonNullable<TaskFields["extensions"]>["set"]>;
  };
  labelIds?: string[];
  entityId: string;
  projectEntityId: string;
  parentTaskEntityId: string | null;
  discussionConversationId?: string | null;
  archivedAt?: string | null;
  archivedByActorEntityId?: string | null;
}
export interface ProjectDetail {
  project: Project;
  level: PermissionLevel;
  members: (ProjectGrant & {
    name: string;
    image?: string | null;
    avatar: AgentAvatarCode | null;
    type: ActorType;
  })[];
  actors: {
    entityId: string;
    name: string;
    image?: string | null;
    avatar: AgentAvatarCode | null;
    type: ActorType;
    assignable: boolean;
    email: string | null;
  }[];
  /** Open tasks only: archived ones load with the Archived tab or the task's own read. */
  tasks: Task[];
  /** Each archived task that an open subtask names as its parent. */
  archivedParents: { entityId: string; title: string; archivedAt: string }[];
  archivedCount: number;
  links: TaskLinkView[];
}
