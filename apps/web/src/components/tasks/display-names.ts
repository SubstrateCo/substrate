import type { Project, Task } from "./types";

export function projectName(project: Partial<Pick<Project, "name">>) {
  return project.name?.trim() || "Untitled project";
}

export function taskTitle(task: Partial<Pick<Task, "title">>) {
  return task.title?.trim() || "Untitled task";
}
