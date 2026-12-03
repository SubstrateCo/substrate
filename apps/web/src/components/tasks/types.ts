import {
  permissionLabels,
  permissionLevels,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";
import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { TaskPriority, TaskStatus } from "@substrate/contracts/tasks";
import type { TaskLinkView } from "@substrate/contracts/tasks/links";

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
export interface Task {
  entityId: string;
  projectEntityId: string;
  parentTaskEntityId: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeActorEntityId: string | null;
  dueDate: string | null;
  discussionConversationId?: string | null;
  archivedAt?: string | null;
  archivedByActorEntityId?: string | null;
}
export type TaskDraft = Omit<
  Task,
  | "entityId"
  | "projectEntityId"
  | "parentTaskEntityId"
  | "discussionConversationId"
  | "archivedAt"
  | "archivedByActorEntityId"
>;
export interface ProjectDetail {
  project: Project;
  level: PermissionLevel;
  members: {
    actorEntityId: string;
    name: string;
    image?: string | null;
    avatar: AgentAvatarCode | null;
    type: "human" | "agent";
    level: PermissionLevel;
  }[];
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
