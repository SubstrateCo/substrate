import { newWorkspaceLabel, workspaceLabel, labelDelta } from "../../labels.ts";
import { recordListFields } from "../../workspace.ts";
import { batchTargets, recordBatch, recordBatchResult, recordUpdates } from "./record-batch.ts";
import { id, page, pageInput, requestId } from "./shared.ts";
import { z } from "zod";

export const labelDetail = workspaceLabel.extend({ archived: z.boolean() });

export const labelTools = {
  list_labels: {
    title: "List workspace labels",
    description:
      "Find label IDs by name in the shared workspace catalog. Lists active labels by default. Use archived: 'all' to find labels you can restore.",
    readOnly: true,
    input: z.strictObject({
      query: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .optional()
        .describe("Part of a label name, ignoring case."),
      archived: recordListFields.archived,
      ...pageInput,
    }),
    output: page(labelDetail),
  },
  create_labels: {
    title: "Create workspace labels",
    description:
      "Create 1 to 100 workspace labels atomically. Check list_labels first and reuse existing IDs. Color is optional; use six-digit hex such as #ef4444. Returns labels in input order.",
    readOnly: false,
    idempotent: true,
    creates: { field: "records[].recordId", type: "label" },
    input: z.strictObject({
      requestId,
      records: recordBatch(newWorkspaceLabel.partial({ color: true })),
    }),
    output: recordBatchResult(labelDetail),
  },
  update_labels: {
    title: "Update workspace labels",
    description:
      "Rename or recolor 1 to 100 labels across the workspace. Only supplied fields change. Use archive_records to archive or restore labels and update_record_labels to remove them from specific records.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    targets: batchTargets("updates", [{ field: "recordId", access: "edit", type: "label" }]),
    input: recordUpdates(newWorkspaceLabel.partial()),
    output: recordBatchResult(labelDetail),
  },
  update_record_labels: {
    title: "Add or remove labels on records",
    description:
      "Add or remove workspace label IDs on 1 to 100 editable tasks or files, including mixed batches. Folders are unsupported. Other labels stay in place. Use updates per record or recordIds and one shared changes object. The whole batch succeeds or rolls back.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    targets: batchTargets("updates", [
      { field: "recordId", access: "edit", type: ["task", "file"] },
      { field: "changes.add[]", access: "view", type: "label" },
      { field: "changes.remove[]", access: "view", type: "label" },
    ]),
    input: recordUpdates(labelDelta),
    output: z.object({ recordIds: recordBatch(id) }),
  },
} as const;
