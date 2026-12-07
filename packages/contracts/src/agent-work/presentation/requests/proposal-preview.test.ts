import type { ProposalAction } from "../../index";
import { proposalPreview, type PreviewRow } from "./proposal-preview";
import { proposalTarget, type ProposalLookups } from "./proposal-target";
import { expect, test } from "bun:test";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const call = (tool: string, input: ProposalAction["input"]): ProposalAction => ({ tool, input });

// The owner can open only the General conversation; the preview still names every row.
const lookups: ProposalLookups<string> = {
  links: { message: () => "message", record: () => "record", work: () => "work" },
  label: (entry) =>
    entry === id(2)
      ? { id: entry, type: "conversation", title: "General", location: null, conversationId: null }
      : null,
  project: () => null,
};

function preview(action: ProposalAction) {
  return proposalPreview(proposalTarget(action, lookups));
}

const labels = (rows: PreviewRow<string>[]) => rows.map((row) => row.label);

test("a task change lists only the fields it changes, and a cleared assignee as No one", () => {
  const { rows, quote } = preview(
    call("update_task", { taskId: id(1), changes: { title: "Ship", assigneeActorId: null } }),
  );
  expect(labels(rows)).toEqual(["Action", "Task", "Project", "Title", "Assignee"]);
  expect(rows[0]?.value).toMatchObject({ kind: "text", text: "Change a task" });
  expect(rows.at(-1)?.value).toMatchObject({ kind: "text", text: "No one" });
  expect(quote).toBeUndefined();
});

test("a reply quotes the message it would post", () => {
  const { rows, quote } = preview(
    call("reply", { body: "On it", to: { conversationId: id(2), threadId: id(5) } }),
  );
  expect(labels(rows)).toEqual(["Action", "Conversation", "Thread"]);
  expect(quote).toBe("On it");
});

test("a delete names the count and keys each record by its id", () => {
  const { rows } = preview(
    call("delete_records", { recordType: "task", recordIds: [id(3), id(4)] }),
  );
  expect(rows[0]?.value).toMatchObject({ text: "Delete 2 tasks" });
  expect(rows[1]?.value).toMatchObject({
    kind: "records",
    records: [{ key: id(3) }, { key: id(4) }],
  });
});
