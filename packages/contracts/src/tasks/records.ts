import type { RecordTypes } from "../records/registry.ts";

export const taskRecordTypes = {
  project: {
    extensions: true,
    label: "Project",
    plural: "Projects",
    apps: ["tasks"],
    sharing: "grants",
    context: true,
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
    extensions: true,
    variants: true,
    label: "Task",
    plural: "Tasks",
    apps: ["tasks"],
    parent: "project",
    context: true,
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
