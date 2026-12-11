import type { RecordTypes } from "../records/registry.ts";

export const taskRecordTypes = {
  project: {
    label: "Project",
    plural: "Projects",
    apps: ["tasks"],
    sharing: "grants",
    context: "link",
    search: true,
    managed: true,
    interfaceLink: true,
    archive: true,
    discuss: false,
    attach: false,
    share: true,
    delete: true,
  },
  task: {
    label: "Task",
    plural: "Tasks",
    apps: ["tasks"],
    parent: "project",
    context: "link",
    search: true,
    managed: false,
    interfaceLink: true,
    archive: true,
    discuss: true,
    attach: true,
    share: false,
    delete: true,
    responsible: { label: "Assignee", changed: "assignee_changed" },
  },
} as const satisfies RecordTypes<"project" | "task">;
export type TaskRecordType = keyof typeof taskRecordTypes;
