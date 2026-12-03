import {
  permissionLabels,
  permissionLevels,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { taskFields } from "@substrate/contracts/tasks/input";
import type { TaskLinkView } from "@substrate/contracts/tasks/links";
import type { ProjectGrant } from "@substrate/contracts/tasks/project-access";

import type { z } from "zod";

export const projectPermissionOptions = permissionLevels.map((value) => ({
  value,
  label: permissionLabels[value],
}));
export interface Project {
  entityId: string;
  name: string;
  description: string;
  image?: string | null;
  archivedAt?: string | null;
  archivedByActorEntityId?: string | null;
  level?: PermissionLevel;
}
export type TaskDraft = z.output<typeof taskFields>;
export interface Task extends TaskDraft {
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
    type: "human" | "agent";
  })[];
  actors: {
    entityId: string;
    name: string;
    image?: string | null;
    avatar: AgentAvatarCode | null;
    type: "human" | "agent";
    assignable: boolean;
    email: string | null;
  }[];
  tasks: Task[];
  links: TaskLinkView[];
}
