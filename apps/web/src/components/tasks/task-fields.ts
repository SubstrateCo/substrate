/** Task commands own lifecycle and assignment writes. Catalog visibility still gates their UI. */
export function taskDisplayFields(read: (id: string) => boolean) {
  return {
    status: read("status"),
    assignee: read("assigneeActorEntityId"),
    parent: read("parentTaskEntityId"),
    project: read("projectEntityId"),
    priority: read("priority"),
    dueDate: read("dueDate"),
    description: read("description"),
  };
}

export type TaskDisplayFields = ReturnType<typeof taskDisplayFields>;
